import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemTagContracts } from '@oi-manager/contracts'

const mock = vi.hoisted(() => ({
  problem: vi.fn(), assignments: vi.fn(), assignment: vi.fn(), sources: vi.fn(), evaluations: vi.fn(),
  evaluation: vi.fn(), create: vi.fn(), update: vi.fn(), canManage: vi.fn(), canView: vi.fn(),
}))
vi.mock('../src/prisma', () => {
  const tx = { problemTagEvaluationRecord: { create: mock.create }, problemTagAssignment: { update: mock.update } }
  return { prisma: {
    problem: { findUnique: mock.problem }, problemTagAssignment: { findMany: mock.assignments, findFirst: mock.assignment },
    problemTagSource: { findMany: mock.sources }, problemTagEvaluationRecord: { findMany: mock.evaluations, findUnique: mock.evaluation },
    $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
  } }
})
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: mock.canManage, canViewProblem: mock.canView }))
vi.mock('../src/modules/problem/problem-contributor-access', () => ({ requireProblemCapability: vi.fn(), ProblemContributorAccessError: class extends Error {} }))
import { evaluateProblemTag, listProblemTagEvaluations, listProblemTagsForProblem } from '../src/modules/problem/problem-tags.service'

const now = new Date('2026-10-25T04:00:00.000Z')
const user = { userId: 2, accountRole: 'platform_admin' } as never
const tag = { id: 3, code: 'K.DP', dimension: 'K', parentId: null, name: '动态规划', nameEn: null, definition: '使用状态转移解决问题', inclusionCriteria: '题解明确使用状态转移', exclusionCriteria: '不能仅依据题目难度判定', confusableWith: null, examples: null, status: 'ACTIVE', mergedIntoId: null, taxonomyId: 1, createdAt: now, updatedAt: now }
const assignment = () => ({ id: 4, problemId: 149, tagId: 3, solutionVersionId: null, problemListEntryId: null, trainingRoundId: null, scopeKey: 'problem', role: 'PRIMARY', source: 'MANUAL', confidence: null, evidence: { statement: '题面依据' }, status: 'PROPOSED', taxonomyId: 1, proposedBy: 1, reviewedBy: null, reviewedAt: null, createdAt: now, updatedAt: now, Tag: tag })
const body = () => ({ decision: 'APPROVED', expectedUpdatedAt: now.toISOString(), checklist: { dimensionCorrect: true, definitionMatches: true, evidenceSufficient: true, noDuplicate: true, noDifficultyLeak: true, notAlternativeRequired: true }, idempotencyKey: 'review-test-unique', comment: '证据完整', reason: '核对题面' })
describe('标签评价读取与审核契约（完全模拟，不连接数据库）', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mock.problem.mockResolvedValue({ id: 149, status: 'published', visibility: 'public', libraryScope: 'platform', organizationId: null, ownerId: 2 })
    mock.canManage.mockReturnValue(true); mock.canView.mockReturnValue(true)
    mock.assignments.mockResolvedValue([assignment()]); mock.assignment.mockResolvedValue(assignment())
    mock.sources.mockResolvedValue([]); mock.evaluation.mockResolvedValue(null)
    mock.update.mockResolvedValue({ ...assignment(), status: 'APPROVED', reviewedBy: 2, reviewedAt: now })
  })
  it('非空关联返回全部契约字段，不能因审核人和时间缺失报500', async () => {
    const result = await listProblemTagsForProblem(user, 149)
    const parsed = ProblemTagContracts.listProblemTags.data.parse(result)
    expect(parsed.assignments[0]).toMatchObject({ proposedBy: 1, reviewedBy: null, reviewedAt: null, createdAt: now.toISOString(), updatedAt: now.toISOString() })
  })
  it('普通读者查询只包含已通过标签', async () => {
    mock.canManage.mockReturnValue(false)
    await listProblemTagsForProblem(user, 149)
    expect(mock.assignments.mock.calls[0][0].where).toMatchObject({ problemId: 149, status: 'APPROVED', solutionVersionId: null, problemListEntryId: null, trainingRoundId: null })
  })
  it('评价历史返回公开账号名、标签名和体系版本，不读取联系方式', async () => {
    const record = { id: 5, assignmentId: 4, problemId: 149, tagId: 3, taxonomyId: 1, evaluatorUserId: 2, evaluatorRole: 'problem_manager', decision: 'APPROVED', checklist: body().checklist, evidenceSnapshot: { statement: '依据' }, beforeSnapshot: { status: 'PROPOSED' }, afterSnapshot: { status: 'APPROVED' }, comment: '通过', reason: null, idempotencyKey: 'review-test-unique', createdAt: now, Evaluator: { username: 'reviewer' }, Tag: { name: tag.name, dimension: 'K' }, Taxonomy: { version: 'V1' } }
    mock.evaluations.mockResolvedValue([record])
    const result = ProblemTagContracts.listEvaluations.data.parse(await listProblemTagEvaluations(user, 149))
    expect(result[0]).toMatchObject({ evaluator: { username: 'reviewer' }, tag: { name: tag.name }, taxonomyVersion: 'V1' })
    expect(mock.evaluations.mock.calls[0][0].include.Evaluator.select).toEqual({ username: true })
  })
  it('无管理权限不能读取审核历史', async () => {
    mock.canManage.mockReturnValue(false)
    await expect(listProblemTagEvaluations(user, 149)).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.evaluations).not.toHaveBeenCalled()
  })
  it('不能审核自己的候选，不创建记录', async () => {
    mock.assignment.mockResolvedValue({ ...assignment(), proposedBy: 2 })
    await expect(evaluateProblemTag(user, 149, 4, body())).rejects.toMatchObject({ code: 'TAG_SELF_REVIEW_FORBIDDEN' })
    expect(mock.create).not.toHaveBeenCalled()
  })
  it('审核将记录与状态原子保存，保留前后快照', async () => {
    const result = await evaluateProblemTag(user, 149, 4, body())
    expect(ProblemTagContracts.evaluate.data.parse(result).status).toBe('APPROVED')
    expect(mock.create.mock.calls[0][0].data).toMatchObject({ evaluatorUserId: 2, beforeSnapshot: { status: 'PROPOSED' }, afterSnapshot: { status: 'APPROVED' }, evidenceSnapshot: { statement: '题面依据' }, idempotencyKey: 'review-test-unique' })
    expect(mock.create).toHaveBeenCalledOnce(); expect(mock.update).toHaveBeenCalledOnce()
    expect(mock.create.mock.calls[0][0].data.afterSnapshot.tagDefinition).toMatchObject({ code: tag.code, definition: tag.definition, dimension: 'K' })
    expect(mock.update.mock.calls[0][0].data.updatedAt.getTime()).toBeGreaterThan(now.getTime())
  })
  it('相同幂等键重试不追加重复评价', async () => {
    mock.evaluation.mockResolvedValue({ assignmentId: 4, evaluatorUserId: 2, decision: 'APPROVED' })
    const prisma = (await import('../src/prisma')).prisma
    Object.assign(prisma.problemTagAssignment, { findUniqueOrThrow: vi.fn().mockResolvedValue({ ...assignment(), status: 'APPROVED' }) })
    await evaluateProblemTag(user, 149, 4, body())
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled()
  })
  it('旧页面不能批准已经修订的候选', async () => {
    await expect(evaluateProblemTag(user, 149, 4, { ...body(), expectedUpdatedAt: '2026-10-24T00:00:00.000Z' })).rejects.toMatchObject({ code: 'TAG_STALE_REVIEW' })
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('任意基础项不通过都不能批准', async () => {
    for (const key of Object.keys(body().checklist)) {
      await expect(evaluateProblemTag(user, 149, 4, { ...body(), checklist: { ...body().checklist, [key]: false } })).rejects.toMatchObject({ code: 'TAG_CHECKLIST_FAILED' })
    }
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('退回必须填写原因', async () => {
    await expect(evaluateProblemTag(user, 149, 4, { ...body(), decision: 'REQUEST_CHANGES', reason: '' })).rejects.toMatchObject({ code: 'TAG_REVIEW_REASON_REQUIRED' })
  })
  it('退回后必须先修订，不能直接重新批准旧证据', async () => {
    mock.assignment.mockResolvedValue({ ...assignment(), reviewedAt: now })
    await expect(evaluateProblemTag(user, 149, 4, body())).rejects.toMatchObject({ code: 'TAG_REVISION_REQUIRED' })
  })
  it('全局题目审核不读取或操作私有教学上下文', async () => {
    mock.assignment.mockResolvedValue({ ...assignment(), problemListEntryId: 'private-entry' })
    await expect(evaluateProblemTag(user, 149, 4, body())).rejects.toMatchObject({ code: 'TAG_CONTEXT_ENDPOINT_REQUIRED' })
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('历史查询明确排除题单、训练和题解上下文', async () => {
    mock.evaluations.mockResolvedValue([])
    await listProblemTagEvaluations(user, 149)
    expect(mock.evaluations.mock.calls[0][0].where).toEqual({ problemId: 149, solutionVersionId: null, problemListEntryId: null, trainingRoundId: null })
  })
})
