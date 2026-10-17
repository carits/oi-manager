import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  query: vi.fn(), generation: vi.fn(), hacks: vi.fn(), candidates: vi.fn(), events: vi.fn(),
  flat: vi.fn(), grouped: vi.fn(), generationDetail: vi.fn(), hackDetail: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: {
  $queryRaw: mocks.query,
  problemDataGenerationJob: { findMany: mocks.generation, findFirst: mocks.generationDetail },
  problemHackAttempt: { findMany: mocks.hacks, findFirst: mocks.hackDetail },
  testcaseCandidate: { findMany: mocks.candidates }, contributionEvent: { findMany: mocks.events },
  problemTestSetSlotCase: { findMany: mocks.flat }, problemTestSetSlotGroupCase: { findMany: mocks.grouped },
} }))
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
  mocks.candidates.mockResolvedValue([]); mocks.events.mockResolvedValue([])
  mocks.flat.mockResolvedValue([]); mocks.grouped.mockResolvedValue([])
  mocks.generationDetail.mockResolvedValue(null); mocks.hackDetail.mockResolvedValue(null)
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
    expect((await list()).items[0].problem).toBeNull()
  })
  it('组织题和私有题不通过个人任务泄露元数据', async () => {
    const hidden = job(); hidden.Problem.libraryScope = 'school'; hidden.Problem.visibility = 'private'
    mocks.generation.mockResolvedValue([hidden])
    expect((await list()).items[0].problem).toBeNull()
  })
  it('分页之前即按本人和可选题目过滤两类源任务', async () => {
    await listMyContributionTasks(String(1), { page: 2, pageSize: 10, problemId: 20 })
    const [sql, ...parameters] = mocks.query.mock.calls[0]
    expect(sql.join('')).toContain('"createdBy" = ')
    expect(sql.join('')).toContain('"userId" = ')
    expect(sql.join('')).toContain('LIMIT ')
    expect(parameters).toEqual([String(1), 20, 20, 1, 20, 20, 10, 10])
    expect(mocks.query.mock.calls[1].slice(1)).toEqual([String(1), 20, 20, 1, 20, 20])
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
    mocks.events.mockResolvedValue([{ sourceId: String(1), status: 'accepted', score: 5, revokedAt: null, RewardDelivery: null }])
    expect((await list()).items[0]).toMatchObject({ data: [{ usage: 'retired' }], recognition: [{ score: 5 }], rewards: [{ status: 'not_created', amount: null }] })
    mocks.flat.mockResolvedValue([{ problemId: 20, slot: 'EVOLVING', inputObjectId: 'input', outputObjectId: 'output' }])
    expect((await list()).items[0].data[0].usage).toBe('evolving')
  })
  it.each(['generation', 'hack'] as const)('不能读取其他人的 %s 原任务详情', async kind => {
    expect(await getMyContributionTask(String(1), kind, '11')).toBeNull()
    expect(mocks.generation).not.toHaveBeenCalled()
    const read = kind === 'generation' ? mocks.generationDetail : mocks.hackDetail
    expect(read.mock.calls[0][0].where).toMatchObject(kind === 'generation' ? { id: 11, createdBy: String(1), contribution: true } : { id: 11, userId: 1 })
  })
})
