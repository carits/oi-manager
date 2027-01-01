import { describe, expect, it, vi } from 'vitest'
import { recoverVerificationTasks, verificationClaimLimit } from '../src/modules/problem/problem.verification-recovery'

function scenario(rows: number[], changed = 1) {
  const updateMany = vi.fn().mockResolvedValueOnce({ count: 2 }).mockResolvedValue({ count: changed })
  const findMany = vi.fn().mockResolvedValue(rows.map(id => ({
    id, problemId: 1, programId: 2, versionId: 3, createdBy: '4', mode: 'preflight', attemptCount: 10,
  })))
  const create = vi.fn()
  const tx = { problemJudgeProgramVerificationJob: { updateMany, findMany }, problemJudgeProgramAuditLog: { create } }
  return { tx: tx as unknown as Parameters<typeof recoverVerificationTasks>[0], updateMany, findMany, create }
}

describe('评测程序验证中断恢复', () => {
  it('连接断开只处理本次会话，最后一次领取失败后不再排队', async () => {
    const s = scenario([11])
    const sessionWhere = { homeIdentity: { path: ['connectionId'], equals: 'old' } }
    expect(verificationClaimLimit).toBe(10)
    expect(await recoverVerificationTasks(s.tx, { kind: 'session', judgeId: 'node', sessionWhere })).toEqual({ count: 3 })
    const running = { AND: [sessionWhere, { judgeId: 'node', status: 'running' }] }
    expect(s.updateMany.mock.calls[0][0].where).toEqual({ ...running, attemptCount: { lt: 10 } })
    expect(s.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'queued', startedAt: null, fencingToken: null })
    const exhausted = { OR: [running], attemptCount: { gte: 10 } }
    expect(s.findMany.mock.calls[0][0].where).toEqual(exhausted)
    expect(s.updateMany.mock.calls[1][0].where).toEqual({ ...exhausted, id: 11 })
    expect(s.updateMany.mock.calls[1][0].data).toMatchObject({ status: 'failed', errorCode: 'PROGRAM_INFRA_ERROR',
      finishedAt: expect.any(Date), judgeId: null, leaseExpiresAt: null, fencingToken: null })
    expect(s.updateMany.mock.calls[1][0].data).not.toHaveProperty('report')
    expect(s.create.mock.calls[0][0].data).toMatchObject({ action: 'preflight_failed', versionId: 3, actorUserId: '4',
      metadata: { jobId: 11, outcome: 'infrastructure_error', attemptCount: 10 } })
  })

  it('全局扫描限定过期租约或已无持有者的旧排队任务，竞争失败不写重复审计', async () => {
    const s = scenario([12], 0)
    const expiredBefore = new Date()
    expect(await recoverVerificationTasks(s.tx, { kind: 'sweep', expiredBefore })).toEqual({ count: 2 })
    const running = { status: 'running', leaseExpiresAt: { lt: expiredBefore } }
    expect(s.updateMany.mock.calls[0][0].where).toEqual({ ...running, attemptCount: { lt: 10 } })
    expect(s.findMany.mock.calls[0][0].where).toEqual({ attemptCount: { gte: 10 }, OR: [
      running, { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null },
    ] })
    expect(s.updateMany.mock.calls[1][0].where).toEqual({ ...s.findMany.mock.calls[0][0].where, id: 12 })
    expect(s.create).not.toHaveBeenCalled()
  })

  it('非严格模式启动时仍恢复运行中任务，不修改已完成记录', async () => {
    const s = scenario([])
    await recoverVerificationTasks(s.tx, { kind: 'sweep' })
    expect(s.updateMany.mock.calls[0][0].where).toEqual({ status: 'running', attemptCount: { lt: 10 } })
    expect(s.updateMany).toHaveBeenCalledTimes(1)
    expect(s.create).not.toHaveBeenCalled()
  })
})
