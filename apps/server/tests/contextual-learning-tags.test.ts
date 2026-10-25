import { beforeEach, describe, expect, it, vi } from 'vitest'
import express, { type NextFunction, type Request, type Response } from 'express'
import request from 'supertest'
import { ContextTagProposalSchema, ContextTagReviewSchema, ProblemTagScopeSchema } from '@oi-manager/contracts'
import { sendContractError } from '../src/lib/api-contract'

const mock = vi.hoisted(() => ({
  user: { userId: 2, accountRole: 'user', username: 'viewer', workspaceMode: 'work', organizationId: 7 }, authenticated: true,
  entry: vi.fn(), list: vi.fn(), permission: vi.fn(), round: vi.fn(), sessionProblem: vi.fn(), roundAssignment: vi.fn(),
  entries: vi.fn(), sessionProblems: vi.fn(),
  capability: vi.fn(),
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
vi.mock('../src/modules/problem/problem-contributor-access', () => ({ requireProblemCapability: mock.capability,
  ProblemContributorAccessError: class extends Error { constructor(public statusCode: number, public code: string, message: string) { super(message) } },
}))
import { ProblemContributorAccessError } from '../src/modules/problem/problem-contributor-access'
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: mock.modify }))
import { buildLearningTagFilterWhere, buildLearningTagVisibilityWhere, requireProblemTagScopeAccess } from '../src/modules/problem/contextual-learning-tags.access'
import { readContextualLearningTags, proposeContextualLearningTag, reviewContextualLearningTag, listContextualLearningTagHistory, setContextTeachingTag } from '../src/modules/problem/contextual-learning-tags.service'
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
  mock.solutionVersion.mockResolvedValue({ id: 40, solutionId: 41, Solution: { authorUserId: 2, Problem: { id: 100 } } }); mock.solution.mockResolvedValue({}); mock.modify.mockReturnValue(false)
  mock.capability.mockRejectedValue(new ProblemContributorAccessError(403, 'PROBLEM_CAPABILITY_REQUIRED', '无贡献授权'))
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
const learningRow = row
const learningTag = tag
const learningScope = scope
describe('候选、评价与读取不变量', () => {
  // 公共知识继续独立审核；教学用途另测直接设置。
  const scope = solution
  const tag = () => ({ ...learningTag(), code: 'K.STATE', name: '状态设计', dimension: 'K' })
  const row = () => ({ ...learningRow(), solutionVersionId: 40, problemListEntryId: null, scopeKey: 'solution:40', Tag: tag(), evidence: { solution: '当前题解的状态设计依据' } })
  const proposal = () => ContextTagProposalSchema.parse({ scope, tagId: 10, evidence: row().evidence, idempotencyKey: 'test-proposal-unique' })
  const review = () => ContextTagReviewSchema.parse({ scope, assignmentId: 50, expectedUpdatedAt: now.toISOString(), decision: 'APPROVED', checklist: { dimensionCorrect: true, definitionMatches: true, evidenceSufficient: true, noDuplicate: true, noDifficultyLeak: true, notAlternativeRequired: true }, reason: '证据充分', idempotencyKey: 'test-review-unique' })
  beforeEach(() => {
    mock.modify.mockReturnValue(true); mock.tag.mockResolvedValue(tag()); mock.rows.mockResolvedValue([row()])
    mock.row.mockResolvedValue(row()); mock.current.mockResolvedValue(row()); mock.create.mockResolvedValue({ ...row(), proposedBy: 2 })
  })
  const solutionRow = (id: number, proposedBy: number, status = 'PROPOSED') => ({ ...row(), id, proposedBy, status, solutionVersionId: 40, problemListEntryId: null, scopeKey: 'solution:40', Tag: { ...tag(), dimension: 'K' }, evidence: { solution: '本人题解版本证据' } })
  it.each(['author', 'contributor'])('非管理%s只读取已审核摘要及本人候选，不能泄露他人未审证据', async mode => {
    mock.modify.mockReturnValue(false)
    if (mode === 'contributor') {
      mock.solutionVersion.mockResolvedValue({ id: 40, solutionId: 41, Solution: { authorUserId: 1, Problem: { id: 100 } } })
      mock.capability.mockResolvedValue({ grant: { preset: 'asset_contributor' } })
    }
    const own = { ...solutionRow(51, 2), reviewedAt: now, reviewedBy: 3 }
    mock.rows.mockResolvedValue([own, solutionRow(52, 1), solutionRow(53, 1, 'APPROVED'), solutionRow(54, 2, 'APPROVED')])
    const result = await readContextualLearningTags(actor(), solution)
    expect(result).toMatchObject({ canManage: false, canPropose: true })
    expect(result.candidates.map(candidate => candidate.id)).toEqual([51])
    expect(result.tags.map(tag => tag.id)).toEqual([53, 54])
    expect(result.tags.every(tag => !('evidence' in tag))).toBe(true)
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ solutionVersionId: 40, problemListEntryId: null, trainingRoundId: null, scopeKey: 'solution:40', OR: [{ status: 'APPROVED' }, { proposedBy: 2 }] })
  })
  it('无提案权的普通题解读者仍只有已审核标签，不能读本人旧候选', async () => {
    mock.modify.mockReturnValue(false)
    mock.solutionVersion.mockResolvedValue({ id: 40, solutionId: 41, Solution: { authorUserId: 1, Problem: { id: 100 } } })
    mock.rows.mockResolvedValue([solutionRow(51, 2), solutionRow(52, 1), solutionRow(53, 1, 'APPROVED')])
    const result = await readContextualLearningTags(actor(), solution)
    expect(result.canPropose).toBe(false); expect(result.candidates).toEqual([])
    expect(result.tags.map(tag => tag.id)).toEqual([53])
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ status: 'APPROVED' })
  })
  it('作者可从read取得退回候选版本令牌并安全修订，但不能审核或读取完整历史', async () => {
    mock.modify.mockReturnValue(false)
    const own = { ...solutionRow(51, 2), reviewedAt: now, reviewedBy: 3 }
    mock.rows.mockResolvedValue([own]); mock.unique.mockResolvedValue(own)
    mock.tag.mockResolvedValue({ ...tag(), dimension: 'K' })
    const read = await readContextualLearningTags(actor(), solution)
    await proposeContextualLearningTag(actor(), { ...proposal(), scope: solution, expectedUpdatedAt: read.candidates[0].updatedAt.toISOString(), evidence: { solution: '修订后的完整证据' } })
    expect(mock.update.mock.calls[0][0].data).toMatchObject({ reviewedAt: null, reviewedBy: null, status: 'PROPOSED' })
    expect(mock.record).toHaveBeenCalledOnce()
    await expect(reviewContextualLearningTag(actor(), { ...review(), scope: solution })).rejects.toMatchObject({ statusCode: 403 })
    await expect(listContextualLearningTagHistory(actor(), solution)).rejects.toMatchObject({ statusCode: 403 })
    expect(mock.history).not.toHaveBeenCalled()
  })
  it('题解read业务路由只发出本人候选，保留客户端修订所需updatedAt', async () => {
    mock.modify.mockReturnValue(false)
    mock.rows.mockResolvedValue([solutionRow(51, 2), solutionRow(52, 1)])
    const response = await request(app).post('/api/contextual-learning-tags/read').send({ scope: solution })
    expect(response.status).toBe(200)
    expect(response.body.data.candidates.map((candidate: { id: number }) => candidate.id)).toEqual([51])
    expect(response.body.data.candidates[0].updatedAt).toBe(now.toISOString())
  })
  const definitionSnapshot = () => ({ id: 10, code: 'K.STATE', name: '状态设计', dimension: 'K', definition: '用于专项训练巩固知识', inclusionCriteria: '训练目标明确且对应知识', exclusionCriteria: '不以用途推断题目难度', taxonomyId: 1 })
  it('新建候选冻结完整标签定义，不能只存可变字典ID', async () => {
    await proposeContextualLearningTag(actor(), proposal())
    const audit = mock.record.mock.calls[0][0].data
    expect(audit.afterSnapshot.tagDefinition).toEqual(definitionSnapshot())
    expect(audit.beforeSnapshot).not.toHaveProperty('tagDefinition')
  })
  it('候选修订的before和after均冻结定义，并保留原关联状态', async () => {
    mock.unique.mockResolvedValue({ ...row(), proposedBy: 2, reviewedBy: 3, reviewedAt: now })
    await proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt: now.toISOString() })
    const audit = mock.record.mock.calls[0][0].data
    expect(audit.beforeSnapshot.tagDefinition).toEqual(definitionSnapshot())
    expect(audit.afterSnapshot.tagDefinition).toEqual(definitionSnapshot())
    expect(audit.beforeSnapshot.reviewedBy).toBe(3)
    expect(mock.unique.mock.calls[0][0].include).toEqual({ Tag: true })
  })
  it('审核前后快照按值保存，后续字典改名、改定义或改准则不能改写历史', async () => {
    const before = row(); const after = { ...row(), status: 'APPROVED', reviewedBy: 2, reviewedAt: now }
    mock.row.mockResolvedValue(before); mock.current.mockResolvedValue(after)
    await reviewContextualLearningTag(actor(), review())
    const audit = mock.record.mock.calls[0][0].data
    before.Tag.name = '后续改名'; after.Tag.definition = '后续定义'
    before.Tag.inclusionCriteria = '后续纳入准则'; after.Tag.exclusionCriteria = '后续排除准则'
    expect(audit.beforeSnapshot.tagDefinition).toEqual(definitionSnapshot())
    expect(audit.afterSnapshot.tagDefinition).toEqual(definitionSnapshot())
    expect(audit.beforeSnapshot.status).toBe('PROPOSED'); expect(audit.afterSnapshot.status).toBe('APPROVED')
  })
  const requiredCandidate = () => ({ ...row(), solutionVersionId: 40, problemListEntryId: null, scopeKey: 'solution:40', role: 'REQUIRED', Tag: { ...tag(), dimension: 'K' }, evidence: { solution: '当前主解版本直接依赖的知识' } })
  it('必需知识提案锁住关联题解并只接受当前发布主解或推荐版本', async () => {
    mock.tag.mockResolvedValue({ ...tag(), dimension: 'K' })
    await proposeContextualLearningTag(actor(), { ...proposal(), scope: solution, role: 'REQUIRED', evidence: { solution: '题解版本依据' } })
    expect(mock.solutionVersion.mock.calls.at(-1)?.[0]).toEqual({ where: { id: 40, status: 'PUBLISHED', Solution: { problemId: 100, status: 'PUBLISHED', currentVersionId: 40, OR: [{ primary: true }, { recommended: true }] } }, select: { id: true } })
    expect(mock.lock.mock.calls.at(-1)?.[0].join('')).toContain('FOR SHARE OF s, v')
  })
  it.each([
    { name: '未推荐的替代解', status: 'PUBLISHED', primary: false, recommended: false, currentVersionId: 40 },
    { name: '已SUPERSEDED版本', status: 'SUPERSEDED', primary: true, recommended: false, currentVersionId: 40 },
    { name: '已撤回版本', status: 'RETRACTED', primary: true, recommended: false, currentVersionId: 40 },
    { name: '主解已发布新版本', status: 'PUBLISHED', primary: true, recommended: false, currentVersionId: 41 },
  ])('$name不能在审核时采纳为REQUIRED', async version => {
    mock.modify.mockReturnValue(true); mock.row.mockResolvedValue(requiredCandidate())
    mock.solutionVersion.mockImplementation(async query => {
      if (!query.select) return { id: 40, solutionId: 41, Solution: { Problem: { id: 100 } } }
      const required = query.where.Solution
      const eligible = version.status === query.where.status && version.currentVersionId === required.currentVersionId &&
        required.OR.some((item: { primary?: boolean; recommended?: boolean }) =>
          item.primary === true ? version.primary : item.recommended === true && version.recommended)
      return eligible ? { id: 40 } : null
    })
    await expect(reviewContextualLearningTag(actor(), { ...review(), scope: solution })).rejects.toMatchObject({ code: 'REQUIRED_SOLUTION_NOT_ELIGIBLE', statusCode: 422 })
    expect(mock.update).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it.each(['primary', 'recommended'])('合格%s题解的REQUIRED可以由非作者审核并追加记录', async flag => {
    mock.modify.mockReturnValue(true); mock.row.mockResolvedValue(requiredCandidate())
    mock.solutionVersion.mockImplementation(async query => {
      if (!query.select) return { id: 40, solutionId: 41, Solution: { Problem: { id: 100 } } }
      return query.where.status === 'PUBLISHED' && query.where.Solution.currentVersionId === 40 &&
        query.where.Solution.OR.some((item: Record<string, unknown>) => item[flag] === true) ? { id: 40 } : null
    })
    await reviewContextualLearningTag(actor(), { ...review(), scope: solution })
    expect(mock.solutionVersion.mock.calls.at(-1)?.[0].where.Solution).toMatchObject({ status: 'PUBLISHED', currentVersionId: 40, OR: [{ primary: true }, { recommended: true }] })
    expect(mock.update).toHaveBeenCalledOnce(); expect(mock.record).toHaveBeenCalledOnce()
  })
  it('已失去主解资格的旧REQUIRED仍可拒绝或退回，不会被资格检查卡住', async () => {
    mock.modify.mockReturnValue(true); mock.row.mockResolvedValue(requiredCandidate())
    await reviewContextualLearningTag(actor(), { ...review(), scope: solution, decision: 'REQUEST_CHANGES' })
    expect(mock.solutionVersion.mock.calls.every(call => !call[0].select)).toBe(true)
    expect(mock.record.mock.calls[0][0].data.decision).toBe('REQUEST_CHANGES')
  })
  it('无资格的REQUIRED提案不能入库', async () => {
    mock.tag.mockResolvedValue({ ...tag(), dimension: 'K' })
    mock.solutionVersion.mockImplementation(async (query: { select?: unknown }) => query.select ? null : { id: 40, solutionId: 41, Solution: { authorUserId: 2, Problem: { id: 100 } } })
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), scope: solution, role: 'REQUIRED', evidence: { solution: '替代解依据' } })).rejects.toMatchObject({ code: 'REQUIRED_SOLUTION_NOT_ELIGIBLE' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('已有候选修订缺少或使用旧页面令牌均409，不覆盖退回记录', async () => {
    const changed = new Date(now.getTime() + 100)
    mock.unique.mockResolvedValue({ ...row(), proposedBy: 2, reviewedAt: changed, reviewedBy: 3, updatedAt: changed })
    for (const expectedUpdatedAt of [undefined, now.toISOString()]) {
      await expect(proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED', statusCode: 409 })
    }
    expect(mock.update).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('带修订令牌但候选已不存在时不能意外新建', async () => {
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt: now.toISOString() })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('退回后旧审核页失败，新令牌也不能跳过作者修订直接采纳', async () => {
    await reviewContextualLearningTag(actor(), { ...review(), decision: 'REQUEST_CHANGES' })
    const change = mock.update.mock.calls[0][0].data
    expect(change.status).toBe('PROPOSED'); expect(change.updatedAt.getTime()).toBeGreaterThan(now.getTime())
    mock.row.mockResolvedValue({ ...row(), ...change })
    await expect(reviewContextualLearningTag(actor(), review())).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED' })
    await expect(reviewContextualLearningTag(actor(), { ...review(), expectedUpdatedAt: change.updatedAt.toISOString() })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_REQUIRES_RESUBMISSION' })
    expect(mock.update).toHaveBeenCalledOnce(); expect(mock.record).toHaveBeenCalledOnce()
  })
  it('作者携最新退回令牌修订时清除审核标记并追加不可变记录', async () => {
    mock.unique.mockResolvedValue({ ...row(), proposedBy: 2, reviewedAt: now, reviewedBy: 3 })
    await proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt: now.toISOString() })
    expect(mock.update.mock.calls[0][0].data).toMatchObject({ status: 'PROPOSED', reviewedAt: null, reviewedBy: null })
    expect(mock.update.mock.calls[0][0].data.updatedAt.getTime()).toBeGreaterThan(now.getTime())
    expect(mock.record.mock.calls[0][0].data.beforeSnapshot).toMatchObject({ reviewedBy: 3, reviewedAt: now.toISOString() })
  })
  it('即使时钟同毫秒或回退，修订令牌仍严格前进', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now.getTime() - 1000)
    try {
      mock.unique.mockResolvedValue({ ...row(), proposedBy: 2 })
      await proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt: now.toISOString() })
      expect(mock.update.mock.calls[0][0].data.updatedAt.getTime()).toBe(now.getTime() + 1)
    } finally { clock.mockRestore() }
  })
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
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...learningRow(), status: 'APPROVED', evidence: null }])
    expect((await readContextualLearningTags(actor(), learningScope)).tags).toEqual([{ id: 50, tagId: 10, name: '专项巩固', dimension: 'L', teacherSet: false }])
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
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...learningRow(), status: 'APPROVED' }])
    const result = await readContextualLearningTags(actor(), learningScope)
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ status: 'APPROVED', problemListEntryId: 'entry-a', solutionVersionId: null, trainingRoundId: null, Tag: { dimension: { in: ['L'] } } })
    expect(result).toEqual({ canManage: false, canPropose: false, tags: [{ id: 50, tagId: 10, name: '专项巩固', dimension: 'L', teacherSet: false, learningGoal: '熟练识别状态与转移' }], candidates: [] })
  })
  it('题解只查询当前指定版本的T/K/P，不读全局或其他版本', async () => {
    await readContextualLearningTags(actor(), solution)
    expect(mock.rows.mock.calls[0][0].where).toMatchObject({ problemId: 100, solutionVersionId: 40, scopeKey: 'solution:40', problemListEntryId: null, trainingRoundId: null, Tag: { dimension: { in: ['T', 'K', 'P'] } } })
  })
  it('L写入不调用题目管理/贡献权限，创建与评价同事务', async () => {
    mock.tag.mockResolvedValue(learningTag()); mock.create.mockResolvedValue({ ...learningRow(), proposedBy: 2, source: 'TEACHER_SET', status: 'APPROVED' })
    await setContextTeachingTag(actor(), { ...proposal(), scope: learningScope, action: 'set', evidence: learningRow().evidence })
    expect(mock.modify).not.toHaveBeenCalled(); expect(mock.transaction).toHaveBeenCalledOnce()
    expect(mock.create.mock.calls[0][0].data).toMatchObject({ problemId: 100, scopeKey: 'list:entry-a', problemListEntryId: 'entry-a', solutionVersionId: null, trainingRoundId: null, proposedBy: 2, status: 'APPROVED', source: 'TEACHER_SET', reviewedBy: null, reviewedAt: null })
    expect(mock.record.mock.calls[0][0].data).toMatchObject({ decision: 'SET', evaluatorRole: 'teaching_editor', evaluatorUserId: 2, problemListEntryId: 'entry-a', afterSnapshot: { status: 'APPROVED' }, evidenceSnapshot: { learningGoal: '熟练识别状态与转移' } })
    expect(mock.lock).toHaveBeenCalledTimes(2)
  })
  it('缺训练目标拒绝且不写候选', async () => {
    mock.tag.mockResolvedValue(learningTag())
    await expect(setContextTeachingTag(actor(), { ...proposal(), scope: learningScope, action: 'set', evidence: {} })).rejects.toMatchObject({ code: 'LEARNING_GOAL_REQUIRED' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('普通可见成员不能提交L', async () => {
    mock.permission.mockResolvedValue('view')
    await expect(setContextTeachingTag(actor(), { ...proposal(), scope: learningScope, action: 'set', evidence: learningRow().evidence })).rejects.toMatchObject({ statusCode: 403 })
    expect(mock.transaction).not.toHaveBeenCalled()
  })
  it('自己的修订CAS后追加记录；不能覆盖已通过或他人候选', async () => {
    mock.unique.mockResolvedValue({ ...row(), proposedBy: 2 })
    await proposeContextualLearningTag(actor(), { ...proposal(), expectedUpdatedAt: now.toISOString() })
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
    expect(mock.row.mock.calls[1][0].where).toMatchObject({ id: 50, problemListEntryId: null, trainingRoundId: null, solutionVersionId: 40 })
  })
  it('公共审核检查不能绕过，L不再经过独立审核路径', async () => {
    await expect(reviewContextualLearningTag(actor(), { ...review(), checklist: { ...review().checklist, notAlternativeRequired: false } })).rejects.toMatchObject({ code: 'TAG_CHECKLIST_FAILED' })
    await expect(reviewContextualLearningTag(actor(), { ...review(), scope: learningScope })).rejects.toMatchObject({ code: 'TEACHING_SETTING_REQUIRED' })
    expect(mock.record).not.toHaveBeenCalled()
  })
  it('过期审核页面不能审核新证据', async () => {
    await expect(reviewContextualLearningTag(actor(), { ...review(), expectedUpdatedAt: new Date(0).toISOString() })).rejects.toMatchObject({ code: 'TAG_CANDIDATE_CHANGED' })
    expect(mock.update).not.toHaveBeenCalled()
  })
  it('审核写入条件状态与完整不可变快照', async () => {
    mock.current.mockResolvedValue({ ...row(), status: 'APPROVED', reviewedBy: 2, reviewedAt: now })
    await reviewContextualLearningTag(actor(), review())
    expect(mock.update.mock.calls[0][0].where).toEqual({ id: 50, updatedAt: now, status: 'PROPOSED', reviewedAt: null, reviewedBy: null })
    expect(mock.record.mock.calls[0][0].data).toMatchObject({ assignmentId: 50, evaluatorUserId: 2, decision: 'APPROVED', checklist: { notAlternativeRequired: true }, beforeSnapshot: { status: 'PROPOSED' }, afterSnapshot: { status: 'APPROVED' } })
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
    await expect(proposeContextualLearningTag(actor(), { ...proposal(), evidence: { solution: '不同题解证据' } })).rejects.toMatchObject({ code: 'TAG_IDEMPOTENCY_CONFLICT' })
  })
  it('评价历史必须管理权并精确匹配上下文', async () => {
    await listContextualLearningTagHistory(actor(), scope)
    expect(mock.history.mock.calls[0][0].where).toMatchObject({ problemId: 100, problemListEntryId: null, trainingRoundId: null, solutionVersionId: 40 })
    mock.modify.mockReturnValue(false)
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
  const visibleVersion = (authorUserId = 1) => ({ id: 40, solutionId: 41, Solution: { authorUserId, Problem: { id: 100 } } })
  const solutionProposal = () => ({ ...proposal(), scope: solution, evidence: { solution: '当前版本证据' } })
  it('普通题解读者canPropose=false，API拒绝写候选而非仅隐藏按钮', async () => {
    mock.solutionVersion.mockResolvedValue(visibleVersion()); mock.rows.mockResolvedValue([])
    expect(await readContextualLearningTags(actor(), solution)).toMatchObject({ canManage: false, canPropose: false, candidates: [] })
    await expect(proposeContextualLearningTag(actor(), solutionProposal())).rejects.toMatchObject({ code: 'TAG_PROPOSER_REQUIRED', statusCode: 403 })
    expect(mock.transaction).not.toHaveBeenCalled(); expect(mock.create).not.toHaveBeenCalled()
    expect(mock.capability).toHaveBeenCalledWith(actor(), '100', 'tag.propose')
  })
  it('题解作者无需全局贡献授权即可提案，但不能因此审核', async () => {
    mock.solutionVersion.mockResolvedValue(visibleVersion(2)); mock.tag.mockResolvedValue({ ...tag(), dimension: 'T' })
    expect(await readContextualLearningTags(actor(), solution)).toMatchObject({ canManage: false, canPropose: true })
    await proposeContextualLearningTag(actor(), solutionProposal())
    expect(mock.create).toHaveBeenCalledOnce(); expect(mock.capability).not.toHaveBeenCalled()
    await expect(reviewContextualLearningTag(actor(), { ...review(), scope: solution })).rejects.toMatchObject({ statusCode: 403 })
  })
  it('tag.propose授权贡献者可以提案；管理者不额外要求贡献授权', async () => {
    mock.solutionVersion.mockResolvedValue(visibleVersion()); mock.tag.mockResolvedValue({ ...tag(), dimension: 'T' }); mock.capability.mockResolvedValue({ grant: { preset: 'asset_contributor' } })
    await proposeContextualLearningTag(actor(), solutionProposal())
    expect(mock.capability).toHaveBeenCalledWith(actor(), '100', 'tag.propose')
    mock.capability.mockClear(); mock.modify.mockReturnValue(true)
    expect(await readContextualLearningTags(actor(), solution)).toMatchObject({ canManage: true, canPropose: true })
    expect(mock.capability).not.toHaveBeenCalled()
  })
  it('过期、撤销或组织成员失效的grant不能提案，授权基础设施错误不能吞成无权', async () => {
    mock.solutionVersion.mockResolvedValue(visibleVersion())
    for (const code of ['PROBLEM_CAPABILITY_REQUIRED', 'CONTRIBUTOR_ORGANIZATION_REQUIRED']) {
      mock.capability.mockRejectedValue(new ProblemContributorAccessError(403, code, '授权无效'))
      await expect(proposeContextualLearningTag(actor(), solutionProposal())).rejects.toMatchObject({ code: 'TAG_PROPOSER_REQUIRED' })
    }
    mock.capability.mockRejectedValue(new Error('db unavailable'))
    await expect(readContextualLearningTags(actor(), solution)).rejects.toThrow('db unavailable')
    expect(mock.create).not.toHaveBeenCalled()
  })
  it('事务内再次检查提案权，读后授权被撤销不能写入', async () => {
    mock.solutionVersion.mockResolvedValue(visibleVersion())
    mock.capability.mockResolvedValueOnce({ grant: {} }).mockRejectedValue(new ProblemContributorAccessError(403, 'PROBLEM_CAPABILITY_REQUIRED', '已撤销'))
    await expect(proposeContextualLearningTag(actor(), solutionProposal())).rejects.toMatchObject({ code: 'TAG_PROPOSER_REQUIRED' })
    expect(mock.create).not.toHaveBeenCalled(); expect(mock.record).not.toHaveBeenCalled()
  })
  it('L的提交权只随题单管理权，不查询problem grant', async () => {
    expect(await readContextualLearningTags(actor(), scope)).toMatchObject({ canManage: true, canPropose: true })
    mock.permission.mockResolvedValue('view')
    expect(await readContextualLearningTags(actor(), scope)).toMatchObject({ canManage: false, canPropose: false })
    expect(mock.capability).not.toHaveBeenCalled()
  })
  it('未认证请求401，严格契约拒绝客户端伪造上下文字段', async () => {
    mock.authenticated = false
    expect((await request(app).post('/api/contextual-learning-tags/read').send({ scope })).status).toBe(401)
    mock.authenticated = true
    expect((await request(app).post('/api/contextual-learning-tags/proposals').send({ ...proposal(), proposedBy: 9 })).status).toBe(422)
    expect(ProblemTagScopeSchema.safeParse({ ...scope, solutionVersionId: 40 }).success).toBe(false)
  })
  it('管理者可通过业务API直接设置L，不伪造独立审核', async () => {
    mock.create.mockResolvedValue({ ...row(), proposedBy: 2, status: 'APPROVED', source: 'TEACHER_SET' })
    const response = await request(app).post('/api/contextual-learning-tags/teaching-settings').send({ ...proposal(), action: 'set' })
    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({ id: 50, proposedBy: 2, problemListEntryId: 'entry-a', solutionVersionId: null })
  })
  it('可见成员GET语义的read请求只有已审核摘要，审核403', async () => {
    mock.permission.mockResolvedValue('view'); mock.rows.mockResolvedValue([{ ...row(), status: 'APPROVED' }])
    const response = await request(app).post('/api/contextual-learning-tags/read').send({ scope })
    expect(response.status).toBe(200); expect(response.body.data.candidates).toEqual([])
    expect(response.body.data.tags[0]).not.toHaveProperty('evidence')
    expect((await request(app).post('/api/contextual-learning-tags/teaching-settings').send({ ...proposal(), action: 'set' })).status).toBe(403)
  })
  it('API公共题解成功审核与自审失败均使用安全响应', async () => {
    mock.modify.mockReturnValue(true)
    const knowledge = { ...row(), Tag: { ...tag(), dimension: 'K' }, evidence: { solution: '本人题解依据' }, problemListEntryId: null, solutionVersionId: 40, scopeKey: 'solution:40' }
    const input = { ...review(), scope: solution }
    mock.row.mockResolvedValue(knowledge)
    mock.current.mockResolvedValue({ ...knowledge, status: 'APPROVED', reviewedBy: 2, reviewedAt: now })
    expect((await request(app).post('/api/contextual-learning-tags/reviews').send(input)).status).toBe(200)
    mock.row.mockResolvedValue({ ...knowledge, proposedBy: 2 })
    const response = await request(app).post('/api/contextual-learning-tags/reviews').send(input)
    expect(response.status).toBe(403); expect(response.body.code).toBe('TAG_SELF_REVIEW_FORBIDDEN')
  })
})
