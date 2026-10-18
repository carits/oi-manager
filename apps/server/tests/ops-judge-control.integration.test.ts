import crypto from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { PrismaClient } from '@prisma/client'
import { WebSocket } from 'ws'
import { describe, expect, it, vi } from 'vitest'
import { JUDGE_CAPABILITIES, JUDGE_PROTOCOL_VERSION } from '@carits/oi-manager-judge-protocol'
import { requestOpsJudgeDrain, resumeOpsJudge } from '../src/modules/judge/application/judge-ops-control.service'
import { drainJudgeWebSocket, getJudgeOpsFacts, initJudgeWebSocket } from '../src/ws/judge'

const db = new PrismaClient()
const expectedDatabase = process.env.OPS_JUDGE_INTEGRATION_DATABASE_NAME
const url = new URL(process.env.TEST_DATABASE_URL || 'postgresql://invalid')
const isolated = Boolean(expectedDatabase && /^oi_manager_ops_drain_integration_[0-9]{8}$/.test(expectedDatabase)
  && ['127.0.0.1', 'localhost'].includes(url.hostname)
  && url.pathname === `/${expectedDatabase}` && url.searchParams.get('schema') === 'public')

async function fixture() {
  const actual = await db.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`
  if (!isolated || actual[0]?.name !== expectedDatabase) throw new Error('JUDGE_OPS_TEST_DATABASE_NOT_ISOLATED')
  const now = new Date()
  const suffix = Math.random().toString(36).slice(2)
  const judgeId = `ops-target-${suffix}`
  const peerId = `ops-peer-${suffix}`
  const session = { connectionId: `session-${suffix}`, processBootId: `boot-${suffix}` }
  const peerSession = { connectionId: `peer-session-${suffix}`, processBootId: `peer-boot-${suffix}` }
  await db.judgeNode.createMany({ data: [
    { judgeId, enabled: true, connected: true, ...session, capabilities: ['ops_probe_v1', 'result_persisted_ack_v1'],
      budgetApprovedAt: now, lastSeenAt: now, capacityHealthy: true, capacityWritable: true,
      capacityReportedAt: now, capacityReportSeq: 1n, effectiveJudgeSlots: 2,
      expectedDataVolumeId: `target-volume-${suffix}`, reportedDataVolumeId: `target-volume-${suffix}`,
      expectedDataMount: '/data/judge', reportedDataMount: '/data/judge',
      reportedConnectionId: session.connectionId, reportedProcessBootId: session.processBootId,
      reportedTotalBytes: 100n * 1024n ** 3n, reportedAvailableBytes: 80n * 1024n ** 3n,
      reportedDatasetUsedBytes: 10n * 1024n ** 3n, reportedAvailableInodes: 10000n },
    { judgeId: peerId, enabled: true, connected: true, ...peerSession,
      capabilities: ['task_progress_v1'], budgetApprovedAt: now, lastSeenAt: now,
      capacityHealthy: true, capacityWritable: true, capacityReportedAt: now,
      effectiveJudgeSlots: 2, executionProfile: {}, expectedDataVolumeId: `volume-${suffix}`,
      reportedDataVolumeId: `volume-${suffix}`, expectedDataMount: '/data/judge',
      reportedDataMount: '/data/judge', reportedConnectionId: peerSession.connectionId,
      reportedProcessBootId: peerSession.processBootId, capacityReportSeq: 1n,
      reportedTotalBytes: 100n * 1024n ** 3n, reportedAvailableBytes: 80n * 1024n ** 3n,
      reportedDatasetUsedBytes: 10n * 1024n ** 3n, reportedAvailableInodes: 10000n },
  ] })
  const request = { action: 'judge.drain' as const, judgeId, allowedPeerJudgeIds: [peerId],
    minimumRemainingSlots: 1, maintenanceWindowAccepted: true }
  return { judgeId, peerId, session, request }
}

describe.skipIf(!isolated)('Judge Ops 持久接单门（隔离 PostgreSQL）', () => {
  it('并发重复排空只产生一个代次，恢复必须使用同一代次与会话', async () => {
    const { judgeId, session, request } = await fixture()
    const [first, second] = await Promise.all([
      requestOpsJudgeDrain(request, session, new Date(), db),
      requestOpsJudgeDrain(request, session, new Date(), db),
    ])
    expect(first).toBe(second)
    expect(await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).toMatchObject({
      draining: true, acceptNewProblems: false, drainGeneration: first,
    })
    expect(await db.platformAuditLog.count({ where: { action: 'JUDGE_NODE_OPS_DRAIN', targetId: judgeId } })).toBe(1)
    const resume = { action: 'judge.resume' as const, judgeId, allowedPeerJudgeIds: [],
      generation: first, expectedReleaseId: 'a'.repeat(64) }
    await expect(resumeOpsJudge({ ...resume, generation: '00000000-0000-4000-8000-000000000000' }, session,
      new Date(), db)).rejects.toThrow('JUDGE_RESUME_STALE_OR_UNAVAILABLE')
    await expect(resumeOpsJudge(resume, { ...session, connectionId: 'old-session' }, new Date(), db))
      .rejects.toThrow('JUDGE_RESUME_STALE_OR_UNAVAILABLE')
    await resumeOpsJudge(resume, session, new Date(), db)
    expect(await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).toMatchObject({
      draining: false, drainGeneration: null, drainRequestedAt: null,
    })
    expect(await db.platformAuditLog.count({ where: { action: 'JUDGE_NODE_OPS_RESUME', targetId: judgeId } })).toBe(1)
  })

  it('没有其他可用节点时拒绝排空，持久状态不变化', async () => {
    const { judgeId, peerId, session, request } = await fixture()
    await db.judgeNode.update({ where: { judgeId: peerId }, data: { connected: false } })
    await expect(requestOpsJudgeDrain(request, session, new Date(), db)).rejects.toThrow('JUDGE_DRAIN_NO_PEER')
    expect(await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).toMatchObject({
      draining: false, drainGeneration: null,
    })
    expect(await db.platformAuditLog.count({ where: { action: 'JUDGE_NODE_OPS_DRAIN', targetId: judgeId } })).toBe(0)
  })

  it('认证会话的实时探针确认排空，错误 nonce 和旧代次不能伪造恢复', async () => {
    const { judgeId, peerId, request } = await fixture()
    const token = crypto.randomBytes(32).toString('hex')
    const bootId = crypto.randomUUID()
    const releaseId = 'b'.repeat(64)
    await db.judgeNode.update({ where: { judgeId }, data: { connected: false, connectionId: null } })
    vi.stubEnv('JUDGE_HOME_MODE', 'strict')
    vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
    vi.stubEnv('JUDGE_NODE_TOKENS_JSON', JSON.stringify({ [judgeId]: token }))
    vi.stubEnv('SKIP_JUDGE_RECOVERY', 'true')
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => ({
      unref() { return this },
    }) as unknown as NodeJS.Timeout)
    const server = createServer()
    let socket: WebSocket | undefined
    try {
      initJudgeWebSocket(server)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('TEST_SOCKET_ADDRESS_INVALID')
      socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws/judge`)
      const registered = new Promise<string>((resolve, reject) => {
        socket!.on('error', reject)
        socket!.on('message', data => {
          const message = JSON.parse(data.toString()) as { type: string; payload?: Record<string, unknown> }
          if (message.type === 'auth_success') socket!.send(JSON.stringify({ type: 'register', payload: {
            judgeId, judgeVersion: '1.0.0', protocolVersion: JUDGE_PROTOCOL_VERSION,
            processBootId: bootId, releaseId, languages: ['cpp17'], capabilities: [
              ...JUDGE_CAPABILITIES, 'dataset_replication_v1', 'single_home_capacity_v1',
              'task_progress_v1', 'result_persisted_ack_v1', 'ops_probe_v1',
            ],
          } }))
          if (message.type === 'registered') resolve(String(message.payload?.connectionId))
          if (message.type === 'error') reject(new Error(String(message.payload?.message)))
          if (message.type === 'ops_status_request') {
            const payload = message.payload!
            socket!.send(JSON.stringify({ type: 'ops_status_response', payload: {
              ...payload, nonce: crypto.randomUUID(), observedAt: new Date().toISOString(),
              executing: 0, awaitingAck: 0, unknownSinceBoot: false, serverAckSupported: true,
            } }))
            socket!.send(JSON.stringify({ type: 'ops_status_response', payload: {
              ...payload, observedAt: new Date().toISOString(), executing: 0, awaitingAck: 0,
              unknownSinceBoot: false, serverAckSupported: true,
            } }))
          }
        })
      })
      await once(socket, 'open')
      socket.send(JSON.stringify({ type: 'auth', payload: { judgeId, token } }))
      const connectionId = await registered
      await db.judgeNode.update({ where: { judgeId }, data: {
        reportedConnectionId: connectionId, reportedProcessBootId: bootId,
        reportedDataVolumeId: (await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).expectedDataVolumeId,
        reportedDataMount: '/data/judge', capacityReportSeq: 1n, capacityReportedAt: new Date(),
        reportedTotalBytes: 100n * 1024n ** 3n, reportedAvailableBytes: 80n * 1024n ** 3n,
        reportedDatasetUsedBytes: 10n * 1024n ** 3n, reportedAvailableInodes: 10000n,
        capacityWritable: true, capacityHealthy: true, executionProfile: {},
      } })
      const status = await getJudgeOpsFacts({ action: 'judge.status', judgeId, allowedPeerJudgeIds: [peerId] })
      expect(status).toMatchObject({ supported: true, connected: true, drained: false, releaseId })
      const drained = await getJudgeOpsFacts(request)
      expect(drained).toMatchObject({ supported: true, drained: true, stoppedReceivingConfirmed: true,
        serverNonterminal: 0, connectionId, processBootId: bootId, releaseId })
      const pendingRunId = crypto.randomUUID()
      await db.candidateEvaluationRun.create({ data: { id: pendingRunId, candidateId: pendingRunId,
        problemId: pendingRunId, stage: 'evaluate', status: 'running', judgeId } })
      const waitingWriteback = await getJudgeOpsFacts({ action: 'judge.status', judgeId,
        allowedPeerJudgeIds: [peerId] })
      expect(waitingWriteback).toMatchObject({ drained: false, serverNonterminal: 1,
        serverNonterminalByType: { candidate_evaluation: 1 } })
      await expect(getJudgeOpsFacts({ action: 'judge.resume', judgeId, allowedPeerJudgeIds: [],
        generation: drained.generation!, expectedReleaseId: releaseId }))
        .rejects.toThrow('JUDGE_RESUME_PROOF_INCOMPLETE')
      await db.candidateEvaluationRun.update({ where: { id: pendingRunId }, data: { status: 'completed' } })
      await expect(getJudgeOpsFacts({ action: 'judge.resume', judgeId, allowedPeerJudgeIds: [],
        generation: crypto.randomUUID(), expectedReleaseId: releaseId }))
        .rejects.toThrow('JUDGE_RESUME_PROOF_INCOMPLETE')
      const resumed = await getJudgeOpsFacts({ action: 'judge.resume', judgeId, allowedPeerJudgeIds: [],
        generation: drained.generation!, expectedReleaseId: releaseId })
      expect(resumed).toMatchObject({ supported: true, drained: false, generation: null })
    } finally {
      socket?.terminate()
      await drainJudgeWebSocket(0)
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
    }
  })
})
