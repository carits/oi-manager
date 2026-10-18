import { PrismaClient } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import { requestOpsJudgeDrain, resumeOpsJudge } from '../src/modules/judge/application/judge-ops-control.service'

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
})
