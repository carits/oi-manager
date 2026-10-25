import { beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type NextFunction, type Request, type Response } from 'express'
import request from 'supertest'
import { ContextTagProposalSchema, ContextTagReviewSchema, ProblemTagScopeSchema } from '@oi-manager/contracts'
import { sendContractError } from '../src/lib/api-contract'

const mock = vi.hoisted(() => ({
  user: { userId: 2, accountRole: 'user', username: 'viewer', workspaceMode: 'work', organizationId: 7 }, authenticated: true,
  entry: vi.fn(), list: vi.fn(), permission: vi.fn(), round: vi.fn(), sessionProblem: vi.fn(), roundAssignment: vi.fn(),
  entries: vi.fn(), sessionProblems: vi.fn(),
  participant: vi.fn(), grant: vi.fn(), member: vi.fn(), solutionVersion: vi.fn(), solution: vi.fn(), modify: vi.fn(), team: vi.fn(), organization: vi.fn(),
  rows: vi.fn(), row: vi.fn(), unique: vi.fn(), create: vi.fn(), update: vi.fn(), current: vi.fn(),
  tag: vi.fn(), evaluation: vi.fn(), record: vi.fn(), history: vi.fn(), lock: vi.fn(), transaction: vi.fn(),
}))
vi.mock('../src/prisma', () => {
  const client = {
    problemListEntry: { findFirst: mock.entry, findMany: mock.entries }, problemList: { findUnique: mock.list },
    trainingSessionRound: { findUnique: mock.round }, trainingSessionProblem: { findUnique: mock.sessionProblem, findMany: mock.sessionProblems },
    trainingRoundProblemAssignment: { findFirst: mock.roundAssignment }, trainingSessionParticipant: { findUnique: mock.participant },
    trainingRoundProblemAccess: { findFirst: mock.grant }, trainingRoundMember: { findFirst: mock.member },
    problemSolutionVersion: { findFirst: mock.solutionVersion }, problemTag: { findFirst: mock.tag },
    problemTagAssignment: { findMany: mock.rows, findFirst: mock.row, findUnique: mock.unique, findUniqueOrThrow: mock.current, findFirstOrThrow: mock.current, create: mock.create, updateMany: mock.update },
    problemTagEvaluationRecord: { findUnique: mock.evaluation, create: mock.record, findMany: mock.history }, $queryRaw: mock.lock,
  }
  return { prisma: { ...client, $transaction: (callback: (tx: typeof client) => unknown) => { mock.transaction(); return callback(client) } } }
})
vi.mock('../src/middleware/auth', () => ({
  getResourceScope: (user: { workspaceMode?: string }) => user.workspaceMode === 'personal' ? 'personal' : 'campus',
  authenticate: (req: Request, res: Response, next: NextFunction) => {
    if (!mock.authenticated) return res.status(401).json({ success: false })
    req.user = mock.user as never; next()
  },
}))
vi.mock('../src/modules/problem-list/application/problem-list-access.service', () => ({ getProblemListPermission: mock.permission }))
vi.mock('../src/modules/authorization/capabilities', () => ({ hasTeamCapability: mock.team, hasOrganizationCapability: mock.organization }))
vi.mock('../src/modules/solution/solution.service', () => ({ getProblemSolution: mock.solution,
  SolutionDomainError: class extends Error { constructor(public statusCode: number, public code: string, message: string) { super(message) } },
}))
import { SolutionDomainError } from '../src/modules/solution/solution.service'
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: mock.modify }))
import { buildLearningTagFilterWhere, buildLearningTagVisibilityWhere, requireProblemTagScopeAccess } from '../src/modules/problem/contextual-learning-tags.access'
import { readContextualLearningTags, proposeContextualLearningTag, reviewContextualLearningTag, listContextualLearningTagHistory } from '../src/modules/problem/contextual-learning-tags.service'
import { contextualLearningTagRouter } from '../src/modules/problem/contextual-learning-tags.routes'

const now = new Date('2026-10-25T10:00:00.000Z')
const scope = { problemId: 100, problemListEntryId: 'entry-a' }
const training = { problemId: 100, trainingRoundId: 30 }
const solution = { problemId: 100, solutionVersionId: 40 }
const actor = () => mock.user as never
const tag = () => ({ id: 10, code: 'L.PRACTICE', dimension: 'L', parentId: null, name: '专项巩固', nameEn: null, definition: '用于专项训练巩固知识', inclusionCriteria: '训练目标明确且对应知识', exclusionCriteria: '不以用途推断题目难度', confusableWith: null, examples: null, status: 'ACTIVE', mergedIntoId: null, taxonomyId: 1, createdAt: now, updatedAt: now })
const row = () => ({ id: 50, problemId: 100, tagId: 10, solutionVersionId: null, problemListEntryId: 'entry-a', trainingRoundId: null, scopeKey: 'list:entry-a', role: 'PRIMARY', source: 'MANUAL', evidence: { learningGoal: '熟练识别状态与转移' }, status: 'PROPOSED', taxonomyId: 1, proposedBy: 1, reviewedBy: null, reviewedAt: null, confidence: null, createdAt: now, updatedAt: now, Tag: tag() })
const proposal = () => ContextTagProposalSchema.parse({ scope, tagId: 10, evidence: row().evidence, idempotencyKey: 'test-proposal-unique' })
const review = () => ContextTagReviewSchema.parse({ scope, assignmentId: 50, expectedUpdatedAt: now.toISOString(), decision: 'APPROVED', checklist: { dimensionCorrect: true, definitionMatches: true, evidenceSufficient: true, noDuplicate: true, noDifficultyLeak: true, notAlternativeRequired: true, learningGoalClear: true }, reason: '目标明确，证据充分', idempotencyKey: 'test-review-unique' })
const app = express()
app.use(express.json())
app.use('/api/contextual-learning-tags', contextualLearningTagRouter)
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => { if (!sendContractError(error, res)) res.status(500).json({ success: false }) })

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(mock.user, { userId: 2, accountRole: 'user', workspaceMode: 'work', organizationId: 7 }); mock.authenticated = true
  mock.entry.mockResolvedValue({ id: 'entry-a', problemId: 100, ProblemListSection: { problemListId: 9 }, Problem: { status: 'published', libraryScope: 'platform', organizationId: null } })
  mock.list.mockResolvedValue({ scope: 'campus', organizationId: 7 }); mock.permission.mockResolvedValue('edit')
  mock.entries.mockResolvedValue([{ id: 'entry-a', problemId: 100 }, { id: 'entry-b', problemId: 101 }]); mock.sessionProblems.mockResolvedValue([{ problemId: 100 }])
  mock.round.mockResolvedValue({ id: 30, lifecycle: 'RUNNING', Session: { id: 20, organizationId: 7, teamId: null, createdBy: '1', Team: null } })
  mock.sessionProblem.mockResolvedValue({ id: 25 }); mock.roundAssignment.mockResolvedValue({ groupId: 31 })
  mock.participant.mockResolvedValue({ id: 22, status: 'active', accessRevokedAt: null })
  mock.member.mockResolvedValue(null); mock.grant.mockResolvedValue(null); mock.organization.mockResolvedValue(false); mock.team.mockResolvedValue(false)
  mock.solutionVersion.mockResolvedValue({ id: 40, solutionId: 41, Solution: { Problem: { id: 100 } } }); mock.solution.mockResolvedValue({}); mock.modify.mockReturnValue(false)
  mock.tag.mockResolvedValue(tag()); mock.rows.mockResolvedValue([row()]); mock.row.mockResolvedValue(row()); mock.unique.mockResolvedValue(null)
  mock.current.mockResolvedValue(row()); mock.create.mockResolvedValue({ ...row(), proposedBy: 2 }); mock.update.mockResolvedValue({ count: 1 })
  mock.evaluation.mockResolvedValue(null); mock.record.mockResolvedValue({ id: 60 }); mock.history.mockResolvedValue([])
})
describe('上下文访问策略（模拟持久层，不连接数据库）', () => {
  it('拒绝无上下文与多个引用，不能回退题目权限', async () => {
    await expect(requireProblemTagScopeAccess(actor(), { problemId: 100 }, 'view')).rejects.toMatchObject({ code: 'TAG_CONTEXT_REQUIRED' })
    await expect(requireProblemTagScopeAccess(actor(), { ...scope, trainingRoundId: 30 }, 'view')).rejects.toMatchObject({ code: 'TAG_CONTEXT_REQUIRED' })
    expect(mock.modify).not.toHaveBeenCalled()
  })
  it('条目查询绑定题目，题单仅查看者不能写', async () => {
    mock.permission.mockResolvedValue('view')
    expect((await requireProblemTagScopeAccess(actor(), scope, 'view')).canManage).toBe(false)
    expect(mock.entry).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'entry-a', problemId: 100 } }))
    await expect(requireProblemTagScopeAccess(actor(), scope, 'manage')).rejects.toMatchObject({ statusCode: 403 })
  })
  it('跨题单、跨组织与未分享条目隐藏', async () => {
    mock.permission.mockResolvedValue(null)
    await expect(requireProblemTagScopeAccess(actor(), scope, 'view')).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.rows).not.toHaveBeenCalled()
  })
  it('学校题不能通过另一个组织题单读取', async () => {
    mock.entry.mockResolvedValue({ ProblemListSection: { problemListId: 9 }, Problem: { status: 'published', libraryScope: 'school', organizationId: 8 } })
    await expect(requireProblemTagScopeAccess(actor(), scope, 'view')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('管理员平台角色也不能绕过训练的当前组织', async () => {
    Object.assign(mock.user, { accountRole: 'platform_admin', organizationId: 8 })
    await expect(requireProblemTagScopeAccess(actor(), training, 'view')).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.participant).not.toHaveBeenCalled()
  })
  it('个人训练不能在校园上下文读取', async () => {
    mock.round.mockResolvedValue({ id: 30, lifecycle: 'RUNNING', Session: { id: 20, organizationId: null, teamId: null, createdBy: '2', Team: null } })
    await expect(requireProblemTagScopeAccess(actor(), training, 'view')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('参与资格不代表其他组题目可见', async () => {
    await expect(requireProblemTagScopeAccess(actor(), training, 'view')).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.member.mock.calls[0][0].where.Group.Assignments.some).toMatchObject({ roundId: 30, sessionProblemId: 25, active: true })
  })
  it('未开始阶段对普通参与者不可见', async () => {
    mock.round.mockResolvedValue({ id: 30, lifecycle: 'PENDING', Session: { id: 20, organizationId: 7, teamId: null, createdBy: '1', Team: null } })
    mock.grant.mockResolvedValue({ id: 'old-grant' })
    await expect(requireProblemTagScopeAccess(actor(), training, 'view')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('确认分组或不可变历史授权可以读，不能管理', async () => {
    mock.grant.mockResolvedValue({ id: 'history-grant' })
    expect((await requireProblemTagScopeAccess(actor(), training, 'view')).canManage).toBe(false)
    await expect(requireProblemTagScopeAccess(actor(), training, 'manage')).rejects.toMatchObject({ statusCode: 403 })
    mock.grant.mockResolvedValue(null); mock.member.mockResolvedValue({ id: 'confirmed' })
    expect((await requireProblemTagScopeAccess(actor(), training, 'view')).scopeKey).toBe('training:30')
  })
  it('撤销的参与者即使有旧授权也不可读', async () => {
    mock.participant.mockResolvedValue({ id: 22, status: 'active', accessRevokedAt: now }); mock.grant.mockResolvedValue({ id: 'old' })
    await expect(requireProblemTagScopeAccess(actor(), training, 'view')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('实际训练创建者可以管理已配置题目', async () => {
    mock.round.mockResolvedValue({ id: 30, lifecycle: 'PENDING', Session: { id: 20, organizationId: 7, teamId: null, createdBy: '2', Team: null } })
    expect((await requireProblemTagScopeAccess(actor(), training, 'manage')).canManage).toBe(true)
  })
  it('题解必须按指定版本通过原读取策略', async () => {
    await requireProblemTagScopeAccess(actor(), solution, 'view')
    expect(mock.solution).toHaveBeenCalledWith(actor(), 41, 40)
    expect(mock.solutionVersion.mock.calls[0][0].where).toMatchObject({ id: 40, Solution: { problemId: 100, status: 'PUBLISHED' }, status: { in: ['PUBLISHED', 'SUPERSEDED'] } })
    mock.solution.mockRejectedValue(new SolutionDomainError(404, 'SOLUTION_NOT_FOUND', '题解不存在'))
    await expect(requireProblemTagScopeAccess(actor(), solution, 'view')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('L筛选只有显式上下文的已审核L，不枚举其他人的上下文', async () => {
    expect(await buildLearningTagVisibilityWhere(actor(), scope)).toMatchObject({ problemId: 100, scopeKey: 'list:entry-a', solutionVersionId: null, problemListEntryId: 'entry-a', trainingRoundId: null, status: 'APPROVED', Tag: { dimension: 'L' } })
    await expect(buildLearningTagVisibilityWhere(actor(), solution)).rejects.toMatchObject({ statusCode: 422 })
    mock.permission.mockResolvedValue(null)
    await expect(buildLearningTagVisibilityWhere(actor(), scope)).rejects.toMatchObject({ statusCode: 404 })
  })
})
describe('候选、评价与读取不变量', () => {
  it('旧评价证据为空时幂等冲突返回409而非500', async () => {
    mock.evaluation.mockResolvedValue({ evaluatorUserId: 2, problemId: 100, assignmentId: 50, evidenceSnapshot: null })
    await expect(proposeContextualLearningTag(actor(), proposal())).rejects.toMatchObject({ code: 'TAG_IDEMPOTENCY_CONFLICT' })
  })
  it('非法历史候选证据返回422且不能审核', async () => {
    mock.row.mockResolvedValue({ ...row(), evidence: { privateUnknownField: '不可作为审核依据' } })
    await expect(reviewContextualLearningTag(actor(), review())).rejects.toMatchObject({ code: 'TAG_EVIDENCE_INVALID', statusCode: 422 })
    expect(mock.update).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('已通过的旧L证据为空时只返回标签名，不暴露原始证据', async () => {
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...row(), status: 'APPROVED', evidence: null }])
    expect((await readContextualLearningTags(actor(), scope)).tags).toEqual([{ id: 50, name: '专项巩固', dimension: 'L' }])
  })
  it('P批准必须补齐完整模式专项检查', async () => {
    const evidence = { solution: '当前版本证据', triggerCondition: '触发条件', coreOperation: '核心操作', applicabilityBoundary: '适用边界', solutionEvidence: '题解证据', migrationExample: '迁移示例' }
    mock.modify.mockReturnValue(true)
    mock.row.mockResolvedValue({ ...row(), problemListEntryId: null, solutionVersionId: 40, scopeKey: 'solution:40', Tag: { ...tag(), dimension: 'P' }, evidence })
    await expect(reviewContextualLearningTag(actor(), { ...review(), scope: solution, checklist: { ...review().checklist, learningGoalClear: undefined } })).rejects.toMatchObject({ code: 'TAG_CHECKLIST_FAILED' })
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('事务加锁显式转为text，避免PostgreSQL void解码失败', async () => {
    await proposeContextualLearningTag(actor(), proposal())
    expect(mock.lock.mock.calls.every(call => call[0].join('').includes('::text'))).toBe(true)
  })
  it('普通读者只查询已通过，不返回候选身份与证据', async () => {
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...row(), status: 'APPROVED' }])
    const result = await readContextualLearningTags(actor(), scope)
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ status: 'APPROVED', problemListEntryId: 'entry-a', solutionVersionId: null, trainingRoundId: null, Tag: { dimension: { in: ['L'] } } })
    expect(result).toEqual({ canManage: false, tags: [{ id: 50, name: '专项巩固', dimension: 'L', learningGoal: '熟练识别状态与转移' }], candidates: [] })
  })
  it('题解只查询当前指定版本的T/K/P，不读全局或其他版本', async () => {
    await readContextualLearningTags(actor(), solution)
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ problemId: 100, solutionVersionId: 40, scopeKey: 'solution:40', problemListEntryId: null, trainingRoundId: null, Tag: { dimension: { in: ['T', 'K', 'P'] } } })
  })
  it('L写入不调用题目管理/贡献权限，创建与评价同事务', async () => {
    await proposeContextualLearningTag(actor(), proposal())
    expect(mock.modify).not.toHaveBeenCalled(); expect(mock.transaction).toHaveBeenCalledOnce()
    expect(mock.create.mock.calls[0][0].data).toMatchObject({ problemId: 100, scopeKey: 'list:entry-a', problemListEntryId: 'entry-a', solutionVersionId: null, trainingRoundId: null, proposedBy: 2, status: 'PROPOSED' })
    expect(mock.record.mock.calls[0][0].data).toMatchObject({ decision: 'RESUBMITTED', evaluatorUserId: 2, problemListEntryId: 'entry-a', afterSnapshot: { status: 'PROPOSED' }, evidenceSnapshot: { learningGoal: '熟练识别状态与转移' } })
    expect(mock.lock).toHaveBeenCalledTimes(2)
  })
  it('缺训练目标拒绝且不写候选', async () => {
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), evidence: {} })).rejects.toMatchObject({ code: 'LEARNING_GOAL_REQUIRED' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('普通可见成员不能提交L', async () => {
    mock.permission.mockResolvedValue('view')
    await expect(proposeContextualLearningTag(actor(), proposal())).rejects.toMatchObject({ statusCode: 403 })
    expect(mock.transaction).not.toHaveBeenCalled()
  })
  it('自己的修订CAS后追加记录；不能覆盖已通过或他人候选', async () => {
    mock.unique.mockResolvedValue({ ...row(), proposedBy: 2 })
    await proposeContextualLearningTag(actor(), proposal())
    expect(mock.update.mock.calls[0][0].where).toMatchObject({ id: 50, proposedBy: 2, updatedAt: now, status: 'PROPOSED' })
    expect(mock.record.mock.calls[0][0].data.beforeSnapshot).toMatchObject({ id: 50, status: 'PROPOSED' })
    mock.unique.mockResolvedValue(row())
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), idempotencyKey: 'other-proposal' })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_LOCKED' })
  })
  it('条件更新失败不追加审核记录', async () => {
    mock.update.mockResolvedValue({ count: 0 })
    await expect(reviewContextualLearningTag(actor(), review())).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED' })
    expect(mock.record).not.toHaveBeenCalled()
  })
  it('自审拒绝，跨上下文候选拒绝', async () => {
    mock.row.mockResolvedValue({ ...row(), proposedBy: 2 })
    await expect(reviewContextualLearningTag(actor(), review())).rejects.toMatchObject({ code: 'TAG_SELF_REVIEW_FORBIDDEN' })
    mock.row.mockResolvedValue(null)
    await expect(reviewContextualLearningTag(actor(), review())).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.row.mock.calls[1][0].where).toMatchObject({ id: 50, problemListEntryId: 'entry-a', trainingRoundId: null, solutionVersionId: null })
  })
  it('新检查项必须通过，L另需目标清晰', async () => {
    await expect(reviewContextualLearningTag(actor(), { ...review(), checklist: { ...review().checklist, notAlternativeRequired: false } })).rejects.toMatchObject({ code: 'TAG_CHECKLIST_FAILED' })
    await expect(reviewContextualLearningTag(actor(), { ...review(), checklist: { ...review().checklist, learningGoalClear: undefined } })).rejects.toMatchObject({ code: 'TAG_CHECKLIST_FAILED' })
    expect(mock.record).not.toHaveBeenCalled()
  })
  it('过期审核页面不能审核新证据', async () => {
    await expect(reviewContextualLearningTag(actor(), { ...review(), expectedUpdatedAt: new Date(0).toISOString() })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED' })
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('审核写入条件状态与完整不可变快照', async () => {
    mock.current.mockResolvedValue({ ...row(), status: 'APPROVED', reviewedBy: 2, reviewedAt: now })
    await reviewContextualLearningTag(actor(), review())
    expect(mock.update.mock.calls[0][0].where).toEqual({ id: 50, updatedAt: now, status: 'PROPOSED' })
    expect(mock.record.mock.calls[0][0].data).toMatchObject({ assignmentId: 50, evaluatorUserId: 2, decision: 'APPROVED', checklist: { notAlternativeRequired: true, learningGoalClear: true }, beforeSnapshot: { status: 'PROPOSED' }, afterSnapshot: { status: 'APPROVED' } })
  })
  it('幂等键跨操作者、上下文或请求内容冲突', async () => {
    mock.evaluation.mockResolvedValue({ evaluatorUserId: 1, problemId: 100, assignmentId: 50, evidenceSnapshot: {} })
    await expect(proposeContextualLearningTag(actor(), proposal())).rejects.toMatchObject({ code: 'TAG_IDEMPOTENCY_CONFLICT' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('完全相同请求重试不再写入', async () => {
    await proposeContextualLearningTag(actor(), proposal())
    const created = mock.record.mock.calls[0][0].data
    mock.evaluation.mockResolvedValue({ ...created, assignmentId: 50 })
    mock.create.mockClear(); mock.record.mockClear()
    await proposeContextualLearningTag(actor(), proposal())
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), evidence: { learningGoal: '不同目标' } })).rejects.toMatchObject({ code: 'TAG_IDEMPOTENCY_CONFLICT' })
  })
  it('评价历史必须管理权并精确匹配上下文', async () => {
    await listContextualLearningTagHistory(actor(), scope)
    expect(mock.history.mock.calls[0][0].where).toMatchObject({ problemId: 100, problemListEntryId: 'entry-a', trainingRoundId: null, solutionVersionId: null })
    mock.permission.mockResolvedValue('view')
    await expect(listContextualLearningTagHistory(actor(), scope)).rejects.toMatchObject({ statusCode: 403 })
  })
})
describe('真实Express路由、契约与模拟身份/持久层', () => {
  it('不可见题解版本由上下文路由返回404而非500', async () => {
    mock.solution.mockRejectedValue(new SolutionDomainError(404, 'SOLUTION_VERSION_NOT_FOUND', '题解版本不存在'))
    const response = await request(app).post('/api/contextual-learning-tags/read').send({ scope: solution })
    expect(response.status).toBe(404); expect(response.body.code).toBe('TAG_CONTEXT_NOT_FOUND')
    expect(mock.rows).not.toHaveBeenCalled()
  })
})
describe('题库L筛选必须显式选择可读教学上下文', () => {
  it.each([{}, { problemListId: 9, trainingRoundId: 30 }, { problemListId: 0 }, { trainingRoundId: 2147483648 }, { solutionVersionId: 40 }])('非法或缺失上下文%j返回422，不静默空结果', async input => {
    await expect(buildLearningTagFilterWhere(actor(), input)).rejects.toMatchObject({ code: 'LEARNING_FILTER_CONTEXT_REQUIRED', statusCode: 422 })
    expect(mock.entries).not.toHaveBeenCalled(); expect(mock.sessionProblems).not.toHaveBeenCalled()
  })
  it('题单仅查看成员也可按该题单筛选，不再要求单个problemId', async () => {
    mock.permission.mockResolvedValue('view')
    const where = await buildLearningTagFilterWhere(actor(), { problemListId: 9 })
    expect(where).toEqual({ status: 'APPROVED', Tag: { dimension: 'L', status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } }, OR: [
      { problemId: 100, problemListEntryId: 'entry-a', solutionVersionId: null, trainingRoundId: null, scopeKey: 'list:entry-a' },
      { problemId: 101, problemListEntryId: 'entry-b', solutionVersionId: null, trainingRoundId: null, scopeKey: 'list:entry-b' },
    ] })
    expect(mock.entries.mock.calls[0][0].where).toMatchObject({ ProblemListSection: { problemListId: 9 }, Problem: { status: 'published', OR: [{ libraryScope: 'platform' }, { libraryScope: 'school', organizationId: 7 }] } })
  })
  it('未分享私有题单返回404，不能枚举条目或用标签试探', async () => {
    mock.permission.mockResolvedValue(null)
    await expect(buildLearningTagFilterWhere(actor(), { problemListId: 9 })).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.entries).not.toHaveBeenCalled()
  })
  it('个人题单查询不包含任何学校题', async () => {
    Object.assign(mock.user, { workspaceMode: 'personal', organizationId: undefined }); mock.list.mockResolvedValue({ scope: 'personal', organizationId: null })
    await buildLearningTagFilterWhere(actor(), { problemListId: 9 })
    expect(mock.entries.mock.calls[0][0].where.Problem.OR).toEqual([{ libraryScope: 'platform' }])
  })
  it('只有已授权且为空的题单可以合法返回空条件', async () => {
    mock.entries.mockResolvedValue([])
    expect(await buildLearningTagFilterWhere(actor(), { problemListId: 9 })).toMatchObject({ status: 'APPROVED', OR: [] })
  })
  it('训练参与者只包含自己确认分组的当前题目及历史题目授权', async () => {
    mock.member.mockResolvedValue({ id: 'confirmed' })
    const where = await buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })
    expect(where.OR).toEqual([{ problemId: 100, trainingRoundId: 30, problemListEntryId: null, solutionVersionId: null, scopeKey: 'training:30' }])
    expect(mock.sessionProblems.mock.calls[0][0].where).toEqual({ sessionId: 20, OR: [
      { Assignments: { some: { roundId: 30, active: true, Group: { status: 'active', Members: { some: { roundId: 30, participantId: 22, status: 'confirmed' } } } } } },
      { StageProblemAccess: { some: { roundId: 30, participantId: 22 } } },
    ] })
  })
  it('只有训练参与资格不能筛其他阶段，未开始/撤权/跨组织同样拒绝', async () => {
    await expect(buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })).rejects.toMatchObject({ statusCode: 404 })
    mock.grant.mockResolvedValue({ id: 'history' }); mock.participant.mockResolvedValue({ id: 22, status: 'active', accessRevokedAt: now })
    await expect(buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })).rejects.toMatchObject({ statusCode: 404 })
    mock.participant.mockResolvedValue({ id: 22, status: 'active', accessRevokedAt: null }); mock.round.mockResolvedValue({ id: 30, lifecycle: 'PENDING', Session: { id: 20, organizationId: 7, createdBy: '1' } })
    await expect(buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })).rejects.toMatchObject({ statusCode: 404 })
    Object.assign(mock.user, { organizationId: 8 })
    await expect(buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })).rejects.toMatchObject({ statusCode: 404 })
    expect(mock.sessionProblems).not.toHaveBeenCalled()
  })
  it('实际训练管理者可筛该阶段全部有效题，不含其他阶段', async () => {
    mock.organization.mockResolvedValue(true)
    await buildLearningTagFilterWhere(actor(), { trainingRoundId: 30 })
    expect(mock.sessionProblems.mock.calls[0][0].where).toEqual({ sessionId: 20, Assignments: { some: { roundId: 30, active: true, Group: { status: 'active' } } } })
  })
})
describe('真实Express路由其余契约检查', () => {
  it('未认证请求401，严格契约拒绝客户端伪造上下文字段', async () => {
    mock.authenticated = false
    expect((await request(app).post('/api/contextual-learning-tags/read').send({ scope })).status).toBe(401)
    mock.authenticated = true
    expect((await request(app).post('/api/contextual-learning-tags/proposals').send({ ...proposal(), proposedBy: 9 })).status).toBe(422)
    expect(ProblemTagScopeSchema.safeParse({ ...scope, solutionVersionId: 40 }).success).toBe(false)
  })
  it('管理者可通过业务API提交L，并返回完整关联契约', async () => {
    const response = await request(app).post('/api/contextual-learning-tags/proposals').send(proposal())
    expect(response.status).toBe(201)
    expect(response.body.data).toMatchObject({ id: 50, proposedBy: 2, problemListEntryId: 'entry-a', solutionVersionId: null })
  })
  it('可见成员GET语义的read请求只有已审核摘要，审核403', async () => {
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...row(), status: 'APPROVED' }])
    const response = await request(app).post('/api/contextual-learning-tags/read').send({ scope })
    expect(response.status).toBe(200); expect(response.body.data.candidates).toEqual([])
    expect(response.body.data.tags[0]).not.toHaveProperty('evidence')
    expect((await request(app).post('/api/contextual-learning-tags/reviews').send(review())).status).toBe(403)
  })
  it('API成功审核与自审失败均使用安全响应', async () => {
    mock.current.mockResolvedValue({ ...row(), status: 'APPROVED', reviewedBy: 2, reviewedAt: now })
    expect((await request(app).post('/api/contextual-learning-tags/reviews').send(review())).status).toBe(200)
    mock.row.mockResolvedValue({ ...row(), proposedBy: 2 })
    const response = await request(app).post('/api/contextual-learning-tags/reviews').send(review())
    expect(response.status).toBe(403); expect(response.body.code).toBe('TAG_SELF_REVIEW_FORBIDDEN')
  })
})
