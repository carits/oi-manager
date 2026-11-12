import type { Request } from 'express'
import { prisma } from '../../../prisma'
import { recordJudgeLocalTestdata, releaseReservedNumericTestdataFile, reserveNumericTestdataFile } from '../../testdata/application/testdata.service'
import { requestHomeInventory } from './judge-data-replica.service'
import { createTestdataOperation } from '../../testdata/application/testdata-inventory.service'
import crypto from 'node:crypto'

function relayUrl(judgeId: string) {
  const key = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_URL_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_URL_TENCENT' : ''
  const tokenKey = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_TOKEN_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_TOKEN_TENCENT' : ''
  const url = key ? process.env[key] : undefined
  const token = tokenKey ? process.env[tokenKey] : undefined
  if (!url || !token) throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
  return { url: url.replace(/\/$/, ''), token }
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

    // 没有 Home 但已经存在业务数据时，不能用新策略猜测物理归属。
    const [fileCount, objectCount, testcaseCount, slotCount, replicaCount] = await Promise.all([
      tx.testdataFile.count({ where: { problemId } }),
      tx.testdataObject.count({ where: { problemId } }),
      tx.problemTestcase.count({ where: { problemId } }),
      tx.problemTestSetSlot.count({ where: { problemId } }),
      tx.problemTestSetReplica.count({ where: { problemId } }),
    ])
    if (fileCount || objectCount || testcaseCount || slotCount || replicaCount)
      throw new Error('JUDGE_HOME_INVENTORY_IMPORT_REQUIRED')

    const judgeId = problem.id % 2 === 0 ? 'aliyun-judge-1' : 'tencent-judge-2'
    // 先核验本题固定节点；离线时拒绝，不把数据发送给另一个节点。
    const node = await tx.judgeNode.findUnique({ where: { judgeId }, select: { enabled: true, connected: true, draining: true, acceptNewProblems: true, lastSeenAt: true } })
    if (!node?.acceptNewProblems) throw new Error('JUDGE_NEW_HOME_PAUSED')
    if (!node?.enabled || !node.connected || node.draining || !node.lastSeenAt || Date.now() - node.lastSeenAt.getTime() > 60_000)
      throw new Error('JUDGE_OFFLINE')
    relayUrl(judgeId)
    home = await tx.problemJudgeHome.upsert({
      where: { problemId }, update: {},
      create: { problemId, judgeId, assignedBy: actorUserId, reason: 'authenticated_first_stream_upload_internal_id_parity', policyVersion: 'single-home-v1' },
      select: { judgeId: true, dataStatus: true },
    })
    return home
  })
}

export async function streamJudgeLocalTestdata(problemId: string, filename: string, req: Request, replace: boolean, actorUserId: string, source: 'official' | 'sample' = 'official') {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) throw new Error('PROBLEM_ID_INVALID')
  const home = await ensureJudgeLocalUploadHome(numericProblemId, actorUserId)
  const relay = relayUrl(home.judgeId)
  const reservation = await reserveNumericTestdataFile(problemId, filename)
  let relayed = false
  const contentLength = req.headers['content-length']
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-judge-data-relay-token': relay.token,
    'x-problem-id': String(numericProblemId),
    'x-filename': reservation.filename,
  }
  if (typeof contentLength === 'string') headers['content-length'] = contentLength
  try {
    const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(reservation.filename), {
      method: 'POST', headers, body: req as any, duplex: 'half',
    } as any)
    const body = await response.text()
    if (!response.ok) throw new Error(body || 'JUDGE_DATA_UPLOAD_FAILED')
    let result: any
    try { result = JSON.parse(body) } catch { throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE') }
    if (!result || typeof result.sha256 !== 'string' || !Number.isSafeInteger(result.size)) throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE')
    relayed = true
    const files = await recordJudgeLocalTestdata(problemId, [{ filename: reservation.filename, size: result.size, sha256: result.sha256 }], replace, source, reservation.id)
    await requestHomeInventory(home.judgeId, numericProblemId)
    if (files.every(file => file.status === 'duplicate')) {
      await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(reservation.filename), {
        method: 'DELETE', headers: { 'x-judge-data-relay-token': relay.token },
      }).catch(() => undefined)
    }
    return { files }
  } catch (error) {
    await releaseReservedNumericTestdataFile(problemId, reservation.id).catch(() => undefined)
    if (relayed) {
      await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(reservation.filename), {
        method: 'DELETE', headers: { 'x-judge-data-relay-token': relay.token },
      }).catch(() => undefined)
    }
    throw error
  }
}


export async function deleteJudgeLocalTestdata(problemId: string, fileId: string) {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) throw new Error('TESTDATA_NOT_FOUND')
  const file = await prisma.testdataFile.findUnique({ where: { id: numericFileId }, select: { id: true, problemId: true, filename: true } })
  if (!file || file.problemId !== numericProblemId) throw new Error('TESTDATA_NOT_FOUND')
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true } })
  if (!home) throw new Error('JUDGE_HOME_UNASSIGNED')
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
  await createTestdataOperation({ problemId: numericProblemId, kind: 'DELETE', requestHash, source: 'judge-local-delete', homeEpoch: (await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })).homeEpoch, state: 'REQUESTED', metadata: { fileId: numericFileId, filename: file.filename } })
  const relay = relayUrl(home.judgeId)
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(file.filename), {
    method: 'DELETE',
    headers: { 'x-judge-data-relay-token': relay.token },
  })
  const body = await response.text()
  if (!response.ok) throw new Error(body || 'JUDGE_DATA_DELETE_FAILED')
  await prisma.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash }, data: { state: 'REMOTE_APPLIED' } })
  await requestHomeInventory(home.judgeId, numericProblemId)
  return { filename: file.filename }
}
