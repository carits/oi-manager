import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({
  problemJudgeHome: { findUnique: vi.fn(), upsert: vi.fn() },
  problem: { findUnique: vi.fn() }, judgeNode: { findUnique: vi.fn() },
  testdataFile: { count: vi.fn() }, testdataObject: { count: vi.fn() },
  problemTestcase: { count: vi.fn() }, problemTestSetSlot: { findMany: vi.fn() },
  problemTestSetReplica: { count: vi.fn() }, problemTestSetWriter: { count: vi.fn() },
  $executeRaw: vi.fn(), $transaction: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/modules/testdata/application/testdata.service', () => ({ recordJudgeLocalTestdata: vi.fn() }))
vi.mock('../src/modules/judge/application/judge-data-replica.service', () => ({ requestHomeInventory: vi.fn() }))
import { ensureJudgeLocalUploadHome, uploadJudgeLocalTestdataBytes } from '../src/modules/judge/application/judge-local-data-relay.service'
const emptySlot = {
  mode: 'acm', datasetObjectCount: 0, datasetTotalBytes: 0n, activeReaderCount: 0, writerGateClosed: false,
  _count: { Cases: 0, Subtasks: 0, Groups: 0, GroupCases: 0 },
}
beforeEach(() => {
  vi.resetAllMocks()
  db.$transaction.mockImplementation(fn => fn(db))
  db.problemJudgeHome.findUnique.mockResolvedValue(null)
  db.problem.findUnique.mockResolvedValue({ id: 88 })
  db.judgeNode.findUnique.mockResolvedValue({ enabled: true, connected: true, draining: false, acceptNewProblems: true, lastSeenAt: new Date() })
  db.problemTestSetSlot.findMany.mockResolvedValue([])
  for (const model of [db.testdataFile, db.testdataObject, db.problemTestcase, db.problemTestSetReplica, db.problemTestSetWriter]) model.count.mockResolvedValue(0)
  db.problemJudgeHome.upsert.mockImplementation(q => Promise.resolve({ judgeId: q.create.judgeId, dataStatus: 'PENDING' }))
  for (const k of ['ALIYUN', 'TENCENT']) {
    vi.stubEnv('JUDGE_DATA_RELAY_URL_'+k, 'http://127.0.0.1:9900')
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN_'+k, 'fixture-only-token')
  }
})
afterEach(() => vi.unstubAllEnvs())
describe('受权流式上传首次固定归属', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('拒绝无效内部题目 ID %s', async problemId => {
    await expect(ensureJudgeLocalUploadHome(problemId, 'admin')).rejects.toThrow('PROBLEM_ID_INVALID')
    expect(db.$transaction).not.toHaveBeenCalled()
  })
  it.each([[88, 'aliyun-judge-1'], [89, 'tencent-judge-2'], [8995, 'tencent-judge-2']])('按内部 ID %s 分配，不解析外部题号', async (problemId, judgeId) => {
    db.problem.findUnique.mockResolvedValue({ id: problemId })
    expect(await ensureJudgeLocalUploadHome(problemId, 'admin-1')).toMatchObject({ judgeId, dataStatus: 'PENDING' })
    expect(db.problemJudgeHome.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { problemId }, update: {}, create: expect.objectContaining({ judgeId, assignedBy: 'admin-1', policyVersion: 'single-home-v1' }),
    }))
  })
  it('已有归属不会因奇偶或重传改变', async () => {
    db.problemJudgeHome.findUnique.mockResolvedValue({ judgeId: 'tencent-judge-2', dataStatus: 'READY' })
    expect(await ensureJudgeLocalUploadHome(88, 'admin')).toMatchObject({ judgeId: 'tencent-judge-2' })
    expect(db.problem.findUnique).not.toHaveBeenCalled()
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it.each([{ connected: false }, { enabled: false }, { draining: true }, { lastSeenAt: new Date(0) }, { lastSeenAt: null }])('固定节点不可用时不落盘不改派 %j', async override => {
    db.judgeNode.findUnique.mockResolvedValue({ enabled: true, connected: true, draining: false, acceptNewProblems: true, lastSeenAt: new Date(), ...override })
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_OFFLINE')
    expect(db.judgeNode.findUnique).toHaveBeenCalledTimes(1)
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('节点暂停接收新题时不创建 Home', async () => {
    db.judgeNode.findUnique.mockResolvedValue({ enabled: true, connected: true, draining: false, acceptNewProblems: false, lastSeenAt: new Date() })
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_NEW_HOME_PAUSED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('无 relay 配置时不创建归属', async () => {
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN_ALIYUN', '')
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('没有 Home 但已有数据时要求先做归属盘点', async () => {
    db.problem.findUnique.mockResolvedValue({ id: 88 })
    db.testdataFile.count.mockResolvedValue(1)
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_HOME_INVENTORY_IMPORT_REQUIRED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('保存空 ACM 配置后仍能首次上传到固定节点', async () => {
    db.problemTestSetSlot.findMany.mockResolvedValue([emptySlot])
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).resolves.toMatchObject({ judgeId: 'aliyun-judge-1' })
    expect(db.problemJudgeHome.upsert).toHaveBeenCalledTimes(1)
  })
  it.each([
    { datasetObjectCount: null }, { datasetTotalBytes: null }, { datasetObjectCount: 1, datasetTotalBytes: 4n },
    { activeReaderCount: 1 }, { writerGateClosed: true }, { mode: 'oi' },
    { _count: { ...emptySlot._count, Cases: 1 } }, { _count: { ...emptySlot._count, GroupCases: 1 } },
  ])('空槽证据不足或现有配置在使用时要求先做归属盘点 (%#)', async slot => {
    db.problemTestSetSlot.findMany.mockResolvedValue([{ ...emptySlot, ...slot }])
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_HOME_INVENTORY_IMPORT_REQUIRED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('已有测试数据更新任务时要求先做归属盘点', async () => {
    db.problemTestSetSlot.findMany.mockResolvedValue([emptySlot])
    db.problemTestSetWriter.count.mockResolvedValue(1)
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_HOME_INVENTORY_IMPORT_REQUIRED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('并发首次请求不会覆盖先写入的固定归属', async () => {
    db.problemJudgeHome.upsert.mockResolvedValue({ judgeId: 'tencent-judge-2', dataStatus: 'PENDING' })
    expect(await ensureJudgeLocalUploadHome(88, 'admin')).toMatchObject({ judgeId: 'tencent-judge-2' })
    expect(db.problemJudgeHome.upsert.mock.calls[0][0].update).toEqual({})
  })
})

describe('单节点也通过独立中继交付测试数据', () => {
  beforeEach(() => {
    vi.stubEnv('JUDGE_SINGLE_HOME_ID', 'judge-1')
    vi.stubEnv('JUDGE_DATA_RELAY_URL', 'http://127.0.0.1:13003')
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN', 'single-fixture')
  })
  afterEach(() => vi.unstubAllGlobals())
  it.each([88, 89])('内部 ID %s 只使用指定节点', async id => {
    db.problem.findUnique.mockResolvedValue({ id })
    expect(await ensureJudgeLocalUploadHome(id, 'admin')).toMatchObject({ judgeId: 'judge-1' })
    expect(db.judgeNode.findUnique.mock.calls[0][0].where).toEqual({ judgeId: 'judge-1' })
  })
  it('节点离线或凭据缺失不回退到双节点', async () => {
    db.judgeNode.findUnique.mockResolvedValueOnce({ acceptNewProblems: true, connected: false })
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_OFFLINE')
    vi.stubEnv('JUDGE_DATA_RELAY_TOKEN', '')
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    vi.stubEnv('JUDGE_SINGLE_HOME_ID', '')
    await expect(ensureJudgeLocalUploadHome(88, 'admin')).rejects.toThrow('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    expect(db.problemJudgeHome.upsert).not.toHaveBeenCalled()
  })
  it('不把已有其他归属的题目发送给本节点', async () => {
    db.problemJudgeHome.findUnique.mockResolvedValue({ judgeId: 'tencent-judge-2' })
    const send = vi.fn()
    vi.stubGlobal('fetch', send)
    await expect(uploadJudgeLocalTestdataBytes(88, '1.in', Buffer.from('abc'))).rejects.toThrow('JUDGE_DATA_RELAY_NOT_CONFIGURED')
    expect(send).not.toHaveBeenCalled()
  })
  it('已有归属的题目仍需经中继并核对回执', async () => {
    db.problemJudgeHome.findUnique.mockResolvedValue({ judgeId: 'judge-1' })
    const send = vi.fn().mockResolvedValue(new Response(JSON.stringify({ size: 3, sha256: 'wrong' })))
    vi.stubGlobal('fetch', send)
    await expect(uploadJudgeLocalTestdataBytes(88, '1.in', Buffer.from('abc'))).rejects.toThrow('JUDGE_DATA_UPLOAD_DIGEST_MISMATCH')
    expect(send).toHaveBeenCalledWith('http://127.0.0.1:13003/v1/files/88?filename=1.in', expect.objectContaining({
      headers: expect.objectContaining({ 'x-judge-data-relay-token': 'single-fixture' }),
    }))
  })
})
