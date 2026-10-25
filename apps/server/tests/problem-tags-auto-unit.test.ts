import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemTagContracts } from '@oi-manager/contracts'

const db = vi.hoisted(() => ({ lock: vi.fn(), problem: vi.fn(), taxonomy: vi.fn(), tag: vi.fn(), assignment: vi.fn(), create: vi.fn(), update: vi.fn(), evaluate: vi.fn(), manage: vi.fn() }))
vi.mock('../src/prisma', () => {
  const tx = { $queryRaw: db.lock, problem: { findUnique: db.problem }, problemTagTaxonomy: { findFirst: db.taxonomy }, problemTag: { findFirst: db.tag }, problemTagAssignment: { findUnique: db.assignment, create: db.create, update: db.update }, problemTagEvaluationRecord: { create: db.evaluate } }
  return { prisma: { $transaction: (work: (client: typeof tx) => unknown) => work(tx) } }
})
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: db.manage }))
vi.mock('../src/modules/problem/problem-tags.service', () => ({ ProblemTagError: class extends Error { constructor(public statusCode: number, public code: string, message: string) { super(message) } } }))
import { autoGenerateProblemTags, automaticTagRuleVersion, generateStatementTags } from '../src/modules/problem/problem-tags-auto.service'
const user = { userId: 2, accountRole: 'platform_admin' } as never
const tag = { id: 3, taxonomyId: 1, dimension: 'Q', code: 'Q.OPTIMIZE', name: '最优化', definition: '求最优值', inclusionCriteria: '明确最优化任务', exclusionCriteria: '非目标不适用' }
const old = () => ({ id: 4, scopeKey: 'problem', Tag: tag, Evaluations: [], updatedAt: new Date(), status: 'PROPOSED', source: 'IMPORTED', role: 'SECONDARY', reviewedAt: null, reviewedBy: null, evidence: { statement: 'minimum', importRuleVersion: 'pilot-text-v1' } })
describe('题面规则自动生成正式标签', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', description: 'Find the minimum cost.' })
    db.manage.mockReturnValue(true); db.taxonomy.mockResolvedValue({ id: 1 }); db.tag.mockResolvedValue(tag)
    db.assignment.mockResolvedValue(null)
    db.create.mockImplementation(({ data }) => ({ id: 4, ...data }))
    db.update.mockImplementation(({ data }) => ({ ...old(), ...data }))
  })
  it('按服务端原文生成 Q/S，保留真实摘录和摘要，不猜 K/P/L', () => {
    const result = generateStatementTags('Find the minimum cost of a sequence of integers.')
    expect(result.map(item => item.code)).toEqual(['Q.OPTIMIZE', 'S.SEQUENCE'])
    expect(result.every(item => item.evidence.statement.includes('minimum cost'))).toBe(true)
    expect(result[0].evidence.generation).toMatchObject({ method: 'rule_based', ruleVersion: automaticTagRuleVersion })
    expect(result[0].evidence.generation.inputHash).toHaveLength(64)
    expect(generateStatementTags(null)).toEqual([])
    expect(generateStatementTags('The spring blossoms.')).toEqual([])
  })
  it('接口不接受客户端指定结果、操作者或标签', () => {
    expect(ProblemTagContracts.autoGenerate.body!.safeParse({}).success).toBe(true)
    for (const input of [{ tagId: 1 }, { status: 'APPROVED' }, { userId: 1 }, { description: 'fake' }]) expect(ProblemTagContracts.autoGenerate.body!.safeParse(input).success).toBe(false)
  })
  it('普通用户不能自动生成，未访问数据库', async () => {
    await expect(autoGenerateProblemTags({ ...user, accountRole: 'user' } as never, 8)).rejects.toMatchObject({ statusCode: 403 })
    expect(db.lock).not.toHaveBeenCalled()
  })
  it('不可管理题目防枚举，草稿和校园题不走此路径', async () => {
    db.manage.mockReturnValue(false)
    await expect(autoGenerateProblemTags(user, 8)).rejects.toMatchObject({ statusCode: 404 })
    db.manage.mockReturnValue(true)
    for (const changes of [{ status: 'draft' }, { libraryScope: 'school' }]) {
      db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', ...changes })
      await expect(autoGenerateProblemTags(user, 8)).rejects.toMatchObject({ statusCode: 409 })
    }
    expect(db.create).not.toHaveBeenCalled()
  })
  it('直接成为正式标签，原子写自动评价但不伪造人工六项检查', async () => {
    const result = await autoGenerateProblemTags(user, 8)
    expect(ProblemTagContracts.autoGenerate.data.parse(result).generated).toEqual(['Q.OPTIMIZE'])
    expect(db.create.mock.calls[0][0].data).toMatchObject({ status: 'APPROVED', reviewedBy: null, reviewedAt: null, proposedBy: 2 })
    const record = db.evaluate.mock.calls[0][0].data
    expect(record).toMatchObject({ evaluatorRole: 'automatic', decision: 'APPROVED', evaluatorUserId: 2, checklist: { evaluationMode: 'automatic' }, afterSnapshot: { status: 'APPROVED', tagDefinition: { code: tag.code } } })
    expect(record.checklist.dimensionCorrect).toBeUndefined()
    expect(record.beforeSnapshot).not.toMatchObject({ status: 'PROPOSED' })
  })
  it('旧试点未审候选转为正式，保留前后记录', async () => {
    db.assignment.mockResolvedValue(old())
    await autoGenerateProblemTags(user, 8)
    expect(db.update.mock.calls[0][0].where).toMatchObject({ id: 4, status: 'PROPOSED', reviewedAt: null })
    expect(db.evaluate.mock.calls[0][0].data.beforeSnapshot).toMatchObject({ status: 'PROPOSED', evidence: { importRuleVersion: 'pilot-text-v1' } })
    expect(db.evaluate.mock.calls[0][0].data.afterSnapshot).toMatchObject({ status: 'APPROVED' })
  })
  it('重复生成不增加关联或评价记录', async () => {
    db.assignment.mockResolvedValue({ ...old(), status: 'APPROVED' })
    expect((await autoGenerateProblemTags(user, 8)).unchanged).toEqual(['Q.OPTIMIZE'])
    expect(db.create).not.toHaveBeenCalled(); expect(db.update).not.toHaveBeenCalled(); expect(db.evaluate).not.toHaveBeenCalled()
  })
  it('人工修订、退回、拒绝和手工候选不能被覆盖', async () => {
    for (const changes of [{ source: 'MANUAL' }, { status: 'REJECTED' }, { reviewedAt: new Date() }, { evidence: { statement: '人工修订' } }]) {
      db.assignment.mockResolvedValue({ ...old(), ...changes })
      expect((await autoGenerateProblemTags(user, 8)).skipped).toHaveLength(1)
    }
    expect(db.update).not.toHaveBeenCalled(); expect(db.evaluate).not.toHaveBeenCalled()
  })
  it('没有题面或字典未启用时不虚构标签', async () => {
    db.tag.mockResolvedValue({ ...tag, dimension: 'L' })
    expect((await autoGenerateProblemTags(user, 8)).skipped[0].reason).toBe('标签维度与生成规则不一致')
    db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', description: '' })
    expect((await autoGenerateProblemTags(user, 8)).generated).toEqual([])
    db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', description: 'Find the minimum cost.' })
    db.tag.mockResolvedValue(null)
    expect((await autoGenerateProblemTags(user, 8)).skipped[0].reason).toBe('对应标签未启用')
    expect(db.create).not.toHaveBeenCalled()
  })
})
