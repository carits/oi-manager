import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { TestdataInventorySnapshotStatus, ProblemJudgeHomeDataStatus } from '@prisma/client'
import { parseHomeInventoryPayload, type HomeInventoryPayload } from '@carits/oi-manager-judge-protocol'
import { testdataFileRole } from '@oi-manager/contracts'
import { prisma } from '../../../prisma'
import { acquireProblemMutationLock } from '../../problem/problem.testset-slot.service'
import { logger } from '../../../lib/logger'

type InventoryDatabase = Prisma.TransactionClient

function decimal(value: string) {
  return BigInt(value)
}

function manifestHash(files: HomeInventoryPayload['files']) {
  return crypto.createHash('sha256')
    .update(files.slice().sort((a, b) => a.filename.localeCompare(b.filename))
      .map(file => `${file.filename}:${file.sha256}:${file.size}:${file.role}\n`).join(''))
    .digest('hex')
}

async function markHome(tx: InventoryDatabase, problemId: number, state: ProblemJudgeHomeDataStatus, errorCode: string | null, evidence?: {
  snapshotId?: string
  sequence?: bigint
  connectionId?: string
  processBootId?: string
  dataVolumeId?: string
  objectCount?: number
  totalBytes?: bigint
  manifestHash?: string
  verifiedAt?: Date | null
}) {
  const data: Prisma.ProblemJudgeHomeUpdateManyMutationInput = {
    dataState: state,
    dataStatus: state,
    dataErrorCode: errorCode,
    ...(evidence?.snapshotId === undefined ? {} : { currentInventorySnapshotId: evidence.snapshotId }),
    ...(evidence?.sequence === undefined ? {} : { inventorySequence: evidence.sequence }),
    ...(evidence?.connectionId === undefined ? {} : { verifiedConnectionId: evidence.connectionId }),
    ...(evidence?.processBootId === undefined ? {} : { verifiedProcessBootId: evidence.processBootId }),
    ...(evidence?.dataVolumeId === undefined ? {} : { verifiedDataVolumeId: evidence.dataVolumeId }),
    ...(evidence?.objectCount === undefined ? {} : { verifiedObjectCount: evidence.objectCount }),
    ...(evidence?.totalBytes === undefined ? {} : { verifiedTotalBytes: evidence.totalBytes }),
    ...(evidence?.manifestHash === undefined ? {} : { dataManifestHash: evidence.manifestHash }),
    ...(evidence?.verifiedAt === undefined ? {} : { dataVerifiedAt: evidence.verifiedAt }),
    lastInventoryAt: new Date(),
    dataRevision: { increment: 1n },
  }
  await tx.problemJudgeHome.updateMany({ where: { problemId }, data })
}

function compareInventory(files: Array<{ filename: string; size: number; sha256: string; role: string }>, dbFiles: Array<{ filename: string; size: number; sha256: string | null }>) {
  const dbByName = new Map(dbFiles.map(file => [file.filename, file]))
  const inventoryByName = new Map(files.map(file => [file.filename, file]))
  const issues: string[] = []
  for (const file of files) {
    const db = dbByName.get(file.filename)
    if (!db) { issues.push('JUDGE_ONLY'); continue }
    if (db.size !== file.size) issues.push('SIZE_MISMATCH')
    if (db.sha256 !== file.sha256) issues.push(db.sha256 ? 'HASH_MISMATCH' : 'UNHASHED')
    const role = testdataFileRole(db.filename)
    if (role && role !== file.role) issues.push('ROLE_MISMATCH')
  }
  for (const file of dbFiles) if (!inventoryByName.has(file.filename)) issues.push('DB_ONLY')
  return [...new Set(issues)]
}

/**
 * Reconcile the authoritative physical inventory for one fixed Judge Home.
 * The payload identity is checked against the authenticated connection and
 * the current database session before any snapshot is accepted.
 */
export async function reconcileHomeInventory(judgeId: string, connectionId: string, rawPayload: unknown) {
  const payload = parseHomeInventoryPayload(rawPayload)
  if (payload.judgeId !== judgeId || payload.connectionId !== connectionId) throw new Error('HOME_INVENTORY_IDENTITY_STALE')
  const problemId = Number(payload.problemId)
  if (!Number.isSafeInteger(problemId)) throw new Error('HOME_INVENTORY_PROBLEM_ID_INVALID')

  return prisma.$transaction(async tx => {
    await acquireProblemMutationLock(tx, problemId)
    const [node, home] = await Promise.all([
      tx.judgeNode.findUnique({ where: { judgeId }, select: { judgeId: true, connected: true, connectionId: true, processBootId: true, expectedDataVolumeId: true, reportedDataVolumeId: true } }),
      tx.problemJudgeHome.findUnique({ where: { problemId }, select: { problemId: true, judgeId: true, homeEpoch: true, currentInventorySnapshotId: true, inventorySequence: true } }),
    ])
    if (!node?.connected || node.connectionId !== connectionId || node.processBootId !== payload.processBootId) throw new Error('HOME_INVENTORY_SESSION_STALE')
    const currentVolume = node.expectedDataVolumeId || node.reportedDataVolumeId
    if (!currentVolume || currentVolume !== payload.dataVolumeId) throw new Error('HOME_INVENTORY_VOLUME_STALE')
    if (!home || home.judgeId !== judgeId || home.homeEpoch !== decimal(payload.homeEpoch)) throw new Error('HOME_INVENTORY_HOME_STALE')
    if (payload.complete && home.inventorySequence !== null && decimal(payload.sequence) <= home.inventorySequence) throw new Error('HOME_INVENTORY_SEQUENCE_STALE')

    // Chunk messages are deliberately observed but not persisted as a
    // complete snapshot. The Judge must send one final complete snapshot
    // before the platform can make a Home READY; this avoids treating a
    // partial inventory as authoritative or making a later chunk idempotent
    // against an already-invalid snapshot row.
    if (!payload.complete) {
      await markHome(tx, problemId, ProblemJudgeHomeDataStatus.PENDING, 'INVENTORY_CHUNK_INCOMPLETE', {
        connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: null,
      })
      logger.info('testdata_inventory_chunk_observed', { action: 'testdata_inventory', metadata: { problemId, judgeId, connectionId, sequence: payload.sequence, fileCount: payload.fileCount } })
      return { snapshotId: null, status: 'PENDING', issues: ['INCOMPLETE'] }
    }

    const existing = await tx.testdataInventorySnapshot.findUnique({ where: { id: payload.snapshotId }, select: { id: true, problemId: true, judgeId: true, sequence: true, status: true } })
    if (existing) return { snapshotId: existing.id, status: existing.status, idempotent: true }

    const computedHash = manifestHash(payload.files)
    const inventoryObjectSizes = new Map<string, number>()
    for (const file of payload.files) inventoryObjectSizes.set(file.sha256, file.size)
    const summaryValid = payload.complete && payload.fileCount === payload.files.length && payload.objectCount === inventoryObjectSizes.size
      && payload.totalBytes === [...inventoryObjectSizes.values()].reduce((sum, size) => sum + size, 0)
    const dbFiles = await tx.testdataFile.findMany({ where: { problemId }, select: { filename: true, size: true, sha256: true } })
    const issues = [
      ...(payload.inventoryManifestHash !== computedHash ? ['MANIFEST_HASH_MISMATCH'] : []),
      ...(!summaryValid ? ['SUMMARY_MISMATCH'] : []),
      ...compareInventory(payload.files, dbFiles),
    ]
    const objects = payload.complete && payload.files.length
      ? await tx.testdataObject.findMany({ where: { problemId, sha256: { in: [...new Set(payload.files.map(file => file.sha256))] } }, select: { sha256: true, size: true } })
      : []
    const objectByHash = new Map(objects.map(object => [object.sha256, object]))
    if (payload.complete) for (const file of payload.files) {
      const db = dbFiles.find(item => item.filename === file.filename)
      if (!objectByHash.has(file.sha256) && db?.size === file.size && db.sha256 === file.sha256) {
        const object = await tx.testdataObject.upsert({
          where: { problemId_sha256: { problemId, sha256: file.sha256 } },
          update: { size: file.size, storageKey: `judge-local/${file.sha256}` },
          create: { problemId, sha256: file.sha256, size: file.size, storageKey: `judge-local/${file.sha256}` },
          select: { sha256: true, size: true },
        })
        objectByHash.set(object.sha256, object)
      }
      const object = objectByHash.get(file.sha256)
      if (!object) issues.push('OBJECT_MISSING')
      else if (object.size !== file.size) issues.push('OBJECT_SIZE_MISMATCH')
    }
    const testcases = await tx.problemTestcase.findMany({ where: { problemId }, select: { inputSha256: true, outputSha256: true, inputFileId: true, outputFileId: true } })
    const fileById = new Map((await tx.testdataFile.findMany({ where: { problemId }, select: { id: true, sha256: true } })).map(file => [file.id, file.sha256]))
    for (const testcase of testcases) {
      if (testcase.inputSha256 !== fileById.get(testcase.inputFileId) || testcase.outputSha256 !== fileById.get(testcase.outputFileId)) issues.push('TESTCASE_SHA_MISMATCH')
    }
    const uniqueIssues = [...new Set(issues)]
    const verified = uniqueIssues.length === 0 && payload.complete
    const snapshot = await tx.testdataInventorySnapshot.create({
      data: {
        id: payload.snapshotId,
        problemId,
        judgeId,
        homeEpoch: decimal(payload.homeEpoch),
        connectionId,
        processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId,
        inventoryEpoch: decimal(payload.inventoryEpoch),
        sequence: decimal(payload.sequence),
        complete: true,
        inventoryManifestHash: payload.inventoryManifestHash,
        fileCount: payload.fileCount,
        objectCount: payload.objectCount,
        totalBytes: BigInt(payload.totalBytes),
        status: verified ? TestdataInventorySnapshotStatus.VERIFIED : TestdataInventorySnapshotStatus.INVALID,
        errorCode: uniqueIssues.length ? uniqueIssues.join(',') : null,
        verifiedAt: verified ? new Date() : null,
        Entries: { create: payload.files.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256, role: file.role })) },
      },
    })
    if (home.currentInventorySnapshotId && home.currentInventorySnapshotId !== snapshot.id) {
      await tx.testdataInventorySnapshot.updateMany({ where: { id: home.currentInventorySnapshotId }, data: { status: TestdataInventorySnapshotStatus.SUPERSEDED } })
    }
    if (verified) {
      await markHome(tx, problemId, ProblemJudgeHomeDataStatus.READY, null, {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: new Date(),
      })
      await tx.testdataOperation.updateMany({ where: { problemId, state: { in: ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'] } }, data: { state: 'SUCCEEDED', errorCode: null } })
    } else {
      await markHome(tx, problemId, payload.complete ? ProblemJudgeHomeDataStatus.ERROR : ProblemJudgeHomeDataStatus.PENDING, uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY', {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: null,
      })
      await tx.testdataOperation.updateMany({ where: { problemId, state: { in: ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'] } }, data: { state: 'RECONCILE_REQUIRED', errorCode: uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY' } })
    }
    logger.info(verified ? 'testdata_inventory_verified' : 'testdata_inventory_invalid', {
      action: 'testdata_inventory', metadata: { problemId, judgeId, connectionId, snapshotId: snapshot.id, sequence: payload.sequence, status: verified ? 'READY' : 'ERROR', issues: uniqueIssues },
    })
    return { snapshotId: snapshot.id, status: verified ? 'READY' : 'ERROR', issues: uniqueIssues }
  })
}

export async function markHomesStaleForJudgeConnection(judgeId: string, connectionId: string) {
  const result = await prisma.problemJudgeHome.updateMany({
    where: { judgeId, OR: [{ verifiedConnectionId: connectionId }, { dataState: { in: [ProblemJudgeHomeDataStatus.UPLOADING, ProblemJudgeHomeDataStatus.VERIFYING] } }] },
    data: { dataState: ProblemJudgeHomeDataStatus.STALE, dataStatus: 'STALE', dataErrorCode: 'JUDGE_CONNECTION_CLOSED', dataRevision: { increment: 1n } },
  })
  if (result.count) logger.warn('testdata_inventory_home_stale', { action: 'testdata_inventory', metadata: { judgeId, connectionId, count: result.count } })
}

export async function createTestdataOperation(input: {
  problemId: number
  sourceProblemId?: number
  kind: 'UPLOAD' | 'REPLACE' | 'DELETE' | 'IMPORT' | 'RECONCILE'
  requestHash: string
  actorUserId?: string
  source: string
  homeEpoch?: bigint
  state?: 'REQUESTED' | 'REMOTE_APPLIED' | 'DB_COMMITTED' | 'VERIFYING' | 'SUCCEEDED' | 'FAILED' | 'UNCERTAIN' | 'RECONCILE_REQUIRED'
  metadata?: Prisma.InputJsonValue
}) {
  return prisma.testdataOperation.upsert({
    where: { problemId_kind_requestHash: { problemId: input.problemId, kind: input.kind, requestHash: input.requestHash } },
    update: { state: input.state, metadata: input.metadata, errorCode: null },
    create: { problemId: input.problemId, sourceProblemId: input.sourceProblemId, kind: input.kind, requestHash: input.requestHash, actorUserId: input.actorUserId, source: input.source, homeEpoch: input.homeEpoch, state: input.state, metadata: input.metadata },
  })
}

export async function markTestdataDeleteReconcile(problemId: string, fileId: string, errorCode = 'DB_COMMIT_FAILED') {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) return
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
  await prisma.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash, state: { in: ['REMOTE_APPLIED', 'DB_COMMITTED', 'UNCERTAIN'] } }, data: { state: 'RECONCILE_REQUIRED', errorCode } })
}

