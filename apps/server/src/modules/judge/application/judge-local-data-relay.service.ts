import type { IncomingHttpHeaders } from 'node:http'
import { prisma } from '../../../prisma'
import { recordJudgeLocalTestdata, releaseReservedNumericTestdataFile, reserveNumericTestdataFile, type TestdataWriteGuard } from '../../testdata/application/testdata.service'
import { requestHomeInventory } from './judge-data-replica.service'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'

/**
 * The fixed Judge accepted bytes, but a later DB or inventory step failed.
 * Callers must preserve this receipt and reconcile it; a best-effort delete
 * would turn an unknown outcome into silent data loss.
 */
export class JudgeLocalRelayUncertainError extends Error {
  constructor(
    message: string,
    public readonly remoteFiles: Array<{ filename: string; size: number; sha256: string; fileId?: number }>,
  ) {
    super(message)
    this.name = 'JudgeLocalRelayUncertainError'
  }
}

// 单节点环境也通过受认证的中继传输。配置不完整时禁止回退到其他环境。
function singleHomeId() {
  const id = process.env.JUDGE_SINGLE_HOME_ID
  if (id === undefined && process.env.JUDGE_DATA_RELAY_URL === undefined && process.env.JUDGE_DATA_RELAY_TOKEN === undefined) return
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id)) throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
  return id
}

function relayUrl(judgeId: string) {
  const single = singleHomeId()
  if (single) {
    const url = process.env.JUDGE_DATA_RELAY_URL
    const token = process.env.JUDGE_DATA_RELAY_TOKEN
    if (single !== judgeId || !url || !token) throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    return { url: url.replace(/\/$/, ''), token }
  }
  const key = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_URL_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_URL_TENCENT' : ''
  const tokenKey = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_TOKEN_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_TOKEN_TENCENT' : ''
  const url = key ? process.env[key] : undefined
  const token = tokenKey ? process.env[tokenKey] : undefined
  if (!url || !token) throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
  return { url: url.replace(/\/$/, ''), token }
}

/**
 * Upload bytes produced by a Judge task to the fixed Home.  The HTTP stream
 * route is intentionally request-shaped because browsers upload streams;
 * official data generation already has the bytes in memory, so it uses this
 * domain helper instead of fabricating an Express Request.  The relay receipt
 * is checked against the locally computed digest before the caller can adopt
 * the file into a test-set slot.
 */
export async function uploadJudgeLocalTestdataBytes(problemId: number, filename: string, content: Buffer) {
  if (!Number.isSafeInteger(problemId) || problemId <= 0) throw new Error('PROBLEM_ID_INVALID')
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(filename) || filename.includes('..')) throw new Error('TESTDATA_FILENAME_INVALID')
  const home = await ensureJudgeLocalUploadHome(problemId, 'data-generation')
  const relay = relayUrl(home.judgeId)
  const expectedSha256 = crypto.createHash('sha256').update(content).digest('hex')
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(problemId)) + '?filename=' + encodeURIComponent(filename), {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(content.length),
      'x-judge-data-relay-token': relay.token,
      'x-problem-id': String(problemId),
      'x-filename': filename,
    },
    body: content,
  } as any)
  const body = await response.text()
  if (!response.ok) throw new Error(body || 'JUDGE_DATA_UPLOAD_FAILED')
  let result: any
  try { result = JSON.parse(body) } catch { throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE') }
  if (result?.sha256 !== expectedSha256 || result?.size !== content.length) throw new Error('JUDGE_DATA_UPLOAD_DIGEST_MISMATCH')
  await requestHomeInventory(home.judgeId, problemId).catch(() => undefined)
  return { filename, size: content.length, sha256: expectedSha256 }
}

/** 仅受权上传入口调用；在接收数据前持久化唯一归属，重传永不改派。 */
export async function ensureJudgeLocalUploadHome(problemId: number, actorUserId: string) {
  if (!Number.isSafeInteger(problemId) || problemId <= 0) throw new Error('PROBLEM_ID_INVALID')
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-local-upload-home:${problemId}`}, 0))`
    let home = await tx.problemJudgeHome.findUnique({ where: { problemId }, select: { judgeId: true, dataStatus: true } })
    if (home) return home

    // 外部题号（例如 1A、1288C）只用于展示和检索，不能作为固定评测机目录键。
    const problem = await tx.problem.findUnique({ where: { id: problemId }, select: { id: true } })
    if (!problem) throw new Error('PROBLEM_NOT_FOUND')

    // 管理员可能在首次上传前保存评测配置。只有明确没有数据且未在使用的空 ACM 槽可初始化归属。
    const [fileCount, objectCount, testcaseCount, slots, replicaCount, writerCount] = await Promise.all([
      tx.testdataFile.count({ where: { problemId } }),
      tx.testdataObject.count({ where: { problemId } }),
      tx.problemTestcase.count({ where: { problemId } }),
      tx.problemTestSetSlot.findMany({
        where: { problemId },
        select: {
          mode: true, datasetObjectCount: true, datasetTotalBytes: true,
          activeReaderCount: true, writerGateClosed: true,
          _count: { select: { Cases: true, Subtasks: true, Groups: true, GroupCases: true } },
        },
      }),
      tx.problemTestSetReplica.count({ where: { problemId } }),
      tx.problemTestSetWriter.count({ where: { problemId, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } } }),
    ])
    const occupiedSlot = slots.some(slot => slot.mode !== 'acm' || slot.datasetObjectCount !== 0
      || slot.datasetTotalBytes !== 0n || slot.activeReaderCount !== 0 || slot.writerGateClosed
      || Object.values(slot._count).some(count => count !== 0))
    if (fileCount || objectCount || testcaseCount || occupiedSlot || replicaCount || writerCount)
      throw new Error('JUDGE_HOME_INVENTORY_IMPORT_REQUIRED')

    const single = singleHomeId()
    const judgeId = single ?? (problem.id % 2 === 0 ? 'aliyun-judge-1' : 'tencent-judge-2')
    // 先核验本题固定节点；离线时拒绝，不把数据发送给另一个节点。
    const node = await tx.judgeNode.findUnique({ where: { judgeId }, select: { enabled: true, connected: true, draining: true, acceptNewProblems: true, lastSeenAt: true } })
    if (!node?.acceptNewProblems) throw new Error('JUDGE_NEW_HOME_PAUSED')
    if (!node?.enabled || !node.connected || node.draining || !node.lastSeenAt || Date.now() - node.lastSeenAt.getTime() > 60_000)
      throw new Error('JUDGE_OFFLINE')
    relayUrl(judgeId)
    home = await tx.problemJudgeHome.upsert({
      where: { problemId }, update: {},
      create: { problemId, judgeId, assignedBy: actorUserId, reason: single ? 'authenticated_first_stream_upload_single_home' : 'authenticated_first_stream_upload_internal_id_parity', policyVersion: 'single-home-v1' },
      select: { judgeId: true, dataStatus: true },
    })
    return home
  })
}

export async function streamJudgeLocalTestdata(problemId: string, filename: string, req: Readable & { headers: IncomingHttpHeaders }, replace: boolean, actorUserId: string, source: 'official' | 'sample' = 'official', reservation?: { id: number; filename: string; persistent?: boolean; guard?: TestdataWriteGuard }) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) throw new Error('PROBLEM_ID_INVALID')
  const home = await ensureJudgeLocalUploadHome(numericProblemId, actorUserId)
  const relay = relayUrl(home.judgeId)
  const preserveNumericName = /^[1-9][0-9]*\.(?:in|out)$/i.test(filename)
  const reserved = reservation || await reserveNumericTestdataFile(problemId, filename, preserveNumericName, actorUserId)
  let relayed = false
  let remoteReceipt: { filename: string; size: number; sha256: string; fileId?: number } | undefined
  const contentLength = req.headers['content-length']
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-judge-data-relay-token': relay.token,
    'x-problem-id': String(numericProblemId),
    'x-filename': reserved.filename,
  }
  if (typeof contentLength === 'string') headers['content-length'] = contentLength
  try {
    const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(reserved.filename), {
      method: 'POST', headers, body: req as any, duplex: 'half', ...(reservation?.persistent ? {signal:AbortSignal.timeout(60_000)} : {}),
    } as any)
    const body = await response.text()
    if (!response.ok) throw new Error(body || 'JUDGE_DATA_UPLOAD_FAILED')
    let result: any
    try { result = JSON.parse(body) } catch { throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE') }
    if (!result || typeof result.sha256 !== 'string' || !Number.isSafeInteger(result.size)) throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE')
    relayed = true
    remoteReceipt = { filename: reserved.filename, size: result.size, sha256: result.sha256, fileId: reserved.id }
    const files = await recordJudgeLocalTestdata(problemId, [{ filename: reserved.filename, size: result.size, sha256: result.sha256 }], replace, source, reserved.id, { keepReservedOnDuplicate: true, guard: reservation?.guard, actorUserId })
    if (files.every(file => file.status === 'duplicate')) {
      const cleanup = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(reserved.filename), {
        method: 'DELETE', headers: { 'x-judge-data-relay-token': relay.token },
      }).catch(() => null)
      if (!cleanup || (!cleanup.ok && cleanup.status !== 404)) {
        throw new JudgeLocalRelayUncertainError('JUDGE_DATA_DUPLICATE_CLEANUP_UNCERTAIN', remoteReceipt ? [remoteReceipt] : [])
      }
      // The reservation is now safe to release: the Judge acknowledged that
      // the newly uploaded duplicate no longer exists.
      await releaseReservedNumericTestdataFile(problemId, reserved.id)
    }
    await requestHomeInventory(home.judgeId, numericProblemId)
    return { files }
  } catch (error) {
    if (!relayed) {
      if (!reservation?.persistent) await releaseReservedNumericTestdataFile(problemId, reserved.id).catch(() => undefined)
      throw error
    }
    // The remote write is now an externally observable fact. Keep the
    // reservation and receipt for reconciliation instead of issuing a best
    // effort delete that could race with inventory or hide an orphan.
    const uncertain = error instanceof JudgeLocalRelayUncertainError
      ? error
      : new JudgeLocalRelayUncertainError(error instanceof Error ? error.message : 'JUDGE_DATA_UPLOAD_UNCERTAIN', remoteReceipt ? [remoteReceipt] : [])
    await requestHomeInventory(home.judgeId, numericProblemId).catch(() => undefined)
    throw uncertain
  }
}


/**
 * Finalize a fixed-Judge delete after the remote endpoint has acknowledged it.
 * The intent transaction deliberately leaves the TestdataFile and all
 * ProblemTestcase references in place.  This transaction is the only place
 * allowed to remove them, so a relay failure leaves a retryable, auditable
 * state instead of a half-deleted database record.
 */
export async function finalizeJudgeLocalTestdataDelete(problemId: string, fileId: string, filename: string) {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId) || !filename) throw new Error('TESTDATA_NOT_FOUND')
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`testdata-delete:${numericProblemId}`}, 0))`
    const operation = await tx.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'DELETE', requestHash } } })
    if (!operation) throw new Error('TESTDATA_DELETE_INTENT_NOT_FOUND')
    if (operation.state === 'SUCCEEDED') return { filename, idempotent: true }
    const file = await tx.testdataFile.findUnique({ where: { id: numericFileId } })
    if (!file) {
      await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null } })
      return { filename, idempotent: true }
    }
    if (file.problemId !== numericProblemId || file.filename !== filename) throw new Error('TESTDATA_DELETE_INTENT_MISMATCH')
    if (!file.pendingDeleteAt) throw new Error('TESTDATA_DELETE_NOT_PENDING')
    const slotReferences = await tx.problemTestSetSlotCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: filename }, { outputName: filename }] } })
    const groupedReferences = await tx.problemTestSetSlotGroupCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: filename }, { outputName: filename }] } })
    if (slotReferences || groupedReferences) throw new Error('TESTDATA_DELETE_FINALIZE_BLOCKED')
    // Keep the finalization fence symmetric with the delete-intent check.
    // A reader acquired after the remote delete began must still prevent the
    // database half from being finalized; the intent remains retryable until
    // the reader is released and the remote inventory is reconciled.
    const activeReaders = await tx.problemTestSetReader.count({ where: { problemId: numericProblemId, status: 'ACTIVE' } })
    if (activeReaders) throw new Error('TESTDATA_DELETE_READER_ACTIVE')
    await tx.problemTestcase.deleteMany({ where: { problemId: numericProblemId, OR: [{ inputFileId: numericFileId }, { outputFileId: numericFileId }] } })
    await tx.testdataFile.delete({ where: { id: numericFileId } })
    await tx.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED', errorCode: null } })
    return { filename, idempotent: false }
  })
}

/**
 * Complete a fixed-Judge delete after the database transaction has passed all
 * reference/protection checks and committed its durable delete intent.
 */
export async function deleteJudgeLocalTestdataAfterCommit(problemId: string, fileId: string, filename: string) {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId) || !filename) throw new Error('TESTDATA_NOT_FOUND')
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true, homeEpoch: true } })
  if (!home) throw new Error('JUDGE_HOME_UNASSIGNED')
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
  const operation = await prisma.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'DELETE', requestHash } } })
  if (!operation) throw new Error('TESTDATA_DELETE_INTENT_NOT_FOUND')
  if (operation.state === 'SUCCEEDED') return { filename, idempotent: true }
  if (operation.state === 'REMOTE_APPLIED') {
    const finalized = await finalizeJudgeLocalTestdataDelete(problemId, fileId, filename)
    await requestHomeInventory(home.judgeId, numericProblemId).catch(() => undefined)
    return finalized
  }
  const relay = relayUrl(home.judgeId)
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(filename), {
    method: 'DELETE',
    headers: { 'x-judge-data-relay-token': relay.token },
  })
  const body = await response.text()
  if (!response.ok && response.status !== 404) {
    await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: { in: ['REQUESTED', 'DB_COMMITTED', 'UNCERTAIN', 'RECONCILE_REQUIRED'] } }, data: { state: 'RECONCILE_REQUIRED', errorCode: 'JUDGE_DATA_DELETE_FAILED' } })
    throw new Error(body || 'JUDGE_DATA_DELETE_FAILED')
  }
  await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: { in: ['REQUESTED', 'DB_COMMITTED', 'UNCERTAIN', 'RECONCILE_REQUIRED'] } }, data: { state: 'REMOTE_APPLIED', errorCode: null } })
  const finalized = await finalizeJudgeLocalTestdataDelete(problemId, fileId, filename)
  await requestHomeInventory(home.judgeId, numericProblemId).catch(() => undefined)
  return finalized
}

export class JudgeLocalFileAbsent extends Error { constructor(){ super('JUDGE_DATA_FILE_NOT_FOUND') } }

/** Stream one fixed-Judge file for the controlled export/download path. */
export async function streamJudgeLocalTestdataDownload(problemId: string, filename: string, signal?: AbortSignal) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId) || !filename) throw new Error('TESTDATA_NOT_FOUND')
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true } })
  if (!home) throw new Error('JUDGE_HOME_UNASSIGNED')
  const relay = relayUrl(home.judgeId)
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(filename), {
    method: 'GET', signal,
    headers: { 'x-judge-data-relay-token': relay.token },
  })
  if (response.status === 404) throw new JudgeLocalFileAbsent()
  if (!response.ok || !response.body) throw new Error('JUDGE_DATA_DOWNLOAD_FAILED')
  const stream = Readable.fromWeb(response.body as any)
  return { stream, size: Number(response.headers.get('content-length') || 0) || null, sha256: response.headers.get('x-content-sha256') }
}

/** Remove a file that was uploaded by an uncommitted batch. */
export async function discardJudgeLocalTestdataRemote(problemId: string, filename: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId) || !filename) return
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true } })
  if (!home) return
  const relay = relayUrl(home.judgeId)
  await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(filename), {
    method: 'DELETE', headers: { 'x-judge-data-relay-token': relay.token },
  }).catch(() => undefined)
}
