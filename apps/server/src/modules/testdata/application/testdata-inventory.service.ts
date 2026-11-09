import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { TestdataInventorySnapshotStatus, ProblemJudgeHomeDataStatus } from '@prisma/client'
import { homeInventoryManifestCanonical, parseHomeInventoryPayload } from '@carits/oi-manager-judge-protocol'
import { testdataFileRole } from '@oi-manager/contracts'
import { prisma } from '../../../prisma'
import { acquireProblemMutationLock } from '../../problem/problem.testset-slot.service'
import { logger } from '../../../lib/logger'
import { upsertTestdataObjectRecord } from './testdata-domain.service'

type InventoryDatabase = Prisma.TransactionClient

function decimal(value: string) {
  return BigInt(value)
}

function homeInventoryManifestHash(files: Parameters<typeof homeInventoryManifestCanonical>[0]) {
  return crypto.createHash('sha256').update(homeInventoryManifestCanonical(files)).digest('hex')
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
  const raw = parseHomeInventoryPayload(rawPayload)
  if (raw.judgeId !== judgeId || raw.connectionId !== connectionId) throw new Error('HOME_INVENTORY_IDENTITY_STALE')
  const problemId = Number(raw.problemId)
  if (!Number.isSafeInteger(problemId)) throw new Error('HOME_INVENTORY_PROBLEM_ID_INVALID')

  return prisma.$transaction(async tx => {
    let payload = raw
    await acquireProblemMutationLock(tx, problemId)
    const [node, home] = await Promise.all([
      tx.judgeNode.findUnique({ where: { judgeId }, select: { judgeId: true, connected: true, connectionId: true, processBootId: true, expectedDataVolumeId: true, reportedDataVolumeId: true } }),
      tx.problemJudgeHome.findUnique({ where: { problemId }, select: { problemId: true, judgeId: true, homeEpoch: true, currentInventorySnapshotId: true, inventorySequence: true } }),
    ])
    if (!node?.connected || node.connectionId !== connectionId || node.processBootId !== payload.processBootId) throw new Error('HOME_INVENTORY_SESSION_STALE')
    const currentVolume = node.expectedDataVolumeId || node.reportedDataVolumeId
    if (!currentVolume || currentVolume !== payload.dataVolumeId) throw new Error('HOME_INVENTORY_VOLUME_STALE')
    if (!home || home.judgeId !== judgeId || home.homeEpoch !== decimal(payload.homeEpoch)) throw new Error('HOME_INVENTORY_HOME_STALE')
    let existing = await tx.testdataInventorySnapshot.findUnique({ where: { id: payload.snapshotId }, include: { Entries: true } })
    if (existing) {
      if (existing.problemId !== problemId || existing.judgeId !== judgeId
        || existing.homeEpoch !== decimal(payload.homeEpoch)
        || existing.connectionId !== connectionId || existing.processBootId !== payload.processBootId
        || existing.dataVolumeId !== payload.dataVolumeId || existing.sequence !== decimal(payload.sequence)) {
        throw new Error('HOME_INVENTORY_SNAPSHOT_ID_REUSED')
      }
      if (existing.status !== TestdataInventorySnapshotStatus.RECEIVED || payload.complete) {
        if (payload.complete && existing.status === TestdataInventorySnapshotStatus.RECEIVED && !existing.complete) {
          payload = { ...payload, files: existing.Entries.map(entry => ({ filename: entry.filename, size: entry.size, sha256: entry.sha256, role: entry.role as 'input' | 'output' })), complete: true, chunk: undefined }
        } else return { snapshotId: existing.id, status: existing.status, idempotent: true }
      }
    }
    if (payload.complete && home.inventorySequence !== null && decimal(payload.sequence) <= home.inventorySequence) throw new Error('HOME_INVENTORY_SEQUENCE_STALE')

    if (!payload.complete) {
      const chunk = payload.chunk!
      const receivedIndexes = existing?.receivedChunkIndexes ?? []
      const receivedHashes = (existing?.receivedChunkHashes && typeof existing.receivedChunkHashes === 'object' && !Array.isArray(existing.receivedChunkHashes))
        ? existing.receivedChunkHashes as Record<string, unknown> : {}
      const previousHash = receivedHashes[String(chunk.index)]
      if (previousHash !== undefined) {
        if (previousHash !== chunk.sha256) throw new Error('HOME_INVENTORY_CHUNK_REUSED')
        return { snapshotId: payload.snapshotId, status: 'PENDING', idempotent: true }
      }
      if (existing) {
        const entriesByName = new Map(existing.Entries.map(entry => [entry.filename, entry]))
        for (const file of payload.files) {
          const prior = entriesByName.get(file.filename)
          if (prior && (prior.size !== file.size || prior.sha256 !== file.sha256 || prior.role !== file.role)) {
            throw new Error('HOME_INVENTORY_CHUNK_ENTRY_REUSED')
          }
        }
      }
      const nextIndexes = [...new Set([...receivedIndexes, chunk.index])].sort((a, b) => a - b)
      const nextHashes = { ...receivedHashes, [chunk.index]: chunk.sha256 }
      if (!existing) {
        existing = await tx.testdataInventorySnapshot.create({
          data: {
            id: payload.snapshotId, problemId, judgeId, homeEpoch: decimal(payload.homeEpoch), connectionId,
            processBootId: payload.processBootId, dataVolumeId: payload.dataVolumeId, inventoryEpoch: decimal(payload.inventoryEpoch),
            sequence: decimal(payload.sequence), complete: false, inventoryManifestHash: payload.inventoryManifestHash,
            fileCount: payload.fileCount, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
            chunkCount: chunk.count, receivedChunkIndexes: nextIndexes, receivedChunkHashes: nextHashes,
            status: TestdataInventorySnapshotStatus.RECEIVED,
            Entries: { create: payload.files.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256, role: file.role })) },
          }, include: { Entries: true },
        })
      } else {
        if (existing.chunkCount !== chunk.count || existing.inventoryManifestHash !== payload.inventoryManifestHash
          || existing.fileCount !== payload.fileCount || existing.objectCount !== payload.objectCount || existing.totalBytes !== BigInt(payload.totalBytes)) throw new Error('HOME_INVENTORY_CHUNK_SUMMARY_MISMATCH')
        existing = await tx.testdataInventorySnapshot.update({
          where: { id: existing.id }, data: { receivedChunkIndexes: nextIndexes, receivedChunkHashes: nextHashes,
            Entries: { createMany: { data: payload.files.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256, role: file.role })), skipDuplicates: true } } }, include: { Entries: true },
        })
      }
      if (nextIndexes.length < chunk.count) {
        await markHome(tx, problemId, ProblemJudgeHomeDataStatus.PENDING, 'INVENTORY_CHUNK_INCOMPLETE', {
          connectionId, processBootId: payload.processBootId, dataVolumeId: payload.dataVolumeId,
          objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes), manifestHash: payload.inventoryManifestHash, verifiedAt: null,
        })
        logger.info('testdata_inventory_chunk_observed', { action: 'testdata_inventory', metadata: { problemId, judgeId, connectionId, sequence: payload.sequence, chunkIndex: chunk.index, chunkCount: chunk.count, fileCount: payload.fileCount } })
        return { snapshotId: payload.snapshotId, status: 'PENDING', issues: ['INCOMPLETE'] }
      }
      payload = { ...payload, files: existing.Entries.map(entry => ({ filename: entry.filename, size: entry.size, sha256: entry.sha256, role: entry.role as 'input' | 'output' })), complete: true, chunk: undefined }
    }

    const computedHash = homeInventoryManifestHash(payload.files)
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
        const object = await upsertTestdataObjectRecord(tx, problemId, file.sha256, file.size, `judge-local/${file.sha256}`)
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
    const snapshotStatus = verified ? TestdataInventorySnapshotStatus.VERIFIED : TestdataInventorySnapshotStatus.INVALID
    const snapshotError = uniqueIssues.length ? uniqueIssues.join(',') : null
    const snapshot = existing?.status === TestdataInventorySnapshotStatus.RECEIVED
      ? await tx.testdataInventorySnapshot.update({
        where: { id: existing.id },
        data: {
          complete: true,
          inventoryManifestHash: payload.inventoryManifestHash,
          fileCount: payload.fileCount,
          objectCount: payload.objectCount,
          totalBytes: BigInt(payload.totalBytes),
          status: snapshotStatus,
          errorCode: snapshotError,
          verifiedAt: verified ? new Date() : null,
        },
      })
      : await tx.testdataInventorySnapshot.create({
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
          status: snapshotStatus,
          errorCode: snapshotError,
          verifiedAt: verified ? new Date() : null,
          Entries: { create: payload.files.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256, role: file.role })) },
        },
      })
    if (home.currentInventorySnapshotId && home.currentInventorySnapshotId !== snapshot.id) {
      await tx.testdataInventorySnapshot.updateMany({ where: { id: home.currentInventorySnapshotId }, data: { status: TestdataInventorySnapshotStatus.SUPERSEDED } })
    }
    const pendingOperations = await tx.testdataOperation.findMany({
      where: {
        problemId,
        homeEpoch: home.homeEpoch,
        kind: { in: ['UPLOAD', 'REPLACE', 'IMPORT', 'RECONCILE'] },
        state: { in: ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'] },
      },
      select: { id: true, metadata: true },
    })
    const inventoryFiles = new Map(payload.files.map(file => [`${file.filename}\0${file.sha256}\0${file.size}`, true]))
    const relatedOperations = pendingOperations.filter(operation => {
      const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
        ? operation.metadata as Record<string, unknown> : null
      const files = metadata?.files
      return Array.isArray(files) && files.length > 0 && files.every(file => {
        if (!file || typeof file !== 'object') return false
        const item = file as Record<string, unknown>
        return inventoryFiles.has(`${String(item.filename)}\0${String(item.sha256)}\0${String(item.size)}`)
      })
    })
    if (verified) {
      await markHome(tx, problemId, ProblemJudgeHomeDataStatus.READY, null, {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: new Date(),
      })
      for (const operation of relatedOperations) await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null, metadata: { ...(operation.metadata as object || {}), inventorySnapshotId: snapshot.id } } })
    } else {
      await markHome(tx, problemId, payload.complete ? ProblemJudgeHomeDataStatus.ERROR : ProblemJudgeHomeDataStatus.PENDING, uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY', {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: null,
      })
      for (const operation of relatedOperations) await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'RECONCILE_REQUIRED', errorCode: uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY', metadata: { ...(operation.metadata as object || {}), inventorySnapshotId: snapshot.id } } })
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

