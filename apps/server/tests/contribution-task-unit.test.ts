import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  query: vi.fn(), generation: vi.fn(), hacks: vi.fn(), candidates: vi.fn(), events: vi.fn(),
  flat: vi.fn(), grouped: vi.fn(), generationDetail: vi.fn(), hackDetail: vi.fn(),
  programs: vi.fn(), programDetail: vi.fn(), access: vi.fn(), dataWorks: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: {
  $queryRaw: mocks.query,
  problemDataGenerationJob: { findMany: mocks.generation, findFirst: mocks.generationDetail },
  problemHackAttempt: { findMany: mocks.hacks, findFirst: mocks.hackDetail },
  testcaseCandidate: { findMany: mocks.candidates }, contributionEvent: { findMany: mocks.events },
  dataContributionWork: { findMany: mocks.dataWorks },
  problemTestSetSlotCase: { findMany: mocks.flat }, problemTestSetSlotGroupCase: { findMany: mocks.grouped },
  problemJudgeProgramVersion: { findMany: mocks.programs, findFirst: mocks.programDetail },
} }))
vi.mock('../src/modules/problem/problem-contributor-background', () => ({ canExecuteContributorJob: mocks.access }))
import { getMyContributionTask, listMyContributionTasks } from '../src/modules/contribution/application/contribution-task.service'

const date = new Date('2026-10-07T00:00:00Z')
function job(problem = { id: 20, title: '公开题', platform: 'carits', problemId: '1000', status: 'published', visibility: 'public', libraryScope: 'platform' }) {
  return { id: 10, createdAt: date, finishedAt: null, status: 'queued', Problem: problem, ContributionOrganization: null,
    Cases: [{ name: '边界数据', status: 'pending', failureStage: null, candidateId: String(1) }] }
}
function candidate() { return { id: String(1), problemId: 20, status: 'ADMITTED', promotedAt: null, inputObjectId: 'input', outputObjectId: 'output' } }
async function list() { return listMyContributionTasks(String(1), { page: 1, pageSize: 10 }) }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.query.mockImplementation((sql: TemplateStringsArray) => Promise.resolve(sql.join('').includes('COUNT(*)') ? [{ total: 1n }] : [{ id: 10, kind: 'generation', createdAt: date }]))
  mocks.generation.mockResolvedValue([job()]); mocks.hacks.mockResolvedValue([])
  mocks.candidates.mockResolvedValue([]); mocks.events.mockResolvedValue([]); mocks.dataWorks.mockResolvedValue([])
  mocks.flat.mockResolvedValue([]); mocks.grouped.mockResolvedValue([])
  mocks.generationDetail.mockResolvedValue(null); mocks.hackDetail.mockResolvedValue(null)
  mocks.programs.mockResolvedValue([]); mocks.programDetail.mockResolvedValue(null)
  mocks.access.mockResolvedValue(true)
})
describe('个人贡献源任务与处理事实', () => {
  it('未产生贡献事件时仍显示本人源任务，不伪造认可或奖励', async () => {
    const result = await list()
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ technicalStatus: 'queued', recognition: [], rewards: [] })
    expect(mocks.generation).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [10] }, createdBy: String(1), contribution: true } }))
    expect(mocks.hacks).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [] }, userId: 1 } }))
  })
  it.each(['draft', 'archived'])('隐藏 %s 题目的标题、内部编号与链接', async status => {
    const hidden = job(); hidden.Problem.status = status
    mocks.generation.mockResolvedValue([hidden])
    mocks.access.mockResolvedValue(false)
    expect((await list()).items[0].problem).toBeNull()
  })
  it('组织题和私有题不通过个人任务泄露元数据', async () => {
    const hidden = job(); hidden.Problem.libraryScope = 'school'; hidden.Problem.visibility = 'private'
    mocks.generation.mockResolvedValue([hidden])
    mocks.access.mockResolvedValue(false)
    expect((await list()).items[0].problem).toBeNull()
  })
  it('分页之前即按本人和可选题目过滤三类源任务', async () => {
    await listMyContributionTasks(String(1), { page: 2, pageSize: 10, problemId: 20 })
    const [sql, ...parameters] = mocks.query.mock.calls[0]
    expect(sql.join('')).toContain('"createdBy" = ')
    expect(sql.join('')).toContain('"userId" = ')
    expect(sql.join('')).toContain('LIMIT ')
    expect(parameters).toEqual([String(1), 20, 20, 1, 20, 20, String(1), 20, 20, 10, 10])
    expect(mocks.query.mock.calls[1].slice(1)).toEqual([String(1), 20, 20, 1, 20, 20, String(1), 20, 20])
    expect(sql.join('')).toContain('ProblemJudgeProgramVersion')
  })
  it('正式数据使用事实必须同题且同时匹配输入和答案', async () => {
    mocks.candidates.mockResolvedValue([candidate()])
    mocks.flat.mockResolvedValue([{ problemId: 21, slot: 'STABLE', inputObjectId: 'input', outputObjectId: 'output' },
      { problemId: 20, slot: 'STABLE', inputObjectId: 'input', outputObjectId: 'different-output' }])
    expect((await list()).items[0].data[0].usage).toBe('not_adopted')
    mocks.grouped.mockResolvedValue([{ problemId: 20, slot: 'STABLE', inputObjectId: 'input', outputObjectId: 'output' }])
    expect((await list()).items[0].data[0].usage).toBe('formal')
  })
  it('待采用、历史退出与贡献认可不等价于奖励到账', async () => {
    mocks.candidates.mockResolvedValue([{ ...candidate(), promotedAt: date }])
    mocks.events.mockResolvedValue([{ sourceType: 'testcase_candidate', sourceId: String(1), status: 'accepted', score: 5, revokedAt: null, RewardDelivery: null }])
    expect((await list()).items[0]).toMatchObject({ data: [{ usage: 'retired' }], recognition: [{ score: 5 }], rewards: [{ status: 'not_created', amount: null }] })
    mocks.flat.mockResolvedValue([{ problemId: 20, slot: 'EVOLVING', inputObjectId: 'input', outputObjectId: 'output' }])
    expect((await list()).items[0].data[0].usage).toBe('evolving')
  })
  it.each(['generation', 'hack', 'program'] as const)('不能读取其他人的 %s 原任务详情', async kind => {
    expect(await getMyContributionTask(String(1), kind, '11')).toBeNull()
    expect(mocks.generation).not.toHaveBeenCalled()
    const read = kind === 'generation' ? mocks.generationDetail : kind === 'program' ? mocks.programDetail : mocks.hackDetail
    expect(read.mock.calls[0][0].where).toMatchObject(kind === 'generation' ? { id: 11, createdBy: String(1), contribution: true } : kind === 'program' ? { id: 11, createdBy: String(1) } : { id: 11, userId: 1 })
  })

  it('关联 V2 data_contribution_work 正式采用事件，并支持按 UUID requestId 查询恢复任务', async () => {
    mocks.candidates.mockResolvedValue([{ ...candidate(), status: 'PROMOTED', promotedAt: date }])
    mocks.flat.mockResolvedValue([{ problemId: 20, slot: 'STABLE', inputObjectId: 'input', outputObjectId: 'output' }])
    mocks.dataWorks.mockResolvedValue([{ id: 'work-v2-1', sourceRef: String(1) }])
    mocks.events.mockResolvedValue([{ sourceType: 'data_contribution_work', sourceId: 'work-v2-1', status: 'accepted', score: 8, revokedAt: null, RewardDelivery: null }])
    const settled = await list()
    expect(settled.items[0]).toMatchObject({
      data: [{ usage: 'formal' }],
      recognition: [{ status: 'accepted', score: 8 }],
    })

    const uuid = '3f8a1234-5678-4abc-8def-1234567890ab'
    expect(await getMyContributionTask(String(1), 'hack', uuid)).toBeNull()
    expect(mocks.hackDetail).toHaveBeenCalledWith(expect.objectContaining({
      where: { requestId: uuid, userId: 1 },
    }))
    expect(await getMyContributionTask(String(1), 'generation', uuid)).toBeNull()
    expect(mocks.generationDetail).toHaveBeenCalledWith(expect.objectContaining({
      where: { createdBy: String(1), contribution: true, config: { path: ['clientRequestId'], equals: uuid } },
    }))
  })
})
  function program() {
    return { id: 12, createdBy: '1', createdAt: date, verifiedAt: date, activatedAt: null, compileStatus: 'passed', lifecycleStatus: 'verified',
      Program: { name: '本人标程', kind: 'standard', status: 'draft', currentVersionId: null, Problem: job().Problem },
      Reviews: [{ status: 'approved', AttributionOrganization: null }], VerificationJobs: [{ mode: 'preflight', status: 'passed', finishedAt: date }] }
  }
  async function programList() {
    mocks.programs.mockResolvedValue([program()]); mocks.generation.mockResolvedValue([])
    return listMyContributionTasks('1', { page: 1, pageSize: 10 }, [{ id: 12, kind: 'program', createdAt: date }])
  }
  it('审核通过与启用、认可、到账分别表达', async () => {
    const result = await programList()
    expect(result.items[0]).toMatchObject({ kind: 'program', program: { reviewStatus: 'approved', currentlyActive: false, everActivated: false }, rewards: [], recognition: [], data: [] })
  })
  it.each(['deferred_budget', 'failed', 'pending', 'reversed'])('奖励 %s 不伪造到账金额', async status => {
    mocks.events.mockResolvedValue([{ sourceType: 'judge_program_version', sourceId: '12', status: 'accepted', score: 5, revokedAt: null,
      RewardDelivery: { status, userCarits: 10, postedAt: null, reversedAt: null } }])
    expect((await programList()).items[0].rewards[0].amount).toBeNull()
  })
  it('账本已入账才显示金额，撤销与冲正后不能显示成功金额', async () => {
    const event = { sourceType: 'judge_program_version', sourceId: '12', status: 'accepted', score: 5, revokedAt: null as Date | null,
      RewardDelivery: { status: 'posted', userCarits: 10n, postedAt: date, reversedAt: null as Date | null, Transaction: { status: 'posted', postedAt: date, Entries: [{ amount: 10n }] } } }
    mocks.events.mockResolvedValue([event])
    expect((await programList()).items[0].rewards[0].amount).toBe('10')
    event.RewardDelivery.reversedAt = date
    expect((await programList()).items[0].rewards[0].amount).toBeNull()
    event.RewardDelivery.reversedAt = null; event.revokedAt = date
    expect((await programList()).items[0].rewards[0].amount).toBeNull()
  })
  it.each([null, { status: 'draft', postedAt: null, Entries: [{ amount: 10n }] }, { status: 'posted', postedAt: date, Entries: [] }, { status: 'posted', postedAt: date, Entries: [{ amount: 9n }] }])('缺少匹配的本人已入账流水时不能显示到账', async Transaction => {
    mocks.events.mockResolvedValue([{ sourceType: 'judge_program_version', sourceId: '12', status: 'accepted', score: 5, revokedAt: null,
      RewardDelivery: { status: 'posted', userCarits: 10n, postedAt: date, reversedAt: null, Transaction } }])
    expect((await programList()).items[0].rewards[0]).toEqual({ status: 'unconfirmed', amount: null, postedAt: null })
    expect(mocks.events.mock.calls[0][0].select.RewardDelivery.select.Transaction.select.Entries.where).toEqual({ Account: { ownerType: 'USER', userId: 1 } })
  })
  it('撤权后保留本人程序任务事实，隐藏题名与入口', async () => {
    mocks.access.mockResolvedValue(false)
    const result = await programList()
    expect(result.items[0].problem).toBeNull()
    expect(result.items[0].program?.reviewStatus).toBe('approved')
  })
