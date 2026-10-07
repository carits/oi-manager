import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import { captureRuntimeIdentity, publishRuntimeIdentity } from '@oi-manager/shared/runtime-identity'
import { getJudgeStatus } from '../../ws/judge'
import { judgeControlEnabled, readJudgeControl, setJudgePaused } from './judge-control'
import { prisma } from '../../prisma'

export async function judgeDrainStatus(judgeId: string) {
  const control = await readJudgeControl(judgeId)
  const connections = getJudgeStatus().judges.filter(j => j.judgeId === judgeId)
  const counts = await Promise.all([
    prisma.judgeAttempt.count({ where: { judgeId, state: { in: ['CLAIMED', 'COMPILING', 'RUNNING', 'FINALIZING'] } } }),
    prisma.problemHackAttempt.count({ where: { judgeId, status: { in: ['judging', 'finalizing'] } } }),
    prisma.problemDataGenerationJob.count({ where: { judgeId, status: { in: ['running', 'finalizing'] } } }),
    prisma.candidateEvaluationRun.count({ where: { judgeId, status: { in: ['running', 'finalizing'] } } }),
    prisma.problemJudgeProgramVerificationJob.count({ where: { judgeId, status: { in: ['running', 'finalizing'] } } }),
    prisma.qualityEvaluationJob.count({ where: { verificationJudgeId: judgeId, verificationStatus: 'running' } }),
  ])
  const pending = counts.reduce((a, b) => a + b, 0)
  const confirmed = connections.length === 1 && connections.every(j => typeof j.lastHeartbeatAt === 'string' && Date.now() - Date.parse(j.lastHeartbeatAt) < 60_000 && j.protocolVersion === 1 && j.claiming === 0 && j.processingCount === 0 && j.nodeState?.total === 0 && j.nodeState.generation === control.generation)
  return { schemaVersion: 1, judgeId, control, serverPending: pending, connections, status: !control.paused ? 'running' : confirmed && pending === 0 ? 'drained' : 'draining' }
}

/** 独立 Unix socket，仅允许固定读取/控制路由，不挂载到公网 Express。 */
export function startOpsRuntime() {
  const identity = captureRuntimeIdentity('server')
  const stopIdentity = publishRuntimeIdentity(identity)
  const servers: http.Server[] = []
  for (const [env, writable] of [['OPS_READ_SOCKET', false], ['OPS_CONTROL_SOCKET', true]] as const) {
    const socket = process.env[env]
    if (!socket) continue
    if (!path.isAbsolute(socket)) { console.warn('[Ops] 私有接口路径无效，业务服务继续运行'); continue }
    const server = http.createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json')
      const reply = (status: number, data: unknown) => { res.writeHead(status); res.end(JSON.stringify(data)) }
      try {
        if (req.method === 'GET' && req.url === '/v1/status') {
          reply(200, { schemaVersion: 1, generatedAt: new Date().toISOString(), identity, judges: getJudgeStatus(), capabilities: { judgeControl: judgeControlEnabled() } }); return
        }
        const match = req.url?.match(/^\/v1\/judges\/([a-zA-Z0-9_-]{1,100})\/(status|drain|resume)$/)
        if (!match || !judgeControlEnabled()) { reply(404, { error: 'unsupported' }); return }
        if (req.method === 'GET' && match[2] === 'status') { reply(200, await judgeDrainStatus(match[1])); return }
        if (!writable || req.method !== 'POST' || match[2] === 'status') { reply(403, { error: 'denied' }); return }
        let body = ''
        for await (const chunk of req) {
          body += chunk.toString('utf8')
          if (Buffer.byteLength(body) > 4096) { reply(413, { error: 'request_too_large' }); return }
        }
        const request = JSON.parse(body)
        if (Object.keys(request).some(k => k !== 'operationId') || typeof request.operationId !== 'string') { reply(400, { error: 'invalid_request' }); return }
        const registered = getJudgeStatus().judges.filter(j => j.judgeId === match[1])
        if (registered.length !== 1 || registered[0].protocolVersion !== 1) { reply(409, { error: 'node_unverified' }); return }
        await setJudgePaused(match[1], match[2] === 'drain', request.operationId)
        reply(202, await judgeDrainStatus(match[1]))
      } catch { reply(503, { error: 'source_unavailable' }) }
    })
    server.requestTimeout = 5000
    server.headersTimeout = 5000
    servers.push(server)
    void fs.mkdir(path.dirname(socket), { recursive: true, mode: 0o750 }).then(() => {
      server.listen(socket, () => { void fs.chmod(socket, writable ? 0o600 : 0o660).catch(() => { server.close() }) })
    }).catch(() => { console.warn('[Ops] 私有接口目录不可用，业务服务继续运行') })
    server.on('error', () => { console.warn('[Ops] 私有接口不可用，业务服务继续运行') })
  }
  return () => { stopIdentity(); for (const server of servers) server.close() }
}
