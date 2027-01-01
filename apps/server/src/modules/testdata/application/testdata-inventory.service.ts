import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { TestdataInventorySnapshotStatus, ProblemJudgeHomeDataStatus } from '@prisma/client'
import { homeInventoryChunkCanonical, homeInventoryManifestCanonical, parseHomeInventoryPayload } from '@carits/oi-manager-judge-protocol'
import { testdataFileRole } from '@oi-manager/contracts'
import { prisma } from '../../../prisma'
import { invalidateProblemDataStatusProjection } from '../../problem/problem-data-status-projection.service'
import { acquireProblemMutationLock } from '../../problem/problem.testset-slot.service'
import { logger } from '../../../lib/logger'
import { upsertTestdataObjectRecord } from './testdata-domain.service'
import { reconcileJudgeLocalImportReceipt } from './testdata.service'
import { inventoryVolumeIdentity } from '../../judge/application/judge-home-execution.service'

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
  fileCount?: number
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
    ...(state === ProblemJudgeHomeDataStatus.READY && evidence?.fileCount !== undefined ? { dataFileCount: evidence.fileCount } : {}),
    ...(state === ProblemJudgeHomeDataStatus.READY && evidence?.totalBytes !== undefined ? { dataTotalBytes: evidence.totalBytes } : {}),
    ...(evidence?.objectCount === undefined ? {} : { verifiedObjectCount: evidence.objectCount }),
    ...(evidence?.totalBytes === undefined ? {} : { verifiedTotalBytes: evidence.totalBytes }),
    ...(evidence?.manifestHash === undefined ? {} : { dataManifestHash: evidence.manifestHash }),
    ...(evidence?.verifiedAt === undefined ? {} : { dataVerifiedAt: evidence.verifiedAt }),
    lastInventoryAt: new Date(),
    dataRevision: { increment: 1n },
  }
  await tx.problemJudgeHome.updateMany({ where: { problemId }, data })
}

function compareInventory(
  files: Array<{ filename: string; size: number; sha256: string; role: string }>,
  dbFiles: Array<{ filename: string; size: number; sha256: string | null }>,
  remoteReceiptByName = new Map<string, { size: number; sha256: string }>(),
) {
  const dbByName = new Map(dbFiles.map(file => [file.filename, file]))
  const inventoryByName = new Map(files.map(file => [file.filename, file]))
  const issues: string[] = []
  for (const file of files) {
    const db = dbByName.get(file.filename)
    if (!db) { issues.push('JUDGE_ONLY'); continue }
    // A fixed-Judge import reserves the final numeric row before streaming
    // bytes, so an interrupted request can leave a deliberate `size=0,
    // sha256=null` placeholder. It is acceptable only when the authenticated
    // inventory exactly matches the durable remote receipt; ordinary
    // hash-less rows remain an error.
    const receipt = remoteReceiptByName.get(file.filename)
    const pendingReceipt = db.sha256 === null && receipt?.size === file.size && receipt.sha256 === file.sha256
    if (!pendingReceipt && db.size !== file.size) issues.push('SIZE_MISMATCH')
    if (!pendingReceipt && db.sha256 !== file.sha256) issues.push(db.sha256 ? 'HASH_MISMATCH' : 'UNHASHED')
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
  // The protocol validates the digest shape; the application validates the
  // digest contents before opening a transaction.  Persisting an unverified
  // chunk would make a later complete snapshot appear internally consistent
  // while hiding a lost or swapped set of entries.
  if (raw.chunk) {
    const chunkHash = crypto.createHash('sha256').update(homeInventoryChunkCanonical(raw.files)).digest('hex')
    if (chunkHash !== raw.chunk.sha256) throw new Error('HOME_INVENTORY_CHUNK_DIGEST_MISMATCH')
  }

  const result = await prisma.$transaction(async tx => {
    let payload = raw
    await acquireProblemMutationLock(tx, problemId)
    const [node, home] = await Promise.all([
      tx.judgeNode.findUnique({ where: { judgeId }, select: { judgeId: true, connected: true, connectionId: true, processBootId: true, expectedDataVolumeId: true, reportedDataVolumeId: true } }),
      tx.problemJudgeHome.findUnique({ where: { problemId }, select: { problemId: true, judgeId: true, homeEpoch: true, currentInventorySnapshotId: true, inventorySequence: true } }),
    ])
    if (!node?.connected || node.connectionId !== connectionId || node.processBootId !== payload.processBootId) throw new Error('HOME_INVENTORY_SESSION_STALE')
    const currentVolume = inventoryVolumeIdentity(node)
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
        } else return { snapshotId: existing.id, status: existing.status, idempotent: true, receiptImports: [] }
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
        return { snapshotId: payload.snapshotId, status: 'PENDING', idempotent: true, receiptImports: [] }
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
        return { snapshotId: payload.snapshotId, status: 'PENDING', issues: ['INCOMPLETE'], receiptImports: [] }
      }
      payload = { ...payload, files: existing.Entries.map(entry => ({ filename: entry.filename, size: entry.size, sha256: entry.sha256, role: entry.role as 'input' | 'output' })), complete: true, chunk: undefined }
    }

    const computedHash = homeInventoryManifestHash(payload.files)
    const inventoryObjectSizes = new Map<string, number>()
    for (const file of payload.files) inventoryObjectSizes.set(file.sha256, file.size)
    const summaryValid = payload.complete && payload.fileCount === payload.files.length && payload.objectCount === inventoryObjectSizes.size
      && payload.totalBytes === [...inventoryObjectSizes.values()].reduce((sum, size) => sum + size, 0)
    const pendingOperations = await tx.testdataOperation.findMany({
      where: {
        problemId,
        homeEpoch: home.homeEpoch,
        kind: { in: ['UPLOAD', 'REPLACE', 'IMPORT', 'DELETE', 'RECONCILE'] },
        // A failed/uncertain remote delete is intentionally kept in the
        // reconciliation queue. A later authenticated inventory can be the
        // only acknowledgement available after a process or network crash.
        state: { in: ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING', 'UNCERTAIN', 'RECONCILE_REQUIRED'] },
      },
      select: { id: true, kind: true, metadata: true },
    })
    const remoteReceiptByName = new Map<string, { size: number; sha256: string }>()
    for (const operation of pendingOperations) {
      if (operation.kind !== 'IMPORT' || !operation.metadata || typeof operation.metadata !== 'object' || Array.isArray(operation.metadata)) continue
      const metadata = operation.metadata as Record<string, unknown>
      if (!Array.isArray(metadata.remoteFiles)) continue
      for (const file of metadata.remoteFiles) {
        if (!file || typeof file !== 'object') continue
        const item = file as Record<string, unknown>
        if (typeof item.filename === 'string' && typeof item.sha256 === 'string' && typeof item.size === 'number') {
          remoteReceiptByName.set(item.filename, { size: item.size, sha256: item.sha256 })
        }
      }
    }
    const dbFiles = await tx.testdataFile.findMany({ where: { problemId }, select: { filename: true, size: true, sha256: true } })
    const issues = [
      ...(payload.inventoryManifestHash !== computedHash ? ['MANIFEST_HASH_MISMATCH'] : []),
      ...(!summaryValid ? ['SUMMARY_MISMATCH'] : []),
      ...compareInventory(payload.files, dbFiles, remoteReceiptByName),
    ]
    const objects = payload.complete && payload.files.length
      ? await tx.testdataObject.findMany({ where: { problemId, sha256: { in: [...new Set(payload.files.map(file => file.sha256))] } }, select: { sha256: true, size: true } })
      : []
    const objectByHash = new Map(objects.map(object => [object.sha256, object]))
    if (payload.complete) for (const file of payload.files) {
      const db = dbFiles.find(item => item.filename === file.filename)
      const receipt = remoteReceiptByName.get(file.filename)
      const pendingReceipt = db?.sha256 === null && receipt?.size === file.size && receipt.sha256 === file.sha256
      if (!objectByHash.has(file.sha256) && db?.size === file.size && db.sha256 === file.sha256) {
        const object = await upsertTestdataObjectRecord(tx, problemId, file.sha256, file.size, `judge-local/${file.sha256}`)
        objectByHash.set(object.sha256, object)
      }
      const object = objectByHash.get(file.sha256)
      // The receipt reconciliation below will register the placeholder row
      // and its object after this verified inventory transaction commits. The
      // file is not part of the active logical slot yet, so do not turn a
      // known accepted remote write into a false inventory failure here.
      if (object) {
        if (object.size !== file.size) issues.push('OBJECT_SIZE_MISMATCH')
      } else if (!pendingReceipt) {
        issues.push('OBJECT_MISSING')
      }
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
    const inventoryFiles = new Map(payload.files.map(file => [`${file.filename}\0${file.sha256}\0${file.size}`, true]))
    const relatedOperations = pendingOperations.filter(operation => {
      const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
        ? operation.metadata as Record<string, unknown> : null
      if (operation.kind === 'RECONCILE') {
        // New Judges echo the request ID, allowing a report to close exactly
        // the durable inventory request which caused it. Older clients omit
        // it during the compatibility window and are deliberately not
        // attached to an arbitrary operation.
        return typeof payload.requestId === 'string' && metadata?.requestId === payload.requestId
      }
      if (operation.kind === 'DELETE') {
        // A delete has no positive file manifest. Its durable intent is
        // complete only when the verified Home inventory no longer contains
        // the exact logical filename.
        return typeof metadata?.filename === 'string'
          && ![...inventoryFiles.keys()].some(key => key.startsWith(`${metadata.filename}\0`))
      }
      // A fixed-Judge upload can reach the node before the parent import
      // transaction persists its normal manifest. In that window the durable
      // remote receipt is the only safe evidence we have. Match it for
      // reconciliation, but never treat the receipt itself as an enabled
      // logical import.
      // 文件入库和正式启用是两个步骤。库存回报不能抢走尚未提交的批次，
      // 也不能在提交事务创建 Writer 前将操作改成等待一个不存在的 Writer。
      if (operation.kind === 'IMPORT' && Array.isArray(metadata?.files) && metadata.files.length
        && !metadata.writerId) return false
      const files = Array.isArray(metadata?.files) && metadata.files.length > 0
        ? metadata.files
        : metadata?.remoteFiles
      return Array.isArray(files) && files.length > 0 && files.every(file => {
        if (!file || typeof file !== 'object') return false
        const item = file as Record<string, unknown>
        return inventoryFiles.has(`${String(item.filename)}\0${String(item.sha256)}\0${String(item.size)}`)
      })
    })
    const receiptImports: Array<{
      id: string
      source: 'official' | 'sample'
      files: Array<{ filename: string; size: number; sha256: string; fileId?: number }>
    }> = []
    if (verified) {
      await markHome(tx, problemId, ProblemJudgeHomeDataStatus.READY, null, {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, fileCount: payload.fileCount, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: new Date(),
      })
      for (const operation of relatedOperations) {
        const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
          ? operation.metadata as Record<string, unknown> : {}
        if (operation.kind === 'DELETE') {
          // A verified inventory is the remote acknowledgement for a fixed
          // Judge delete.  Complete the database half under the same lock as
          // the HTTP delete path; otherwise a restart could leave a pending
          // TestdataFile while the operation was already marked SUCCEEDED.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`testdata-delete:${problemId}`}, 0))`
          const fileId = Number(metadata.fileId)
          const filename = typeof metadata.filename === 'string' ? metadata.filename : ''
          const file = Number.isSafeInteger(fileId) && fileId > 0
            ? await tx.testdataFile.findUnique({ where: { id: fileId } })
            : null
          if (!file) {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null, metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished' } } })
            continue
          }
          if (file.problemId !== problemId || file.filename !== filename || !file.pendingDeleteAt) {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'RECONCILE_REQUIRED', errorCode: 'TESTDATA_DELETE_INTENT_MISMATCH', metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished' } } })
            continue
          }
          const slotReferences = await tx.problemTestSetSlotCase.count({ where: { problemId, OR: [{ inputName: filename }, { outputName: filename }] } })
          const groupedReferences = await tx.problemTestSetSlotGroupCase.count({ where: { problemId, OR: [{ inputName: filename }, { outputName: filename }] } })
          if (slotReferences || groupedReferences) {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'RECONCILE_REQUIRED', errorCode: 'TESTDATA_DELETE_FINALIZE_BLOCKED', metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished' } } })
            continue
          }
          const activeReaders = await tx.problemTestSetReader.count({ where: { problemId, status: 'ACTIVE' } })
          if (activeReaders) {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'RECONCILE_REQUIRED', errorCode: 'TESTDATA_DELETE_READER_ACTIVE', metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished', activeReaders } } })
            continue
          }
          await tx.problemTestcase.deleteMany({ where: { problemId, OR: [{ inputFileId: file.id }, { outputFileId: file.id }] } })
          await tx.testdataFile.delete({ where: { id: file.id } })
          await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null, metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished' } } })
          continue
        }
        // An import is a parent business operation.  The inventory proves the
        // physical bytes, but it cannot prove that the requested logical slot
        // was switched.  Keep DB_COMMITTED until its Writer is terminal; a
        // later bounded reconciler closes it once both facts are true.
        if (operation.kind === 'IMPORT') {
          if ((!Array.isArray(metadata.files) || metadata.files.length === 0) && Array.isArray(metadata.remoteFiles) && metadata.remoteFiles.length > 0) {
            const files = metadata.remoteFiles.flatMap(item => {
              if (!item || typeof item !== 'object') return []
              const file = item as Record<string, unknown>
              if (typeof file.filename !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') return []
              return [{
                filename: file.filename,
                size: file.size,
                sha256: file.sha256,
                ...(Number.isSafeInteger(file.fileId) ? { fileId: Number(file.fileId) } : {}),
              }]
            })
            if (files.length) receiptImports.push({ id: operation.id, source: metadata.source === 'sample' ? 'sample' : 'official', files })
            await tx.testdataOperation.update({
              where: { id: operation.id },
              data: {
                state: 'RECONCILE_REQUIRED',
                errorCode: 'REMOTE_RECEIPT_REQUIRES_DB_RECONCILIATION',
                metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'remote_receipt_verified' },
              },
            })
            continue
          }
          const writerId = typeof metadata.writerId === 'string' ? metadata.writerId : null
          const writer = writerId
            ? await tx.problemTestSetWriter.findUnique({ where: { id: writerId }, select: { status: true, errorCode: true } })
            : null
          if (!writer || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(writer.status)) {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'DB_COMMITTED', errorCode: null, metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'waiting_writer' } } })
            continue
          }
          if (writer.status !== 'SUCCEEDED') {
            await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'FAILED', errorCode: writer.errorCode || 'WRITER_FAILED', metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished', writerStatus: writer.status } } })
            continue
          }
        }
        await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null, metadata: { ...metadata, inventorySnapshotId: snapshot.id, phase: 'finished', ...(operation.kind === 'IMPORT' ? { writerStatus: 'SUCCEEDED' } : {}) } } })
      }
    } else {
      await markHome(tx, problemId, payload.complete ? ProblemJudgeHomeDataStatus.ERROR : ProblemJudgeHomeDataStatus.PENDING, uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY', {
        snapshotId: snapshot.id, sequence: decimal(payload.sequence), connectionId, processBootId: payload.processBootId,
        dataVolumeId: payload.dataVolumeId, objectCount: payload.objectCount, totalBytes: BigInt(payload.totalBytes),
        manifestHash: payload.inventoryManifestHash, verifiedAt: null,
      })
      for (const operation of relatedOperations) await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'RECONCILE_REQUIRED', errorCode: uniqueIssues.join(',') || 'INCOMPLETE_INVENTORY', metadata: { ...(operation.metadata as object || {}), inventorySnapshotId: snapshot.id, phase: 'finished' } } })
    }
    logger.info(verified ? 'testdata_inventory_verified' : 'testdata_inventory_invalid', {
      action: 'testdata_inventory', metadata: { problemId, judgeId, connectionId, snapshotId: snapshot.id, sequence: payload.sequence, status: verified ? 'READY' : 'ERROR', issues: uniqueIssues },
    })
    return { snapshotId: snapshot.id, status: verified ? 'READY' : 'ERROR', issues: uniqueIssues, receiptImports }
  })
  if (result.status === 'READY' && result.receiptImports.length) {
    for (const receipt of result.receiptImports) {
      try {
        const reconciled = await reconcileJudgeLocalImportReceipt(String(problemId), receipt.files, receipt.source)
        const metadata = await prisma.testdataOperation.findUnique({ where: { id: receipt.id }, select: { metadata: true } })
        const current = metadata?.metadata && typeof metadata.metadata === 'object' && !Array.isArray(metadata.metadata)
          ? metadata.metadata as Record<string, unknown> : {}
        await prisma.testdataOperation.updateMany({
          where: { id: receipt.id, state: 'RECONCILE_REQUIRED' },
          data: {
            // The authenticated inventory has registered the physical
            // receipt, but it has not made the original logical import plan
            // active. Keep the operation explicitly reconciling and require
            // the original actor to confirm the final apply through the
            // durable retry endpoint; this prevents a background inventory
            // report from silently changing the active slot.
            state: 'RECONCILE_REQUIRED',
            errorCode: 'REMOTE_RECEIPT_RECONCILED_REQUIRES_COMMIT',
            metadata: {
              ...current,
              files: reconciled.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })),
              remoteFiles: [],
              phase: 'receipt_reconciled',
              receiptReconciledAt: new Date().toISOString(),
            } satisfies Prisma.InputJsonValue,
          },
        })
      } catch (error) {
        logger.warn('testdata_import_receipt_reconcile_failed', {
          action: 'testdata_inventory',
          metadata: { problemId, operationId: receipt.id, error: error instanceof Error ? error.message : String(error) },
        })
      }
    }
  }
  // Inventory is physical evidence for both the stable and evolving views.
  // Persist the invalidation after the transaction commits; the projection
  // refresher will rebuild it from the authoritative slot/home rows.
  await invalidateProblemDataStatusProjection(problemId, undefined, 'INVENTORY_UPDATED').catch(() => undefined)
  return result
}

export async function markHomesStaleForJudgeConnection(judgeId: string, connectionId: string) {
  const homes = await prisma.problemJudgeHome.findMany({ where: { judgeId, OR: [{ verifiedConnectionId: connectionId }, { dataState: { in: [ProblemJudgeHomeDataStatus.UPLOADING, ProblemJudgeHomeDataStatus.VERIFYING] } }] }, select: { problemId: true } })
  const result = await prisma.problemJudgeHome.updateMany({
    where: { judgeId, OR: [{ verifiedConnectionId: connectionId }, { dataState: { in: [ProblemJudgeHomeDataStatus.UPLOADING, ProblemJudgeHomeDataStatus.VERIFYING] } }] },
    data: { dataState: ProblemJudgeHomeDataStatus.STALE, dataStatus: 'STALE', dataErrorCode: 'JUDGE_CONNECTION_CLOSED', dataRevision: { increment: 1n } },
  })
  for (const home of homes) await invalidateProblemDataStatusProjection(home.problemId, undefined, 'JUDGE_CONNECTION_CLOSED').catch(() => undefined)
  if (result.count) logger.warn('testdata_inventory_home_stale', { action: 'testdata_inventory', metadata: { judgeId, connectionId, count: result.count } })
}

export async function createTestdataOperation(input: {
  problemId: number
  sourceProblemId?: number
  kind: 'UPLOAD' | 'REPLACE' | 'DELETE' | 'IMPORT' | 'EXPORT' | 'RECONCILE'
  slot?: 'STABLE' | 'EVOLVING'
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
    create: { problemId: input.problemId, sourceProblemId: input.sourceProblemId, kind: input.kind, slot: input.slot || 'STABLE', requestHash: input.requestHash, actorUserId: input.actorUserId, source: input.source, homeEpoch: input.homeEpoch, state: input.state, metadata: input.metadata },
  })
}

export async function markTestdataDeleteReconcile(problemId: string, fileId: string, errorCode = 'DB_COMMIT_FAILED') {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) return
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
  await prisma.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash, state: { in: ['REMOTE_APPLIED', 'DB_COMMITTED', 'UNCERTAIN'] } }, data: { state: 'RECONCILE_REQUIRED', errorCode } })
}

