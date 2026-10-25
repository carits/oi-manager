import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({
  problemJudgeHome: { findUnique: vi.fn(), upsert: vi.fn() },
  problem: { findUnique: vi.fn() }, judgeNode: { findUnique: vi.fn() }, $transaction: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/modules/testdata/application/testdata.service', () => ({ recordJudgeLocalTestdata: vi.fn() }))
import { ensureJudgeLocalUploadHome } from '../src/modules/judge/application/judge-local-data-relay.service'
beforeEach(() => {
  vi.resetAllMocks()
  db.$transaction.mockImplementation(fn => fn(db))
  db.problemJudgeHome.findUnique.mockResolvedValue(null)
  db.problem.findUnique.mockResolvedValue({ problemId: '2000' })
  db.judgeNode.findUnique.mockResolvedValue({ enabled: true, connected: true, draining: false, lastSeenAt: new Date() })
  db.problemJudgeHome.upsert.mockImplementation(q => Promise.resolve({ judgeId: q.create.judgeId, dataStatus: 'PENDING' }))
  for (const k of ['ALIYUN', 'TENCENT']) {
    vi.stubEnv('JUDGE_DATA_RELAY_URL_'+k, 'http://127.0.0.1:9900')
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN_'+k, 'fixture-only-token')
  }
})
afterEach(() => vi.unstubAllEnvs())
describe('受权流式上传首次固定归属', () => {
  it.each([['2000', 'aliyun-judge-1'], ['2001', 'tencent-judge-2'], ['999999999999999999999', 'tencent-judge-2']])('按实际题号 %s 而非内部编号分配', async (problemId, judgeId) => {
    db.problem.findUnique.mockResolvedValue({ problemId })
    expect(await ensureJudgeLocalUploadHome(88, 'admin-1')).toMatchObject({ judgeId, dataStatus: 'PENDING' })
    expect(db.problemJudgeHome.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { problemId: 88 }, update: {}, create: expect.objectContaining({ judgeId, assignedBy: 'admin-1', policyVersion: 'single-home-v1' }),
    }))
  })
  it('已有归属不会因奇偶或重传改变', async () => {
    db.problemJudgeHome.findUnique.mockResolvedValue({ judgeId: 'tencent-judge-2', dataStatus: 'READY' })
    expect(await ensureJudgeLocalUploadHome(88, 'admin')).toMatchObject({ judgeId: 'tencent-judge-2' })
    expect(db.problem.findUnique).not.toHaveBeenCalled()
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it.each([{ connected: false }, { enabled: false }, { draining: true }, { lastSeenAt: new Date(0) }, { lastSeenAt: null }])('固定节点不可用时不落盘不改派 %j', async override => {
    db.judgeNode.findUnique.mockResolvedValue({ enabled: true, connected: true, draining: false, lastSeenAt: new Date(), ...override })
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_OFFLINE')
    expect(db.judgeNode.findUnique).toHaveBeenCalledTimes(1)
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('无 relay 配置时不创建归属', async () => {
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN_ALIYUN', '')
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('非数字题号没有归属时明确拒绝', async () => {
    db.problem.findUnique.mockResolvedValue({ problemId: 'ride' })
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_HOME_NUMERIC_ASSIGNMENT_REQUIRED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('并发首次请求不会覆盖先写入的固定归属', async () => {
    db.problemJudgeHome.upsert.mockResolvedValue({ judgeId: 'tencent-judge-2', dataStatus: 'PENDING' })
    expect(await ensureJudgeLocalUploadHome(88, 'admin')).toMatchObject({ judgeId: 'tencent-judge-2' })
    expect(db.problemJudgeHome.upsert.mock.calls[0][0].update).toEqual({})
  })
})
