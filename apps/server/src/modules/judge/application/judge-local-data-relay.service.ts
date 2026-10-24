import type { Request } from 'express'
import { prisma } from '../../../prisma'
import { recordJudgeLocalTestdata } from '../../testdata/application/testdata.service'

function relayUrl(judgeId: string) {
  const key = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_URL_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_URL_TENCENT' : ''
  const tokenKey = judgeId === 'aliyun-judge-1' ? 'JUDGE_DATA_RELAY_TOKEN_ALIYUN' : judgeId === 'tencent-judge-2' ? 'JUDGE_DATA_RELAY_TOKEN_TENCENT' : ''
  const url = key ? process.env[key] : undefined
  const token = tokenKey ? process.env[tokenKey] : undefined
  if (!url || !token) throw new Error('JUDGE_DATA_RELAY_NOT_CONFIGURED')
  return { url: url.replace(/\/$/, ''), token }
}

export async function streamJudgeLocalTestdata(problemId: string, filename: string, req: Request, replace: boolean) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) throw new Error('PROBLEM_ID_INVALID')
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true, dataStatus: true } })
  if (!home) throw new Error('JUDGE_HOME_UNASSIGNED')
  const relay = relayUrl(home.judgeId)
  const contentLength = req.headers['content-length']
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-judge-data-relay-token': relay.token,
    'x-problem-id': String(numericProblemId),
    'x-filename': filename,
  }
  if (typeof contentLength === 'string') headers['content-length'] = contentLength
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(filename), {
    method: 'POST', headers, body: req as any, duplex: 'half',
  } as any)
  const body = await response.text()
  if (!response.ok) throw new Error(body || 'JUDGE_DATA_UPLOAD_FAILED')
  let result: any
  try { result = JSON.parse(body) } catch { throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE') }
  if (!result || typeof result.sha256 !== 'string' || !Number.isSafeInteger(result.size)) throw new Error('JUDGE_DATA_UPLOAD_INVALID_RESPONSE')
  const files = await recordJudgeLocalTestdata(problemId, [{ filename, size: result.size, sha256: result.sha256 }], replace)
  return { files }
}

    
export async function deleteJudgeLocalTestdata(problemId: string, fileId: string) {
  const numericProblemId = Number(problemId)
  const numericFileId = Number(fileId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) throw new Error('TESTDATA_NOT_FOUND')
  const file = await prisma.testdataFile.findUnique({ where: { id: numericFileId }, select: { id: true, problemId: true, filename: true } })
  if (!file || file.problemId !== numericProblemId) throw new Error('TESTDATA_NOT_FOUND')
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { judgeId: true } })
  if (!home) throw new Error('JUDGE_HOME_UNASSIGNED')
  const relay = relayUrl(home.judgeId)
  const response = await fetch(relay.url + '/v1/files/' + encodeURIComponent(String(numericProblemId)) + '?filename=' + encodeURIComponent(file.filename), {
    method: 'DELETE',
    headers: { 'x-judge-data-relay-token': relay.token },
  })
  const body = await response.text()
  if (!response.ok) throw new Error(body || 'JUDGE_DATA_DELETE_FAILED')
  return { filename: file.filename }
}
