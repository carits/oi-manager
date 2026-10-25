import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { generateTokenFromUser } from './helpers/testToken'
import { createProblemContributorGrant, revokeProblemContributorGrant, submitProblemJudgeProgramReview, decideProblemJudgeProgramReview } from '../src/modules/problem/problem-contributor-access'
import { createJudgeProgram, compileJudgeProgramVersion, preflightJudgeProgramVersion, claimJudgeProgramVerificationJob, finalizeJudgeProgramVerificationJob, updateJudgeProgram } from '../src/modules/problem/problem.judge-program.service'
import { getMyContributionTask } from '../src/modules/contribution/application/contribution-task.service'
import { resolveContributionOrganization } from '../src/modules/contribution/application/contribution.service'
import { processContributionRewardDeliveries, revokeContribution } from '../src/modules/contribution/application/contribution-reward.service'

const app = createTestApp()
let owner: Awaited<ReturnType<typeof createTestUser>>
let reviewer: Awaited<ReturnType<typeof createTestUser>>
let contributor: Awaited<ReturnType<typeof createTestUser>>
let problem: Awaited<ReturnType<typeof prisma.problem.create>>
const actor = (value: typeof owner): JwtPayload => ({ userId: value.userId, username: value.user.username, accountRole: value.accountRole })
const request = (value: typeof owner) => createAuthenticatedRequest(app, generateTokenFromUser(value.user))
const reviewPath = (programId: number, versionId: number) => `/api/problems/${problem.id}/judge-programs/${programId}/versions/${versionId}/review`
async function program() {
  return createJudgeProgram({ user: actor(contributor), problemId: String(problem.id), kind: 'standard', name: '并发边界-' + randomUUID(), language: 'cpp17',
    source: 'int main(){}', fixtures: [{ name: '空输入', stdin: '', expectedStdout: '' }] })
}
async function verifiedProgram() {
  const value = await program()
  // 仅为审核事务前置夹具，不代表本测试执行了真实编译和沙箱验证。
  await prisma.problemJudgeProgramVersion.update({ where: { id: value.version.id }, data: { compileStatus: 'passed', lifecycleStatus: 'verified', verifiedAt: new Date() } })
  return value
}
beforeEach(async () => {
  vi.stubEnv('JUDGE_HOME_MODE', 'observe')
  vi.stubEnv('JUDGE_TASK_ADMISSION_MODE', 'observe')
  vi.stubEnv('JUDGE_DATA_MODE', 'legacy_local')
  owner = await createTestUser({ accountRole: 'super_admin' })
  reviewer = await createTestUser({ accountRole: 'platform_admin' })
  contributor = await createTestUser()
  problem = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '贡献边界隔离草稿', visibility: 'private', ownerId: owner.userId } })
  await createProblemContributorGrant({ user: actor(owner), problemId: String(problem.id), targetUserId: contributor.userId, preset: 'asset_contributor' })
})
afterEach(() => vi.unstubAllEnvs())

describe('贡献授权与程序审核真实数据库边界', () => {
  it('同版本并发提交审核只创建一条记录，另一请求返回冲突而非 500', async () => {
    for (let round = 0; round < 3; round++) {
      const item = await verifiedProgram()
      const results = await Promise.all([request(contributor).post(reviewPath(item.program.id, item.version.id)).send({}), request(contributor).post(reviewPath(item.program.id, item.version.id)).send({})])
      expect(results.map(result => result.status).sort()).toEqual([201, 409])
      expect(await prisma.problemJudgeProgramReview.count({ where: { versionId: item.version.id } })).toBe(1)
      expect((await request(contributor).post(reviewPath(item.program.id, item.version.id)).send({})).status).toBe(409)
    }
  })
  it('并发批准与拒绝只有一项成功，失败请求不能覆盖审核意见', async () => {
    for (let round = 0; round < 3; round++) {
      const item = await verifiedProgram()
      const row = await submitProblemJudgeProgramReview(actor(contributor), String(problem.id), String(item.program.id), String(item.version.id))
      const results = await Promise.all([
        request(owner).post(`/api/problems/${problem.id}/judge-program-reviews/${row.id}/approve`).send({ note: '独立维护者确认通过' }),
        request(reviewer).post(`/api/problems/${problem.id}/judge-program-reviews/${row.id}/reject`).send({ note: '另一维护者要求修订' }),
      ])
      expect(results.map(result => result.status).sort()).toEqual([200, 409])
      const winner = results.find(result => result.status === 200)!.body.data
      expect(await prisma.problemJudgeProgramReview.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: winner.status, reviewerId: winner.reviewerId, reviewNote: winner.reviewNote })
      expect(await prisma.contributionEvent.count({ where: { sourceId: String(item.version.id), sourceType: 'judge_program_version' } })).toBe(0)
      expect((await prisma.problemJudgeProgram.findUniqueOrThrow({ where: { id: item.program.id } })).currentVersionId).toBeNull()
    }
  })
  it.each(['revoked', 'expired', 'regranted'] as const)('排队程序在授权 %s 后不能领取，旧任务不能借新授权复活', async change => {
    const item = await program()
    const input = { user: actor(contributor), problemId: String(problem.id), programId: String(item.program.id), versionId: String(item.version.id) }
    const queued = await compileJudgeProgramVersion(input)
    const grant = await prisma.problemContributorGrant.findUniqueOrThrow({ where: { problemId_userId: { problemId: problem.id, userId: contributor.userId } } })
    if (change === 'expired') await prisma.problemContributorGrant.update({ where: { id: grant.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    else {
      await revokeProblemContributorGrant(actor(owner), String(problem.id), grant.id, grant.revision, '隔离验证撤销授权')
      if (change === 'regranted') await createProblemContributorGrant({ user: actor(owner), problemId: String(problem.id), targetUserId: contributor.userId, preset: 'asset_contributor' })
    }
    expect(await claimJudgeProgramVerificationJob('isolated-contribution')).toBeNull()
    expect(await prisma.problemJudgeProgramVerificationJob.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({ status: 'cancelled', errorCode: 'CONTRIBUTOR_ACCESS_REVOKED', attemptCount: 0 })
    expect((await prisma.problemJudgeProgramVersion.findUniqueOrThrow({ where: { id: item.version.id } })).lifecycleStatus).toBe('draft')
  })
  it('运行中撤权保留已领取检查的事实，不允许继续新操作或泄露草稿资料', async () => {
    const item = await program()
    const input = { user: actor(contributor), problemId: String(problem.id), programId: String(item.program.id), versionId: String(item.version.id) }
    const queued = await compileJudgeProgramVersion(input)
    const claimed = await claimJudgeProgramVerificationJob('isolated-contribution')
    expect(claimed?.jobId).toBe(String(queued.id))
    const grant = await prisma.problemContributorGrant.findUniqueOrThrow({ where: { problemId_userId: { problemId: problem.id, userId: contributor.userId } } })
    await revokeProblemContributorGrant(actor(owner), String(problem.id), grant.id, grant.revision, '执行期间撤销新操作权限')
    const payload = { jobId: String(queued.id), fencingToken: claimed!.fencingToken, outcome: 'success', report: { isolatedFixture: true } }
    expect(await finalizeJudgeProgramVerificationJob('isolated-contribution', payload)).toEqual({ stale: false, requeued: false })
    expect(await finalizeJudgeProgramVerificationJob('isolated-contribution', payload)).toEqual({ stale: true })
    await expect(preflightJudgeProgramVersion(input)).rejects.toMatchObject({ statusCode: 404 })
    const task = await getMyContributionTask(String(contributor.userId), 'program', String(item.version.id))
    expect(task?.task.problem).toBeNull()
    expect(task?.programSource).toBe('int main(){}')
    expect(task?.task.program).toMatchObject({ currentlyActive: false, everActivated: false, reviewStatus: 'not_submitted' })
    expect(await prisma.contributionEvent.count()).toBe(0)
  })
  it.each(['school', 'training_institution', 'coach_studio'] as const)('%s 归因、授权、审核、并发激活和冻结历史，目录隐藏不拒绝成员', async type => {
    const organization = await prisma.organization.create({ data: { id: 2, name: '贡献组织-' + type, type, status: 'active' } })
    await expect(resolveContributionOrganization(contributor.userId, organization.id)).rejects.toMatchObject({ statusCode: 403 })
    if (type === 'school') await prisma.school.create({ data: { id: organization.id, name: organization.name, status: 'active', directoryStatus: 'hidden' } })
    else if (type === 'training_institution') await prisma.organizationInstitutionProfile.create({ data: { organizationId: organization.id, directoryStatus: 'hidden' } })
    else await prisma.organizationCoachStudioProfile.create({ data: { organizationId: organization.id, directoryStatus: 'hidden' } })
    const member = await prisma.organizationMembership.create({ data: { id: 2, organizationId: organization.id, userId: contributor.userId, memberRole: 'student', relationType: 'enrolled', status: 'active' } })
    expect(await resolveContributionOrganization(contributor.userId, organization.id)).toBe(organization.id)
    await prisma.organization.update({ where: { id: organization.id }, data: { status: 'disabled' } })
    await expect(resolveContributionOrganization(contributor.userId, organization.id)).rejects.toMatchObject({ statusCode: 403 })
    await prisma.organization.update({ where: { id: organization.id }, data: { status: 'active' } })
    const old = await prisma.problemContributorGrant.findUniqueOrThrow({ where: { problemId_userId: { problemId: problem.id, userId: contributor.userId } } })
    await revokeProblemContributorGrant(actor(owner), String(problem.id), old.id, old.revision, '补充本次组织归因')
    await createProblemContributorGrant({ user: actor(owner), problemId: String(problem.id), targetUserId: contributor.userId, preset: 'asset_contributor', attributionOrganizationId: organization.id })
    const item = await verifiedProgram()
    const row = await submitProblemJudgeProgramReview(actor(contributor), String(problem.id), String(item.program.id), String(item.version.id))
    expect(row.attributionOrganizationId).toBe(organization.id)
    await decideProblemJudgeProgramReview(actor(owner), String(problem.id), row.id, 'approved', '维护者独立确认采用')
    const waiting = await getMyContributionTask(String(contributor.userId), 'program', String(item.version.id))
    expect(waiting?.task.program).toMatchObject({ reviewStatus: 'approved', currentlyActive: false, everActivated: false })
    expect(waiting?.task.rewards).toEqual([])
    const activate = () => updateJudgeProgram({ user: actor(owner), problemId: String(problem.id), programId: String(item.program.id), currentVersionId: String(item.version.id) })
    await Promise.all([activate(), activate()])
    await activate()
    const event = await prisma.contributionEvent.findFirstOrThrow({ where: { sourceType: 'judge_program_version', sourceId: String(item.version.id) } })
    expect(await prisma.contributionEvent.count({ where: { sourceType: 'judge_program_version', sourceId: String(item.version.id) } })).toBe(1)
    expect(await prisma.contributionRewardDelivery.count({ where: { contributionId: event.id } })).toBe(1)
    expect(await prisma.organizationContributionAttribution.findUniqueOrThrow({ where: { contributionId: event.id } })).toMatchObject({ organizationId: organization.id })
    await prisma.organizationMembership.update({ where: { id: member.id }, data: { status: 'disabled' } })
    await expect(resolveContributionOrganization(contributor.userId, organization.id)).rejects.toMatchObject({ statusCode: 403 })
    await activate()
    expect((await prisma.organizationContributionAttribution.findUniqueOrThrow({ where: { contributionId: event.id } })).organizationId).toBe(organization.id)
    vi.stubEnv('CONTRIBUTION_REWARD_MODE', 'enabled')
    await processContributionRewardDeliveries(20)
    const paid = await getMyContributionTask(String(contributor.userId), 'program', String(item.version.id))
    expect(paid?.task.problem).toBeNull()
    expect(paid?.task.rewards).toEqual([{ status: 'posted', amount: '20', postedAt: expect.any(String) }])
    const delivery = await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId: event.id } })
    expect((await prisma.caritsLedgerEntry.findMany({ where: { transactionId: delivery.transactionId!, Account: { ownerType: 'USER', userId: contributor.userId } } })).map(row => row.amount)).toEqual([20n])
    await processContributionRewardDeliveries(20)
    expect((await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId: event.id } })).transactionId).toBe(delivery.transactionId)
    await revokeContribution(owner.userId, event.id, '隔离验证撤销贡献及冲正')
    expect((await getMyContributionTask(String(contributor.userId), 'program', String(item.version.id)))?.task.rewards).toEqual([{ status: 'reversed', amount: null, postedAt: null }])
    expect((await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId: event.id } })).reversalTransactionId).not.toBeNull()
  })
})
