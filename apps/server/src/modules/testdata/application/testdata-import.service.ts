import crypto from 'node:crypto'
import { testdataFileRole } from '@oi-manager/contracts'
import fs from 'node:fs'
import path from 'node:path'
import type { Prisma, TestdataOperation } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../../prisma'
import { applyTestdataPackageSources, applyTestdataSelection, authorizeTestdata, listTestdata, TestdataApplicationError, uploadTestdata } from './testdata.service'
import { appendSamplesToOiSpec, replaceTestSetSlot, resolveConfigSpec, type SlotCaseSpec, type TestSetSlotSpec } from '../../problem/problem.testset-slot.service'
import { judgeLocalDataMode } from '../../judge/application/judge-data-replica.service'
import {
  cleanupTestdataStaging,
  prepareTestdataOperationUpload,
  safeTestdataJoin,
  type TestdataPackageManifest,
  type StagedTestdataFile,
} from '../testdata-storage'

type DataIdentity = { graphHash: string; fencingToken: number }
type ImportMeta = {
  baseIdentity?: DataIdentity
  observedIdentity?: DataIdentity
  writerStatus?: string
  requestKey: string
  mode: 'append' | 'replace'
  source: 'official' | 'sample'
  /** The logical slot affected by this operation.  Older rows default to STABLE. */
  slot?: 'STABLE' | 'EVOLVING'
  manifestHash?: string
  files: Array<{ filename: string; size: number; sha256: string; fileId?: number }>
  /** Bytes accepted by a fixed Judge before the parent operation persisted its manifest. */
  remoteFiles?: Array<{ filename: string; size: number; sha256: string; fileId?: number }>
  packageManifest?: TestdataPackageManifest
  writerId?: string
}

/**
 * A slot Writer succeeding is sufficient proof for local storage, but it is
 * not sufficient proof when the bytes live on a fixed Judge.  In that mode
 * the parent import must remain durable/pending until an authenticated Home
 * inventory proves the exact files on the current connection and volume.
 */
export function importOperationStateForWriter(
  writerStatus: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | string,
  fixedJudge: boolean,
): 'SUCCEEDED' | 'FAILED' | 'DB_COMMITTED' {
  if (writerStatus === 'FAILED' || writerStatus === 'CANCELLED') return 'FAILED'
  if (writerStatus === 'SUCCEEDED' && !fixedJudge) return 'SUCCEEDED'
  return 'DB_COMMITTED'
}

function asMeta(value: Prisma.JsonValue | null): ImportMeta | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = (value as Record<string, unknown>)
  const files = Array.isArray(source.files) ? source.files : []
  if (typeof source.requestKey !== 'string') return null
  return {
    baseIdentity: source.baseIdentity as DataIdentity | undefined,
    observedIdentity: source.observedIdentity as DataIdentity | undefined,
    writerStatus: typeof source.writerStatus === 'string' ? source.writerStatus : undefined,
    requestKey: String(source.requestKey),
    mode: source.mode === 'replace' ? 'replace' : 'append',
    source: source.source === 'sample' ? 'sample' : 'official',
    slot: source.slot === 'EVOLVING' ? 'EVOLVING' : 'STABLE',
    manifestHash: typeof source.manifestHash === 'string' ? source.manifestHash : undefined,
    files: files.flatMap(item => {
      if (!item || typeof item !== 'object') return []
      const file = item as Record<string, unknown>
      if (typeof file.filename !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') return []
      return [{ filename: file.filename, sha256: file.sha256, size: file.size, ...(Number.isSafeInteger(file.fileId) ? { fileId: Number(file.fileId) } : {}) }]
    }),
    remoteFiles: Array.isArray(source.remoteFiles)
      ? source.remoteFiles.flatMap(item => {
          if (!item || typeof item !== 'object') return []
          const file = item as Record<string, unknown>
          if (typeof file.filename !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') return []
          return [{ filename: file.filename, sha256: file.sha256, size: file.size, ...(Number.isSafeInteger(file.fileId) ? { fileId: Number(file.fileId) } : {}) }]
        })
      : undefined,
    packageManifest: source.packageManifest && typeof source.packageManifest === 'object' && !Array.isArray(source.packageManifest)
      ? source.packageManifest as TestdataPackageManifest
      : undefined,
    writerId: typeof source.writerId === 'string' ? source.writerId : undefined,
  }
}

/** Return the affected logical data slot without exposing operation internals. */
export function testdataOperationSlot(value: unknown, metadata?: unknown): 'STABLE' | 'EVOLVING' {
  // Prefer the structured operation column.  The second argument and the
  // object form keep this helper compatible with old callers/tests that only
  // have the JSON metadata available.
  if (value === 'EVOLVING' || (value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>).slot === 'EVOLVING')) return 'EVOLVING'
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata) && (metadata as Record<string, unknown>).slot === 'EVOLVING') return 'EVOLVING'
  return 'STABLE'
}

export function fileManifestHash(files: Array<{ filename: string; size: number; sha256: string }>) {
  const canonical = [...files]
    .map(file => ({ filename: file.filename.replace(/\\/g, '/').toLowerCase(), size: file.size, sha256: file.sha256.toLowerCase() }))
    .sort((a, b) => a.filename.localeCompare(b.filename, 'en', { numeric: true }))
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

const operationErrorMessages: Record<string, string> = {
  WRITER_FAILED: '测试数据应用失败，请重试',
  IMPORT_RECOVERED_AFTER_RESTART: '服务重启导致导入中断，请重新检查并操作',
  DATA_OPERATION_UPLOAD_UNCERTAIN: '文件上传状态待确认，请稍后刷新或联系管理员',
  DATA_OPERATION_UPLOAD_FAILED: '文件上传失败，请重试',
  REMOTE_BYTES_REQUIRES_RECONCILIATION: '上次操作结果待确认，请稍后刷新或联系管理员',
  DATA_OPERATION_FAILED: '数据操作未生效，请重试',
  DATA_OPERATION_BASE_CHANGED: '测试数据已更新，请刷新后重试',
  TESTDATA_EXPORT_READER_FAILED: '当前测试数据正在更新，暂时无法导出',
  TESTDATA_EXPORT_EXPIRED: '导出任务已失效，请重新发起',
  ACTIVE_HASH_MISMATCH: '测试数据校验不一致，请重新同步后重试',
  ACTIVE_OBJECT_MISSING: '部分测试数据文件缺失，请重新上传',
  INVENTORY_PENDING: '评测节点数据尚未同步完成，请稍后重试',
  TEST_SET_SLOT_FENCE_CONFLICT: '测试数据已更新，请刷新后重试',
}

function operationErrorMessage(errorCode: string | null | undefined) {
  if (!errorCode) return '数据操作未生效'
  return operationErrorMessages[errorCode] || '数据操作未生效，请重试或联系管理员'
}

export function testdataOperationView(operation: {
  id: string; problemId: number; kind: string; state: string; errorCode: string | null; metadata: Prisma.JsonValue | null; createdAt: Date; updatedAt: Date
}) {
  const meta = asMeta(operation.metadata)
  // 是否影响当前数据取决于实际图和 fencing 身份，不能仅凭任务未结束推断。
  const identities = operation.metadata as { baseIdentity?: DataIdentity; observedIdentity?: DataIdentity } | null
  const currentDataUnaffected = operation.kind === 'EXPORT' || Boolean(identities?.baseIdentity && identities.observedIdentity
    ? identities.baseIdentity.graphHash === identities.observedIdentity.graphHash && identities.baseIdentity.fencingToken === identities.observedIdentity.fencingToken
    : operation.state === 'REQUESTED')
  const pending = ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'].includes(operation.state)
  const outcome: 'pending' | 'succeeded' | 'unknown' | 'failed' = pending
    ? 'pending'
    : operation.state === 'SUCCEEDED'
      ? 'succeeded'
      : ['UNCERTAIN', 'RECONCILE_REQUIRED'].includes(operation.state)
        ? 'unknown'
        : 'failed'
  const phase: 'checking' | 'uploading' | 'waiting' | 'applying' | 'finished' = pending
    ? operation.kind === 'EXPORT' ? 'checking' : operation.state === 'REQUESTED' ? 'uploading' : operation.state === 'VERIFYING' ? 'checking' : operation.state === 'DB_COMMITTED' ? 'waiting' : 'applying'
    : 'finished'
  const message = pending && meta?.writerStatus === 'SUCCEEDED' ? '数据已切换，正在等待评测节点确认' : pending
    ? phase === 'uploading' ? '等待上传文件' : phase === 'checking' ? operation.kind === 'EXPORT' ? '正在准备导出数据' : '正在检查数据' : phase === 'waiting' ? '已提交，等待数据安全生效' : '正在启用数据'
    : operation.state === 'SUCCEEDED' ? '数据操作已完成' : ['UNCERTAIN', 'RECONCILE_REQUIRED'].includes(operation.state) ? '上次操作结果待确认，请稍后刷新或联系管理员' : operationErrorMessage(operation.errorCode)
  return {
    operationId: operation.id,
    problemId: operation.problemId,
    state: operation.state,
    phase,
    outcome,
    uploadedFiles: meta?.files.length || meta?.remoteFiles?.length || 0,
    totalFiles: meta?.files.length || meta?.remoteFiles?.length || 0,
    errorCode: operation.errorCode,
    message,
    currentDataUnaffected,
    createdAt: operation.createdAt,
    updatedAt: operation.updatedAt,
  }
}

async function projectOperationWriter(operation: TestdataOperation) {
  const observed = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: operation.problemId, slot: testdataOperationSlot(operation.slot, operation.metadata) } }, select: { graphHash: true, fencingToken: true } })
  operation = { ...operation, metadata: { ...(operation.metadata as object || {}), ...(observed ? { observedIdentity: observed } : {}) } }
  if (operation.state !== 'DB_COMMITTED') return operation
  const meta = asMeta(operation.metadata)
  if (!meta?.writerId) return operation
  const writer = await prisma.problemTestSetWriter.findUnique({ where: { id: meta.writerId }, select: { status: true, errorCode: true } })
  if (!writer || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(writer.status)) return operation
  operation = { ...operation, metadata: { ...(operation.metadata as object || {}), writerStatus: writer.status } }
  // A fixed Judge writer only changes the logical slot.  The parent import
  // must remain pending until the authenticated Home inventory has proved the
  // same files on the current connection/volume.  Otherwise a successful
  // upload can be shown as an enabled dataset while submissions still fail
  // the physical evidence gate.
  if (writer.status === 'SUCCEEDED' && judgeLocalDataMode()) {
    const home = await prisma.problemJudgeHome.findUnique({
      where: { problemId: operation.problemId },
      select: { dataState: true, currentInventorySnapshotId: true, dataManifestHash: true },
    })
    if (home?.dataState !== 'READY' || !home.currentInventorySnapshotId || !home.dataManifestHash) return operation
  }
  // Status reads must be side-effect free. The durable operation reconciler
  // owns the DB transition; until it runs, project the terminal Writer result
  // for this response without mutating the operation from a GET request.
  return {
    ...operation,
    state: writer.status === 'SUCCEEDED' ? 'SUCCEEDED' as const : 'FAILED' as const,
    errorCode: writer.status === 'SUCCEEDED' ? null : writer.errorCode || 'WRITER_FAILED',
  }
}

/**
 * Close parent import operations after their asynchronous Writer has reached
 * a terminal state. This is deliberately a bounded, idempotent sweep: a
 * browser GET may project the result for display, but only this worker (or the
 * inventory transaction below) mutates the durable operation state.
 */
export async function reconcilePendingTestdataImportOperations(limit = 100) {
  const operations = await prisma.testdataOperation.findMany({
    where: { kind: 'IMPORT', state: 'DB_COMMITTED', metadata: { path: ['writerId'], string_starts_with: '' } },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })
  let succeeded = 0
  let failed = 0
  for (const operation of operations) {
    const meta = asMeta(operation.metadata)
    if (!meta?.writerId) continue
    const writer = await prisma.problemTestSetWriter.findUnique({ where: { id: meta.writerId }, select: { status: true, errorCode: true } })
    if (!writer || !['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(writer.status)) continue
    if (writer.status === 'SUCCEEDED' && judgeLocalDataMode()) {
      const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: operation.problemId }, select: { dataState: true, currentInventorySnapshotId: true, dataManifestHash: true } })
      if (home?.dataState !== 'READY' || !home.currentInventorySnapshotId || !home.dataManifestHash) continue
    }
    const result = await prisma.testdataOperation.updateMany({
      where: { id: operation.id, state: 'DB_COMMITTED' },
      data: {
        state: writer.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED',
        errorCode: writer.status === 'SUCCEEDED' ? null : writer.errorCode || 'WRITER_FAILED',
        metadata: { ...(operation.metadata as object || {}), phase: 'finished', writerStatus: writer.status } satisfies Prisma.InputJsonValue,
      },
    })
    if (!result.count) continue
    if (writer.status === 'SUCCEEDED') succeeded++
    else failed++
  }
  return { scanned: operations.length, succeeded, failed }
}

/** Recover an import claimed by a process that died before creating a Writer. */
export async function recoverInterruptedTestdataImportOperations(limit = 100, staleMs = 2 * 60_000) {
  const cutoff = new Date(Date.now() - staleMs)
  const rows = await prisma.testdataOperation.findMany({
    where: { kind: 'IMPORT', state: 'VERIFYING', updatedAt: { lt: cutoff } },
    orderBy: { updatedAt: 'asc' },
    take: limit,
    select: { id: true, metadata: true },
  })
  let recovered = 0
  for (const row of rows) {
    const meta = asMeta(row.metadata)
    const changed = await prisma.testdataOperation.updateMany({
      where: { id: row.id, state: 'VERIFYING', updatedAt: { lt: cutoff } },
      data: {
        state: 'REQUESTED',
        errorCode: 'IMPORT_RECOVERED_AFTER_RESTART',
        ...(meta ? { metadata: { ...meta, phase: 'recovered' } satisfies Prisma.InputJsonValue } : {}),
      },
    })
    recovered += changed.count
  }
  return { scanned: rows.length, recovered }
}

/** Reconcile the durable import operation with its asynchronous slot writer. */
export async function syncLatestTestdataImportOperation(problemId: number, slot: 'STABLE' | 'EVOLVING' = 'STABLE') {
  // Slot is a first-class indexed field. This avoids the old bounded
  // metadata scan, which could miss the relevant EVOLVING operation after a
  // busy problem accumulated more than the scan window of STABLE imports.
  const operation = await prisma.testdataOperation.findFirst({
    where: { problemId, kind: 'IMPORT', slot },
    orderBy: { updatedAt: 'desc' },
  })
  if (!operation) return null
  const current = await projectOperationWriter(operation)
  return current
}

function requestHash(problemId: number, requestKey: string) {
  // The request key is the idempotency identity. Mode/source belong to the
  // immutable operation metadata and therefore cannot create a second
  // operation under the same key.
  return crypto.createHash('sha256').update(JSON.stringify({ problemId, requestKey, kind: 'IMPORT' })).digest('hex')
}

export async function createTestdataImport(user: JwtPayload, problemId: string, input: { requestKey?: string; mode: 'append' | 'replace'; source: 'official' | 'sample'; slot?: 'STABLE' | 'EVOLVING' }) {
  await authorizeTestdata(user, problemId)
  const numericProblemId = Number(problemId)
  const requestKey = input.requestKey || crypto.randomUUID()
  const hash = requestHash(numericProblemId, requestKey)
  const home = judgeLocalDataMode()
    ? await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
    : null
  const existing = await prisma.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'IMPORT', requestHash: hash } } })
  if (existing) {
    if (existing.homeEpoch === null && home?.homeEpoch !== undefined) {
      await prisma.testdataOperation.update({ where: { id: existing.id }, data: { homeEpoch: home.homeEpoch } })
      existing.homeEpoch = home.homeEpoch
    }
    const meta = asMeta(existing.metadata)
    if (meta && (meta.mode !== input.mode || meta.source !== input.source || existing.slot !== (input.slot || 'STABLE'))) {
      throw new TestdataApplicationError(409, '同一请求键已经用于另一种数据操作，请使用新的请求键', 'DATA_OPERATION_REQUEST_CONFLICT')
    }
    return testdataOperationView(existing)
  }
  const base = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot: input.slot || 'STABLE' } }, select: { graphHash: true, fencingToken: true } })
  let created: TestdataOperation
  try {
    created = await prisma.testdataOperation.create({
      data: {
        problemId: numericProblemId, kind: 'IMPORT', requestHash: hash, actorUserId: String(user.userId), source: 'orchestrated-import', state: 'REQUESTED',
        homeEpoch: home?.homeEpoch,
        slot: input.slot || 'STABLE',
        metadata: { ...(base ? { baseIdentity: base } : {}), requestKey, mode: input.mode, source: input.source, slot: input.slot || 'STABLE', files: [] } satisfies Prisma.InputJsonValue,
      },
    })
  } catch (error) {
    // Two browser retries may race between the initial lookup and INSERT. The
    // unique request identity is the serialization point; return the winner
    // instead of leaking Prisma P2002 or creating a second upload directory.
    if ((error as { code?: string })?.code !== 'P2002') throw error
    const concurrent = await prisma.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'IMPORT', requestHash: hash } } })
    if (!concurrent) throw error
    const concurrentMeta = asMeta(concurrent.metadata)
    if (concurrentMeta && (concurrentMeta.mode !== input.mode || concurrentMeta.source !== input.source || concurrent.slot !== (input.slot || 'STABLE'))) {
      throw new TestdataApplicationError(409, '同一请求键已经用于另一种数据操作，请使用新的请求键', 'DATA_OPERATION_REQUEST_CONFLICT')
    }
    return testdataOperationView(concurrent)
  }
  prepareTestdataOperationUpload(problemId, created.id)
  return testdataOperationView(created)
}

async function appendImportMetadata(user: JwtPayload, problemId: string, operationId: string, files: Array<{ filename: string; size: number; sha256: string; fileId?: number }>, packageManifest?: TestdataPackageManifest, requestedNames?: string[]) {
  await authorizeTestdata(user, problemId)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "TestdataOperation" WHERE id = ${operationId} FOR UPDATE`
    const operation = await tx.testdataOperation.findFirst({ where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) } })
    if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
    const meta = asMeta(operation.metadata)
    if (!meta) throw new TestdataApplicationError(409, '导入操作元数据无效', 'DATA_OPERATION_INVALID')
    const incoming = files.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256, ...(Number.isSafeInteger(file.fileId) ? { fileId: file.fileId } : {}) }))
    // 固定评测机可能重新编号或复用已有文件，重传仍按原始文件名和实际回执摘要核对。
    if (requestedNames && requestedNames.length !== incoming.length) throw new TestdataApplicationError(409, '上传回执不完整，请核对操作状态', 'DATA_OPERATION_RECEIPT_MISSING')
    const incomingHash = fileManifestHash(requestedNames ? incoming.map((file, i) => ({ ...file, filename: requestedNames[i] })) : incoming)
    const recordedFiles = meta.files.length ? meta.files : (meta.remoteFiles || [])
    const existingHash = meta.manifestHash || (recordedFiles.length ? fileManifestHash(recordedFiles) : null)
    if (existingHash && existingHash !== incomingHash) {
      throw new TestdataApplicationError(409, '同一请求键已经绑定另一批测试数据，请使用新的请求键重新导入', 'DATA_OPERATION_REQUEST_CONFLICT')
    }
    // Once commit has started the file plan is immutable.  Allowing another
    // multipart request to move DB_COMMITTED back to REQUESTED could append a
    // different batch after the Writer was already created, breaking the
    // request-key/idempotency contract and making the parent operation refer to
    // a different dataset than the one the Writer applied.
    if (operation.state !== 'REQUESTED') return testdataOperationView(operation)
    // One request key identifies one logical batch. A retry with the same
    // manifest is idempotent; a different manifest is a hard conflict and must
    // never be appended to the original operation.
    if (recordedFiles.length) {
      const updated = await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'REQUESTED', errorCode: null, metadata: { ...meta, manifestHash: existingHash, ...(packageManifest ? { packageManifest } : {}) } satisfies Prisma.InputJsonValue } })
      return testdataOperationView(updated)
    }
    const updated = await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'REQUESTED', errorCode: null, metadata: { ...meta, manifestHash: incomingHash, files: incoming, ...(packageManifest ? { packageManifest } : {}) } satisfies Prisma.InputJsonValue } })
    return testdataOperationView(updated)
  })
}

export async function appendTestdataImportFiles(user: JwtPayload, problemId: string, operationId: string, staged: StagedTestdataFile[], packageManifest?: TestdataPackageManifest) {
  return appendImportMetadata(user, problemId, operationId, staged.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })), packageManifest)
}

export async function appendRemoteTestdataImportFiles(user: JwtPayload, problemId: string, operationId: string, files: Array<{ filename: string; size: number; sha256: string; fileId?: number }>, packageManifest?: TestdataPackageManifest, requestedNames?: string[]) {
  return appendImportMetadata(user, problemId, operationId, files, packageManifest, requestedNames)
}

/**
 * Check an uploaded batch against the durable operation before a fixed Judge
 * receives any bytes.  The request key identifies one immutable manifest:
 * terminal operations are observable only, an already-recorded identical
 * batch is idempotent, and a different batch is a hard conflict.
 */
export async function admitTestdataImportBatch(
  user: JwtPayload,
  problemId: string,
  operationId: string,
  files: Array<{ filename: string; size: number; sha256: string }>,
) {
  await authorizeTestdata(user, problemId)
  return prisma.$transaction(async tx => {
    // Claim the manifest while the operation row is locked.  The transaction
    // commits before any physical upload starts, so a second HTTP request
    // cannot stream a different batch for the same request key concurrently.
    await tx.$queryRaw`SELECT id FROM "TestdataOperation" WHERE id = ${operationId} FOR UPDATE`
    const operation = await tx.testdataOperation.findFirst({
      where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) },
    })
    if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
    const meta = asMeta(operation.metadata)
    if (!meta) throw new TestdataApplicationError(409, '导入操作元数据无效', 'DATA_OPERATION_INVALID')
    const incomingHash = fileManifestHash(files)
    const recordedFiles = meta.files.length ? meta.files : (meta.remoteFiles || [])
    const existingHash = meta.manifestHash || (recordedFiles.length ? fileManifestHash(recordedFiles) : null)
    if (existingHash && existingHash !== incomingHash) {
      throw new TestdataApplicationError(409, '同一请求键已经绑定另一批测试数据，请使用新的请求键重新导入', 'DATA_OPERATION_REQUEST_CONFLICT')
    }
    if (operation.state !== 'REQUESTED' || existingHash) {
      return {
        operation,
        view: testdataOperationView(operation),
        state: operation.state,
        identicalManifest: Boolean(existingHash),
      }
    }
    const claimed = await tx.testdataOperation.update({
      where: { id: operation.id },
      data: {
        metadata: {
          ...meta,
          manifestHash: incomingHash,
          uploadClaimedAt: new Date().toISOString(),
        } satisfies Prisma.InputJsonValue,
      },
    })
    return {
      operation: claimed,
      view: testdataOperationView(claimed),
      state: claimed.state,
      identicalManifest: false,
    }
  })
}

/**
 * Close the durable import when the multipart upload itself fails before the
 * batch can be appended to the operation.  Without this transition a lost
 * stream could leave the operation in REQUESTED forever, making the UI show
 * an upload that never existed and preventing a deterministic retry.
 *
 * If fixed-Judge bytes may have reached the node, the physical outcome is
 * ambiguous even after best-effort cleanup, so keep the operation UNCERTAIN
 * and require inventory reconciliation.  A failure before any remote byte
 * was accepted is a normal FAILED operation and can be retried explicitly.
 */
export async function closeFailedTestdataImportUpload(
  user: JwtPayload,
  problemId: string,
  operationId: string,
  options: {
    remoteWriteAttempted: boolean
    onlyIfUnclaimed?: boolean
    errorCode?: string
    /** Durable receipt of bytes accepted by a fixed Judge before failure. */
    remoteFiles?: Array<{ filename: string; size: number; sha256: string; fileId?: number }>
  },
) {
  await authorizeTestdata(user, problemId)
  const operation = await prisma.testdataOperation.findFirst({
    where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) },
  })
  if (!operation) return null
  const state = options.remoteWriteAttempted ? 'UNCERTAIN' as const : 'FAILED' as const
  const errorCode = options.errorCode || (options.remoteWriteAttempted ? 'DATA_OPERATION_UPLOAD_UNCERTAIN' : 'DATA_OPERATION_UPLOAD_FAILED')
  const metadata = asMeta(operation.metadata)
  // 未取得清单的重传请求不能把其他已接收或正在上传的批次标为失败。
  if (options.onlyIfUnclaimed && (metadata?.manifestHash || metadata?.files.length || metadata?.remoteFiles?.length)) return testdataOperationView(operation)
  const remoteFiles = options.remoteFiles?.length ? options.remoteFiles : metadata?.remoteFiles
  const result = await prisma.testdataOperation.updateMany({
    where: { id: operation.id, state: 'REQUESTED', ...(options.onlyIfUnclaimed ? { updatedAt: operation.updatedAt } : {}) },
    data: {
      state,
      errorCode,
      ...(metadata ? {
        metadata: {
          ...metadata,
          phase: 'upload_failed',
          uploadErrorCode: errorCode,
          ...(remoteFiles?.length ? { remoteFiles } : {}),
        } satisfies Prisma.InputJsonValue,
      } : {}),
    },
  })
  if (!result.count) return testdataOperationView(operation)
  return testdataOperationView({
    ...operation,
    state,
    errorCode,
    metadata: metadata ? ({
      ...metadata,
      phase: 'upload_failed',
      uploadErrorCode: errorCode,
      ...(remoteFiles?.length ? { remoteFiles } : {}),
    } as unknown as Prisma.JsonValue) : operation.metadata,
    updatedAt: new Date(),
  })
}

/** Read the immutable source selected when the import operation was created. */
export async function getTestdataImportSource(user: JwtPayload, problemId: string, operationId: string) {
  await authorizeTestdata(user, problemId)
  const operation = await prisma.testdataOperation.findFirst({ where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) } })
  if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
  const meta = asMeta(operation.metadata)
  if (!meta) throw new TestdataApplicationError(409, '导入操作元数据无效', 'DATA_OPERATION_INVALID')
  return meta.source
}

async function loadStagedFiles(problemId: string, operationId: string, meta: ImportMeta): Promise<StagedTestdataFile[]> {
  const root = prepareTestdataOperationUpload(problemId, operationId)
  const output: StagedTestdataFile[] = []
  for (const item of meta.files) {
    const target = safeTestdataJoin(path.join(root, 'extracted'), item.filename)
    const stat = await fs.promises.stat(target).catch(() => null)
    if (!stat?.isFile() || stat.size !== item.size) throw new TestdataApplicationError(422, `文件 ${item.filename} 未完整上传`, 'DATA_OPERATION_FILE_MISSING')
    const hash = crypto.createHash('sha256')
    for await (const chunk of fs.createReadStream(target)) hash.update(chunk)
    if (hash.digest('hex') !== item.sha256) throw new TestdataApplicationError(422, `文件 ${item.filename} 校验失败`, 'DATA_OPERATION_FILE_HASH_MISMATCH')
    output.push({ filename: item.filename, path: target, size: item.size, sha256: item.sha256 })
  }
  return output
}

// 固定评测机按内容复用同类文件。包中的输入和答案即使编号不同也必须保持原配对。
export function resolveAcmPackagePairs(
  manifest: TestdataPackageManifest,
  receipts: Array<{ filename: string; sha256: string; size: number }>,
) {
  const key = (name: string, hash: string, size: number) =>
    [testdataFileRole(name), hash.toLowerCase(), size].join(':')
  const names = new Map(receipts.map(file => [key(file.filename, file.sha256, file.size), file.filename]))
  const aliases = new Map(manifest.files.map(file => [
    normalizePackageName(file.filename), names.get(key(file.filename, file.sha256, file.size)),
  ]))
  const unique = new Map<string, { input: string; output: string; source: 'official' }>()
  for (const item of manifest.cases) {
    const input = aliases.get(normalizePackageName(item.input))
    const output = aliases.get(normalizePackageName(item.output))
    if (!input || !output || testdataFileRole(input) !== 'input' || testdataFileRole(output) !== 'output') {
      throw new TestdataApplicationError(422, '导入包测试点缺少对应文件回执', 'DATA_OPERATION_INCOMPLETE_PAIR')
    }
    unique.set(input + ':' + output, { input, output, source: 'official' })
  }
  return [...unique.values()]
}

function normalizePackageName(value: string) {
  return value.replace(/\\/g, '/').replace(/^data\//i, '')
}

/**
 * Rebind an exported score graph to the newly imported file/object identities.
 *
 * An export contains logical names and old database ids.  A new import is
 * append-only, so the same bytes may receive different numeric names and must
 * never reuse the old testcase/object ids.  The package hashes are the stable
 * join key; all ids below are resolved from the current problem after upload.
 */
async function remapPackageScoreSpec(
  problemId: number,
  packageManifest: TestdataPackageManifest,
  refreshed: Awaited<ReturnType<typeof listTestdata>>,
  expectedMode: 'acm' | 'oi',
): Promise<TestSetSlotSpec> {
  const raw = packageManifest.scoreSpec as unknown
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TestdataApplicationError(409, '导出包缺少有效评分安排', 'DATA_OPERATION_PACKAGE_SCORE_SPEC_INVALID')
  const source = raw as Partial<TestSetSlotSpec>
  if (source.mode !== expectedMode) throw new TestdataApplicationError(409, '导出包的评测方式与当前题目不一致，请先确认评分设置', 'DATA_OPERATION_PACKAGE_CONFIG_CONFLICT')

  const manifestFiles = new Map(packageManifest.files.map(file => [normalizePackageName(file.filename), file]))
  const currentFiles = refreshed.files
  const objectRows = await prisma.testdataObject.findMany({
    where: { problemId, sha256: { in: [...new Set(currentFiles.map(file => file.sha256).filter((value): value is string => Boolean(value)))] } },
    select: { id: true, sha256: true },
  })
  const objectByHash = new Map(objectRows.map(row => [row.sha256.toLowerCase(), row.id]))
  const testcaseRows = await prisma.problemTestcase.findMany({
    where: { problemId },
    select: {
      id: true, inputFileId: true, outputFileId: true, inputSha256: true, outputSha256: true,
      InputFile: { select: { filename: true, sha256: true } },
      OutputFile: { select: { filename: true, sha256: true } },
    },
  })

  const resolvePair = (inputName: string, outputName: string) => {
    const inputManifest = manifestFiles.get(normalizePackageName(inputName))
    const outputManifest = manifestFiles.get(normalizePackageName(outputName))
    if (!inputManifest || !outputManifest) throw new TestdataApplicationError(409, `导出包引用的测试点 ${inputName} 不存在`, 'DATA_OPERATION_PACKAGE_SCORE_SPEC_INVALID')
    const inputHash = inputManifest.sha256.toLowerCase(), outputHash = outputManifest.sha256.toLowerCase()
    const row = testcaseRows.find(item =>
      (item.inputSha256 || item.InputFile.sha256)?.toLowerCase() === inputHash
      && (item.outputSha256 || item.OutputFile.sha256)?.toLowerCase() === outputHash,
    )
    if (!row) throw new TestdataApplicationError(409, `导出包测试点 ${inputName} 未在当前题目中找到`, 'DATA_OPERATION_PACKAGE_FILE_MISSING')
    const inputFile = refreshed.files.find(file => file.id === String(row.inputFileId))
    const outputFile = refreshed.files.find(file => file.id === String(row.outputFileId))
    const inputObjectId = objectByHash.get(inputHash), outputObjectId = objectByHash.get(outputHash)
    if (!inputFile || !outputFile || !inputObjectId || !outputObjectId) throw new TestdataApplicationError(409, `导出包测试点 ${inputName} 缺少对象记录`, 'DATA_OPERATION_PACKAGE_OBJECT_MISSING')
    return { row, inputFile, outputFile, inputObjectId, outputObjectId }
  }

  const sourceByPair = new Map(packageManifest.cases.map(item => [
    `${normalizePackageName(item.input)}\\0${normalizePackageName(item.output)}`,
    item.source === 'sample' || item.source === 'hack' ? item.source : 'official',
  ] as const))
  const remapCase = (item: SlotCaseSpec): SlotCaseSpec => {
    const pair = resolvePair(item.inputName, item.outputName)
    const source = sourceByPair.get(`${normalizePackageName(item.inputName)}\\0${normalizePackageName(item.outputName)}`) || item.source || 'official'
    return { ...item, testcaseId: pair.row.id, inputName: pair.inputFile.filename, outputName: pair.outputFile.filename, inputObjectId: pair.inputObjectId, outputObjectId: pair.outputObjectId, source }
  }

  if (source.mode === 'acm') {
    if (!Array.isArray(source.cases)) throw new TestdataApplicationError(409, '导出包缺少 ACM 测试点安排', 'DATA_OPERATION_PACKAGE_SCORE_SPEC_INVALID')
    return { mode: 'acm', cases: source.cases.map(item => remapCase(item as SlotCaseSpec)) }
  }
  if (!Array.isArray(source.subtasks)) throw new TestdataApplicationError(409, '导出包缺少 OI 子任务安排', 'DATA_OPERATION_PACKAGE_SCORE_SPEC_INVALID')
  return {
    mode: 'oi',
    subtasks: source.subtasks.map(subtask => ({
      id: Number(subtask.id), score: Number(subtask.score), if: Array.isArray(subtask.if) ? subtask.if.map(Number) : [],
      groups: Array.isArray(subtask.groups) ? subtask.groups.map(group => ({
        key: String(group.key), name: String(group.name), kind: group.kind === 'hack_gate' ? 'hack_gate' as const : 'official' as const,
        score: Number(group.score), type: group.type === 'max' || group.type === 'sum' ? group.type : 'min' as const,
        cases: Array.isArray(group.cases) ? group.cases.map(item => remapCase(item as SlotCaseSpec)) : [],
      })) : [],
    })),
  }
}

export async function commitTestdataImport(user: JwtPayload, problemId: string, operationId: string, expectedRevision?: string, confirmReplace = false) {
  const problem = await authorizeTestdata(user, problemId)
  const numericProblemId = Number(problemId)
  const operation = await prisma.testdataOperation.findFirst({ where: { id: operationId, problemId: numericProblemId, kind: 'IMPORT', actorUserId: String(user.userId) } })
  if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
  // Commit is a one-shot transition.  A repeated request must observe the
  // original durable operation instead of creating a second Writer or
  // applying the same batch twice.
  if (operation.state !== 'REQUESTED') {
    return testdataOperationView(operation.state === 'DB_COMMITTED' ? await projectOperationWriter(operation) : operation)
  }
  const meta = asMeta(operation.metadata)
  if (!meta || !meta.files.length) throw new TestdataApplicationError(422, '请先上传输入和答案文件', 'DATA_OPERATION_EMPTY')
  // The structured column is authoritative for new rows; metadata is only a
  // compatibility fallback for rows created before the slot migration.
  const operationSlot: 'STABLE' | 'EVOLVING' = operation.slot === 'EVOLVING' ? 'EVOLVING' : testdataOperationSlot(operation.metadata)
  if (meta.mode === 'replace' && !confirmReplace) throw new TestdataApplicationError(409, '替换整套数据需要明确确认，当前导入未改变原数据', 'DATA_OPERATION_REPLACE_REQUIRES_CONFIRMATION')
  if (expectedRevision) {
    const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot: operationSlot } }, select: { fencingToken: true } })
    // The status endpoint exposes an opaque revision
    // (`<slot>:<fence>:...`) while older callers may still send the bare
    // fencing token. Both forms are accepted, but the comparison always uses
    // the operation's authoritative slot fence.
    const expectedFence = expectedRevision.includes(':') ? expectedRevision.split(':')[1] : expectedRevision
    if (current && String(current.fencingToken) !== expectedFence) throw new TestdataApplicationError(409, '评测数据已变化，请刷新后重新确认', 'DATA_OPERATION_BASE_CHANGED')
  }
  const claimed = await prisma.testdataOperation.updateMany({
    where: { id: operation.id, state: 'REQUESTED' },
    data: { state: 'VERIFYING', errorCode: null },
  })
  if (!claimed.count) {
    const latest = await prisma.testdataOperation.findUniqueOrThrow({ where: { id: operation.id } })
    return testdataOperationView(latest.state === 'DB_COMMITTED' ? await projectOperationWriter(latest) : latest)
  }
  try {
    const baseSlot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot: operationSlot } }, select: { graphHash: true, fencingToken: true } })
    if (meta.baseIdentity && (!baseSlot || baseSlot.graphHash !== meta.baseIdentity.graphHash || baseSlot.fencingToken !== meta.baseIdentity.fencingToken)) {
      throw new TestdataApplicationError(409, '评测数据已变化，请重新确认导入', 'DATA_OPERATION_BASE_CHANGED')
    }
    const baseCases = await prisma.problemTestSetSlotCase.findMany({ where: { problemId: numericProblemId, slot: operationSlot }, select: { inputObjectId: true, outputObjectId: true } })
    const baseObjects = await prisma.testdataObject.findMany({ where: { id: { in: [...new Set(baseCases.flatMap(item => [item.inputObjectId, item.outputObjectId]))] } }, select: { id: true, sha256: true } })
    const baseHashes = new Map(baseObjects.map(item => [item.id, item.sha256]))
    const basePairs = new Set(baseCases.map(item => `${baseHashes.get(item.inputObjectId)}:${baseHashes.get(item.outputObjectId)}`))
    const staged = judgeLocalDataMode() ? [] : await loadStagedFiles(problemId, operationId, meta)
    const uploaded = judgeLocalDataMode()
      ? meta.files.map(file => ({ ...file, id: 0, status: 'remote' }))
      : await uploadTestdata(problemId, staged, false, prepareTestdataOperationUpload(problemId, operationId), meta.source, meta.packageManifest, undefined, operation.actorUserId ?? user.userId)
    const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot: operationSlot } }, select: { mode: true, graphHash: true, fencingToken: true, judgeConfig: true, judgeConfigHash: true } })
    if (baseSlot && slot && (slot.graphHash !== baseSlot.graphHash || slot.fencingToken !== baseSlot.fencingToken)) throw new TestdataApplicationError(409, '导入期间评测数据已变化，请重新确认', 'DATA_OPERATION_BASE_CHANGED')
    if (!slot) {
      throw new TestdataApplicationError(409, '请先配置评测方式，再导入并启用数据', 'DATA_OPERATION_CONFIG_REQUIRED')
    }
    // A fixed Judge knows only the batch-wide source during relay upload.
    // Reconcile exported package case sources before constructing the active
    // selection so samples cannot accidentally become scored formal cases.
    if (meta.packageManifest) await applyTestdataPackageSources(numericProblemId, meta.packageManifest)
    const refreshed = await listTestdata(problemId)
    const byName = new Map(refreshed.files.map(file => [file.filename, file]))
    let writer
    if (slot.mode === 'acm') {
      const uploadedNames = new Set(uploaded.map(file => file.filename))
      // The selection API always adds every registered sample to the active
      // ACM execution view.  A sample import therefore uses the existing
      // formal selection as its base and lets the API append the newly
      // registered samples; it must not be rejected just because the batch
      // itself contains no scored pair.
      let formalPairs: Array<Pick<typeof refreshed.pairs[number], 'input' | 'output' | 'source'>> = refreshed.pairs.filter(pair => pair.source !== 'sample')
      const pkg = meta.packageManifest
      if (judgeLocalDataMode() && meta.source === 'official' && pkg?.cases.length
        && pkg.cases.every(item => !item.source || item.source === 'official')) {
        const previous = formalPairs.filter(pair => {
          const input = byName.get(pair.input)
          const output = byName.get(pair.output)
          return input && output && basePairs.has(`${input.sha256}:${output.sha256}`)
        })
        const received = resolveAcmPackagePairs(pkg, uploaded)
        const active = new Set(previous.map(pair => pair.input + ':' + pair.output))
        formalPairs = meta.mode === 'replace' ? received : [
          ...previous, ...received.filter(pair => !active.has(pair.input + ':' + pair.output)),
        ]
      }
      const pairedNames = new Set(formalPairs.flatMap(pair => [pair.input, pair.output]))
      if (meta.source !== 'sample') {
        const unmatched = uploaded.filter(file => !pairedNames.has(file.filename)).map(file => file.filename)
        if (unmatched.length || formalPairs.length === 0) {
          throw new TestdataApplicationError(422, '输入和答案必须先组成完整的正式测试点，未配对文件不会启用', 'DATA_OPERATION_INCOMPLETE_PAIR', { filenames: unmatched })
        }
      }
      const pairs = formalPairs.filter(pair => {
        const input = byName.get(pair.input)
        const output = byName.get(pair.output)
        const active = Boolean(input && output && basePairs.has(`${input.sha256}:${output.sha256}`))
        const inBatch = uploadedNames.has(pair.input) || uploadedNames.has(pair.output)
        // 只追加本批数据；文件池中已撤下的历史测试点不能重新进入活动集合。
        if (meta.source === 'sample') return active
        return meta.mode === 'replace' ? inBatch : active || inBatch
      }).flatMap(pair => {
        const input = byName.get(pair.input); const output = byName.get(pair.output)
        return input && output ? [{ inputFileId: input.id, outputFileId: output.id }] : []
      })
      writer = await applyTestdataSelection(user as any, problemId, { requestId: operation.id, slot: operationSlot, expectedFencingToken: slot.fencingToken, pairs })
    } else {
      // OI imports keep the existing scoring plan.  The imported bytes become
      // active only when that plan references their logical names; resolving
      // the plan here prevents a successful upload from silently discarding
      // subtask, dependency, or score semantics.
      let spec: TestSetSlotSpec
      try {
        if (meta.packageManifest?.scoreSpec) {
          // A package may carry its resolved graph, but importing it must not
          // silently replace a newer local scoring configuration.  Matching
          // the exported config hash is the explicit compatibility proof.
          if (meta.packageManifest.judgeConfigHash && meta.packageManifest.judgeConfigHash !== slot.judgeConfigHash) {
            throw new TestdataApplicationError(409, '导出包的评分设置已变化，请先确认当前题目的评分设置', 'DATA_OPERATION_PACKAGE_CONFIG_CONFLICT')
          }
          spec = await remapPackageScoreSpec(numericProblemId, meta.packageManifest, refreshed, slot.mode === 'oi' ? 'oi' : 'acm')
        } else {
          spec = await resolveConfigSpec(numericProblemId, slot.judgeConfig)
        }
      } catch (error) {
        if (error instanceof TestdataApplicationError) throw error
        throw new TestdataApplicationError(409, 'OI 题的评分配置无法解析，数据已上传但尚未启用', 'DATA_OPERATION_SCORING_REQUIRED')
      }
      // Samples are a shared execution concern, not an assignment-specific
      // option. They are registered independently from the OI score graph,
      // then appended to the executable config with source=sample. The Judge
      // can run them for feedback while excluding them from formal score and
      // capacity calculations. Missing sample objects fail this operation
      // without touching the currently active slot.
      const sampleRows = await prisma.problemTestcase.findMany({
        where: { problemId: numericProblemId, source: 'sample', enabled: true },
        include: { InputFile: true, OutputFile: true },
        orderBy: { orderIndex: 'asc' },
      })
      if (sampleRows.length) {
        const sampleHashes = [...new Set(sampleRows.flatMap(row => [row.inputSha256 || row.InputFile.sha256, row.outputSha256 || row.OutputFile.sha256]).filter((value): value is string => Boolean(value)))]
        const sampleObjects = await prisma.testdataObject.findMany({ where: { problemId: numericProblemId, sha256: { in: sampleHashes } } })
        const objectByHash = new Map(sampleObjects.map(item => [item.sha256, item]))
        const sampleSpecs: SlotCaseSpec[] = []
        for (const row of sampleRows) {
          const inputHash = row.inputSha256 || row.InputFile.sha256
          const outputHash = row.outputSha256 || row.OutputFile.sha256
          const inputObject = inputHash ? objectByHash.get(inputHash) : null
          const outputObject = outputHash ? objectByHash.get(outputHash) : null
          if (!inputObject || !outputObject) throw new TestdataApplicationError(422, '样例文件对象尚未登记，暂不能启用 OI 数据', 'DATA_OPERATION_SAMPLE_OBJECT_MISSING', { testcaseId: row.id })
          sampleSpecs.push({
            testcaseId: row.id,
            inputName: row.InputFile.filename,
            outputName: row.OutputFile.filename,
            inputObjectId: inputObject.id,
            outputObjectId: outputObject.id,
            source: 'sample',
            score: null,
            time: null,
            memory: null,
          })
        }
        spec = appendSamplesToOiSpec(spec, sampleSpecs)
      }
      writer = await replaceTestSetSlot({ problemId: numericProblemId, slot: operationSlot, source: 'admin_edit', sourceId: operation.id, requestedBy: String(user.userId), baseConfigText: slot.judgeConfig, spec, expectedFencingToken: slot.fencingToken })
    }
    const nextState = importOperationStateForWriter(writer.status, judgeLocalDataMode())
    const done = await prisma.testdataOperation.update({ where: { id: operation.id }, data: { state: nextState, errorCode: nextState === 'FAILED' ? writer.errorCode || 'WRITER_FAILED' : null, metadata: { ...meta, writerId: writer.id, files: uploaded.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })) } satisfies Prisma.InputJsonValue } })
    cleanupTestdataStaging(prepareTestdataOperationUpload(problemId, operationId))
    return testdataOperationView(done)
  } catch (error) {
    const code = error instanceof TestdataApplicationError ? error.code || 'DATA_OPERATION_FAILED' : 'DATA_OPERATION_FAILED'
    // In fixed-Judge mode the bytes were accepted before this method starts.
    // A failure while pairing, validating the score graph, or creating the
    // Writer therefore cannot be reported as an ordinary FAILED operation:
    // the remote outcome is still physically present and must be closed by
    // authenticated inventory reconciliation. Keep the immutable receipt in
    // `remoteFiles` and clear `files` so the reconciliation path can register
    // the reserved rows before anyone is allowed to retry the logical apply.
    const receiptCandidates = meta?.remoteFiles?.length ? meta.remoteFiles : meta?.files
    // The immutable import manifest may contain content duplicates.  Those
    // bytes are deleted by the relay and have no new reservation to
    // reconcile.  Only entries carrying a reserved database identity are a
    // physical receipt; including duplicate rows would make inventory
    // reconciliation fail with RESERVATION_MISSING and strand the operation.
    const remoteReceipt = judgeLocalDataMode() && receiptCandidates?.length
      ? receiptCandidates.filter(file => Number.isSafeInteger(file.fileId) && Number(file.fileId) > 0)
      : undefined
    const uncertain = Boolean(remoteReceipt?.length)
    const failed = await prisma.testdataOperation.update({
      where: { id: operation.id },
      data: {
        state: uncertain ? 'RECONCILE_REQUIRED' : 'FAILED',
        errorCode: uncertain ? 'REMOTE_BYTES_REQUIRES_RECONCILIATION' : code,
        ...(meta ? {
          metadata: {
            ...meta,
            ...(uncertain ? {
              files: [],
              remoteFiles: remoteReceipt,
              phase: 'commit_failed_remote',
              commitErrorCode: code,
            } : { phase: 'commit_failed' }),
          } satisfies Prisma.InputJsonValue,
        } : {}),
      },
    })
    // Keep the immutable staged batch for an explicit retry.  A failed
    // preparation must never destroy the user's upload or the last stable
    // dataset; a retention job can remove abandoned operations later.
    if (error instanceof TestdataApplicationError) throw error
    throw new TestdataApplicationError(422, '数据检查或启用失败，原正式数据未改变', code)
  }
}

/** Retry the same durable plan.  It never accepts a new file list or mode. */
export async function retryTestdataImport(user: JwtPayload, problemId: string, operationId: string) {
  await authorizeTestdata(user, problemId)
  const operation = await prisma.testdataOperation.findFirst({
    where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) },
  })
  if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
  // An uncertain remote write is not a normal retryable failure.  The fixed
  // Judge may already have accepted bytes, so retrying the same request key
  // before inventory reconciliation could create a second physical batch or
  // hide a partial write.  Only a durably failed preparation may be retried;
  // reconciliation must first settle UNCERTAIN/RECONCILE_REQUIRED.
  const retryPolicy = testdataOperationRetryPolicy(operation.state, operation.metadata)
  if (retryPolicy === 'reconcile') {
    throw new TestdataApplicationError(409, '上次操作结果待确认，暂不能重试，请稍后刷新或联系管理员', 'DATA_OPERATION_RECONCILIATION_REQUIRED')
  }
  if (retryPolicy !== 'retry') {
    if (retryPolicy === 'observe') return testdataOperationView(operation)
    throw new TestdataApplicationError(409, '当前操作不允许重试', 'DATA_OPERATION_NOT_RETRYABLE')
  }
  const meta = asMeta(operation.metadata)
  if (!meta?.files.length) throw new TestdataApplicationError(422, '原操作没有完整的上传批次，请重新导入', 'DATA_OPERATION_REUPLOAD_REQUIRED')
  if (!judgeLocalDataMode()) {
    const root = prepareTestdataOperationUpload(problemId, operation.id)
    const missing = await Promise.all(meta.files.map(async file => {
      const target = safeTestdataJoin(path.join(root, 'extracted'), file.filename)
      const stat = await fs.promises.stat(target).catch(() => null)
      return stat?.isFile() && stat.size === file.size ? null : file.filename
    }))
    if (missing.some(Boolean)) throw new TestdataApplicationError(409, '原上传批次已被清理，请重新选择文件导入', 'DATA_OPERATION_REUPLOAD_REQUIRED', { filenames: missing.filter(Boolean) })
  }
  const reopened = await prisma.testdataOperation.update({ where: { id: operation.id }, data: { state: 'REQUESTED', errorCode: null } })
  return commitTestdataImport(user, problemId, operation.id, undefined, meta.mode === 'replace')
    .catch(async error => {
      // Preserve the reopened operation's durable state and let the normal
      // commit path record the concrete failure.  This catch only prevents an
      // unhandled rejection from losing the operation identity.
      await prisma.testdataOperation.updateMany({ where: { id: reopened.id, state: { in: ['REQUESTED', 'VERIFYING'] } }, data: { state: 'FAILED', errorCode: error instanceof TestdataApplicationError ? error.code : 'DATA_OPERATION_FAILED' } })
      throw error
    })
}

/**
 * Decide whether a durable import can be retried without another physical
 * reconciliation.  Keeping this policy pure makes the dangerous boundary
 * testable without opening a database or contacting a Judge.
 */
export function testdataOperationRetryPolicy(state: string, metadata?: Prisma.JsonValue | null) {
  const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : null
  // Inventory reconciliation has already registered the reserved remote
  // files, but the logical slot still needs the original explicit commit.
  // This is the only safe way to retry that phase without uploading bytes a
  // second time.
  if (state === 'RECONCILE_REQUIRED' && meta?.phase === 'receipt_reconciled') return 'retry' as const
  if (['UNCERTAIN', 'RECONCILE_REQUIRED'].includes(state)) return 'reconcile' as const
  if (state === 'FAILED') return 'retry' as const
  if (['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING', 'SUCCEEDED'].includes(state)) return 'observe' as const
  return 'reject' as const
}

export async function getTestdataImport(user: JwtPayload, problemId: string, operationId: string) {
  await authorizeTestdata(user, problemId)
  const operation = await prisma.testdataOperation.findFirst({ where: { id: operationId, problemId: Number(problemId), kind: 'IMPORT', actorUserId: String(user.userId) } })
  if (!operation) throw new TestdataApplicationError(404, '数据导入操作不存在', 'DATA_OPERATION_NOT_FOUND')
  return testdataOperationView(await projectOperationWriter(operation))
}

/** Read a user-owned durable data operation without exposing unrelated operations. */
export async function getTestdataOperation(user: JwtPayload, problemId: string, operationId: string) {
  await authorizeTestdata(user, problemId)
  const operation = await prisma.testdataOperation.findFirst({
    where: { id: operationId, problemId: Number(problemId), actorUserId: String(user.userId), kind: { in: ['IMPORT', 'EXPORT'] } },
  })
  if (!operation) throw new TestdataApplicationError(404, '数据操作不存在', 'DATA_OPERATION_NOT_FOUND')
  return testdataOperationView(operation.kind === 'IMPORT' ? await projectOperationWriter(operation) : operation)
}
