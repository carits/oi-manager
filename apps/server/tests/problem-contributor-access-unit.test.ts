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
describe('贡献授权实际可用边界（受邀协作者授权已下线）', () => {
  it.each(['data_contributor', 'asset_contributor'])('历史 %s 授权不再赋予未公开草稿访问权', async preset => {
    db.grant.mockResolvedValue({ ...grant(), preset })
    await expect(requireProblemCapability(user, '8', 'problem.view.contributor')).rejects.toMatchObject({ statusCode: 404 })
  })
  it('已发布且启用高级能力的可见题目允许普通用户提交数据贡献，但禁止程序与资产管理', async () => {
    db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', organizationId: null, ownerId: 1, visibility: 'public', dataContributionEnabled: true })
    db.view.mockReturnValue(true)
    await expect(requireProblemCapability(user, '8', 'data.submit')).resolves.toBeTruthy()
    for (const capability of ['program.draft.create', 'program.activate', 'testset.manage', 'program.review.manage'] as const)
      await expect(requireProblemCapability(user, '8', capability)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('已发布但未启用高级能力的题目拒绝普通用户提交数据贡献', async () => {
    db.problem.mockResolvedValue({ id: 8, status: 'published', libraryScope: 'platform', organizationId: null, ownerId: 1, visibility: 'public', dataContributionEnabled: false, ProblemHackConfig: { enabled: false } })
    db.view.mockReturnValue(true)
    await expect(requireProblemCapability(user, '8', 'data.submit')).rejects.toMatchObject({ statusCode: 403 })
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
