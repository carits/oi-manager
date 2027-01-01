import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_EXECUTION } from '@carits/oi-manager-judge-protocol'
import { verificationClaimLimit } from '../src/modules/problem/problem.verification-recovery'
import { claimJudgeProgramVerificationJob } from '../src/modules/problem/problem.judge-program.service'

const { tx, allowed } = vi.hoisted(() => ({
  allowed: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    judgeNode: { findUnique: vi.fn() },
    problemJudgeHome: { findUnique: vi.fn() },
    problemTestSetSlot: { findUnique: vi.fn() },
    problemJudgeProgramVerificationJob: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  },
}))
vi.mock('../src/prisma', () => ({ prisma: { $transaction: (callback: (client: typeof tx) => Promise<unknown>) => callback(tx) } }))
vi.mock('../src/modules/problem/problem-contributor-background', () => ({ canExecuteContributorJob: allowed }))

const session = { judgeId: 'a', connectionId: 'c', processBootId: 'p', hostId: 'h',
  languages: ['cpp17'], capabilities: [FIXTURE_EXECUTION] }
const job = {
  id: 11, mode: 'compile', problemId: 23, programId: 31, versionId: 13, fixtureSetId: 91, createdBy: '12',
  Program: { kind: 'validator' }, Version: { lifecycleStatus: 'draft', language: 'cpp17', source: 'int main() {}' },
  report: { verificationEvidence: {
    dependencySnapshot: { validator: null, standard: null },
    fixtureSnapshot: { fixtureSetId: 91, fixtures: [], fixtureHash: createHash('sha256').update('[]').digest('hex') },
  } },
}
beforeEach(() => {
  vi.stubEnv('JUDGE_HOME_MODE', 'observe')
  vi.stubEnv('JUDGE_FIXED_HOME_MODE', 'strict')
  vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
  vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
  vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_MIN_CREATED_AT', '')
  vi.stubEnv('TESTDATA_INVENTORY_READY_GATE', 'enforce')
  vi.resetAllMocks()
  allowed.mockResolvedValue(true)
  tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: job.id, queueId: job.id, queueTime: new Date() }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 0n }])
  tx.judgeNode.findUnique.mockResolvedValue({ ...session, connected: true, enabled: true, lastSeenAt: new Date() })
  tx.problemJudgeProgramVerificationJob.findUnique.mockResolvedValue(job)
  tx.problemJudgeProgramVerificationJob.updateMany.mockResolvedValue({ count: 1 })
})
afterEach(() => vi.unstubAllEnvs())

describe('程序验证领取路径（全内存事务）', () => {
  it('独立 Validator 预检按沙箱资源接单，不读取正式题目配置或依赖测试数据归属', async () => {
    tx.problemJudgeProgramVerificationJob.findUnique.mockResolvedValueOnce({
      ...job, mode: 'preflight', Version: { ...job.Version, lifecycleStatus: 'compiled' },
    })
    const task = await claimJudgeProgramVerificationJob('a', session)
    expect(task).toMatchObject({
      mode: 'preflight', kind: 'validator',
      problemConfig: { time: '2000ms', memory: '256MB' },
    })
    expect(task?.home).toBeUndefined()
    expect(tx.problemTestSetSlot.findUnique).not.toHaveBeenCalled()
    expect(tx.problemJudgeHome.findUnique).not.toHaveBeenCalled()
    expect(tx.problemJudgeProgramVerificationJob.updateMany).toHaveBeenCalledOnce()
  })
  it('没有 Home 的编译可以领取，不读题目数据；绑定会话并仅原子增加一次尝试', async () => {
    const task = await claimJudgeProgramVerificationJob('a', session)
    expect(task?.source).toEqual(job.Version.source)
    expect(task?.home).toBeUndefined()
    expect(tx.problemTestSetSlot.findUnique).not.toHaveBeenCalled()
    expect(tx.problemJudgeHome.findUnique).not.toHaveBeenCalled()
    expect(tx.problemJudgeProgramVerificationJob.updateMany).toHaveBeenCalledOnce()
    const update = tx.problemJudgeProgramVerificationJob.updateMany.mock.calls[0][0]
    expect(update.data).toMatchObject({ homeIdentity: { scope: 'program-fixtures', connectionId: 'c', processBootId: 'p' },
      attemptCount: { increment: 1 } })
    expect(update.data.fencingToken).toBe(task?.fencingToken)
    expect(tx.$queryRaw.mock.calls[1][0].text).not.toContain('ProblemJudgeHome')
    expect(tx.$queryRaw.mock.calls[1][0].values).toContain(verificationClaimLimit)
  })
  it('要求固定归属时，数据库返回空页后不读源码和证据', async () => {
    vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'true')
    tx.$queryRaw.mockReset().mockResolvedValue([])
    expect(await claimJudgeProgramVerificationJob('a', session)).toBeNull()
    const query = tx.$queryRaw.mock.calls[1][0].text
    expect(query).toContain('ProblemJudgeHome')
    expect(query).toContain('verifiedConnectionId')
    expect(query).toContain('SKIP LOCKED LIMIT 32')
    expect(tx.problemJudgeProgramVerificationJob.findUnique).not.toHaveBeenCalled()
    expect(tx.problemJudgeProgramVerificationJob.updateMany).not.toHaveBeenCalled()
  })
  it('拒绝串节点、撤权以及快照损坏，均不能改为运行或消耗次数', async () => {
    expect(await claimJudgeProgramVerificationJob('other', session)).toBeNull()
    expect(tx.$queryRaw).not.toHaveBeenCalled()
    allowed.mockResolvedValue(false)
    expect(await claimJudgeProgramVerificationJob('a', session)).toBeNull()
    expect(tx.problemJudgeProgramVerificationJob.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'cancelled' }),
    }))
    tx.$queryRaw.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: job.id }])
    allowed.mockResolvedValue(true)
    tx.problemJudgeProgramVerificationJob.findUnique.mockResolvedValue({ ...job, report: {} })
    expect(await claimJudgeProgramVerificationJob('a', session)).toBeNull()
    expect(tx.problemJudgeProgramVerificationJob.update).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'failed' }),
    }))
    expect(tx.problemJudgeProgramVerificationJob.updateMany).not.toHaveBeenCalled()
  })
})
