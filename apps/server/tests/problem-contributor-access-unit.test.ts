import { beforeEach, describe, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ problem: vi.fn(), grant: vi.fn(), member: vi.fn(), manage: vi.fn(), view: vi.fn(), review: vi.fn(), decide: vi.fn(), current: vi.fn(), lock: vi.fn() }))
vi.mock('../src/prisma', () => {
  const tx = { problem: { findUnique: db.problem }, problemContributorGrant: { findFirst: db.grant }, organizationMembership: { findFirst: db.member },
    problemJudgeProgramReview: { findFirst: db.review, updateMany: db.decide, findUniqueOrThrow: db.current }, $queryRaw: db.lock }
  return { prisma: { ...tx, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } }
})
vi.mock('../src/modules/problem/problem.authorization', () => ({ canModifyProblem: db.manage, canViewProblem: db.view }))
import { resolveProblemContributorAccess, requireProblemCapability, decideProblemJudgeProgramReview } from '../src/modules/problem/problem-contributor-access'
const user = { userId: 2, accountRole: 'user' } as never
const grant = () => ({ id: 1, problemId: 8, userId: 2, status: 'active', preset: 'asset_contributor', expiresAt: null, attributionOrganizationId: null })
beforeEach(() => {
  vi.resetAllMocks()
  db.problem.mockResolvedValue({ id: 8, status: 'draft', libraryScope: 'platform', organizationId: null, ownerId: 1, visibility: 'private', dataContributionEnabled: true })
  db.manage.mockReturnValue(false); db.view.mockReturnValue(false); db.grant.mockResolvedValue(grant()); db.member.mockResolvedValue({ id: 1 })
  db.review.mockResolvedValue({ id: 4, status: 'pending', requestedBy: 3, Version: { compileStatus: 'passed', lifecycleStatus: 'verified' } })
  db.decide.mockResolvedValue({ count: 1 }); db.current.mockResolvedValue({ id: 4, status: 'approved' })
})
describe('草稿定向协作', () => {
  it.each(['data_contributor', 'asset_contributor'])('有效 %s 可读取草稿', async preset => {
    db.grant.mockResolvedValue({ ...grant(), preset })
    expect((await requireProblemCapability(user, '8', 'problem.view.contributor')).grant?.id).toBe(1)
  })
  it('数据贡献者没有程序创建和正式资产管理权限', async () => {
    db.grant.mockResolvedValue({ ...grant(), preset: 'data_contributor' })
    await expect(requireProblemCapability(user, '8', 'data.submit')).resolves.toBeTruthy()
    for (const capability of ['program.draft.create', 'program.activate', 'testset.manage', 'program.review.manage'] as const)
      await expect(requireProblemCapability(user, '8', capability)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('资产贡献者能创建程序但不能激活、审核或修改正式数据', async () => {
    await expect(requireProblemCapability(user, '8', 'program.draft.create')).resolves.toBeTruthy()
    for (const capability of ['program.activate', 'program.review.manage', 'testset.manage'] as const)
      await expect(requireProblemCapability(user, '8', capability)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('未授权草稿即使打开公开贡献开关也不可访问', async () => {
    db.grant.mockResolvedValue(null)
    await expect(requireProblemCapability(user, '8', 'data.submit')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('组织成员关系失效后不能读取草稿', async () => {
    db.grant.mockResolvedValue({ ...grant(), attributionOrganizationId: 7 }); db.member.mockResolvedValue(null)
    await expect(resolveProblemContributorAccess(user, '8')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('归档题不能借历史授权访问', async () => {
    db.problem.mockResolvedValue({ id: 8, status: 'archived' })
    await expect(resolveProblemContributorAccess(user, '8')).rejects.toMatchObject({ statusCode: 404 })
  })
})
describe('程序审核条件更新', () => {
  beforeEach(() => db.manage.mockReturnValue(true))
  it('最终更新包含待审核状态并处于事务中', async () => {
    await decideProblemJudgeProgramReview(user, '8', 4, 'approved', '检查通过')
    expect(db.decide.mock.calls[0][0].where).toEqual({ id: 4, problemId: 8, status: 'pending' })
    expect(db.lock).toHaveBeenCalled()
  })
  it('竞争请求未更新记录时返回冲突，不读取伪成功结果', async () => {
    db.decide.mockResolvedValue({ count: 0 })
    await expect(decideProblemJudgeProgramReview(user, '8', 4, 'rejected', '检查未通过')).rejects.toMatchObject({ statusCode: 409 })
    expect(db.current).not.toHaveBeenCalled()
  })
  it('仍禁止自审和审核未验证程序', async () => {
    db.review.mockResolvedValue({ id: 4, status: 'pending', requestedBy: 2, Version: { compileStatus: 'passed', lifecycleStatus: 'verified' } })
    await expect(decideProblemJudgeProgramReview(user, '8', 4, 'approved', '检查通过')).rejects.toMatchObject({ statusCode: 403 })
    db.review.mockResolvedValue({ id: 4, status: 'pending', requestedBy: 3, Version: { compileStatus: 'failed', lifecycleStatus: 'draft' } })
    await expect(decideProblemJudgeProgramReview(user, '8', 4, 'approved', '检查通过')).rejects.toMatchObject({ statusCode: 409 })
    expect(db.decide).not.toHaveBeenCalled()
  })
})
