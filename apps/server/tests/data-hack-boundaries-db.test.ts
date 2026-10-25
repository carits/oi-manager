import { acquireTestSetReaderTx } from '../src/modules/problem/problem.testset-slot.service'
import { updateHackAttemptMetadata } from '../src/modules/problem/problem.hack-state'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'
import { createProblemContributorGrant, revokeProblemContributorGrant } from '../src/modules/problem/problem-contributor-access'
import { createDataGenerationJob, claimDataGenerationJob, finalizeDataGenerationJob } from '../src/modules/problem/problem.data-generation.service'
import { createProblemHackAttempt } from '../src/modules/problem/application/problem-hack-route.service'
import { claimNextQueuedHack } from '../src/ws/judge'
import { finalizeHackResult } from '../src/modules/problem/problem.hack.service'
import { getMyContributionTask } from '../src/modules/contribution/application/contribution-task.service'

let owner: Awaited<ReturnType<typeof createTestUser>>
let contributor: Awaited<ReturnType<typeof createTestUser>>
let problem: Awaited<ReturnType<typeof prisma.problem.create>>
const actor = () => ({ userId: contributor.userId, username: contributor.user.username, accountRole: contributor.accountRole,
  ...(contributor.organization ? { organizationId: contributor.organization.organizationId, organizationRole: 'teacher' as const, organizationCapabilities: ['problem.create' as const] } : {}),
})
const manager = () => ({ userId: owner.userId, username: owner.user.username, accountRole: owner.accountRole })
const app = createTestApp()
const directory = () => path.join(isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR, String(problem.id))
async function revoke() {
  const grant = await prisma.problemContributorGrant.findUniqueOrThrow({ where: { problemId_userId: { problemId: problem.id, userId: contributor.userId } } })
  await revokeProblemContributorGrant(manager(), String(problem.id), grant.id, grant.revision, '隔离撤权时点回归')
}
async function generation() {
  return createDataGenerationJob({ user: actor(), problemId: problem.id, body: { contribution: true, sourceMode: 'input', cases: [{ name: '唯一候选', inputData: '11 19\n' }] } })
}
async function hack() {
  return createProblemHackAttempt({ user: actor(), problemId: String(problem.id), body: { inputMode: 'data', inputData: '11 19\n', hackLanguage: 'cpp17', hackSource: 'int main(){}' } })
}
beforeEach(async () => {
  vi.stubEnv('JUDGE_HOME_MODE', 'observe')
  vi.stubEnv('JUDGE_TASK_ADMISSION_MODE', 'observe')
  vi.stubEnv('JUDGE_DATA_MODE', 'legacy_local')
  owner = await createTestUser({ accountRole: 'super_admin' })
  contributor = await createTestUser()
  const config = 'mode: acm\ntype: default\ncases: []\n'
  problem = await prisma.problem.create({ data: { platform: 'carits', problemId: randomUUID(), title: '数据撤权隔离题', visibility: 'private', status: 'draft', ownerId: owner.userId, judgeConfig: config, dataContributionEnabled: true } })
  await createProblemContributorGrant({ user: manager(), problemId: String(problem.id), targetUserId: contributor.userId, preset: 'data_contributor' })
  await prisma.problemTestSetSlot.createMany({ data: ['STABLE', 'EVOLVING'].map((slot, index) => ({ problemId: problem.id, slot: slot as 'STABLE' | 'EVOLVING', mode: 'acm', source: 'initial', judgeConfig: config, judgeConfigHash: 'a'.repeat(64), graphHash: (index ? 'c' : 'b').repeat(64), materializedPath: 'slots/' + slot.toLowerCase(), fencingToken: 1 })) })
  // 仅提供后台领取的已启用资产和槽元数据夹具，不冒充物理就绪或实际沙箱编译。
  const versions: number[] = []
  for (const kind of ['standard', 'validator']) {
    const program = await prisma.problemJudgeProgram.create({ data: { problemId: problem.id, kind, name: '已启用' + kind, language: 'cpp17', createdBy: String(owner.userId), status: 'active' } })
    const version = await prisma.problemJudgeProgramVersion.create({ data: { programId: program.id, problemId: String(problem.id), versionNumber: 1, language: 'cpp17', source: 'int main(){}', sourceSha256: createHash('sha256').update('int main(){}').digest('hex'), protocol: kind === 'standard' ? 'oj.standard/v1' : 'oj.validator/v1', compileStatus: 'passed', lifecycleStatus: 'active', createdBy: String(owner.userId) } })
    await prisma.problemJudgeProgram.update({ where: { id: program.id }, data: { currentVersionId: String(version.id) } })
    versions.push(version.id)
  }
  await prisma.problemHackConfig.create({ data: { id: randomUUID(), problemId: problem.id, enabled: true, mode: 'acm', standardSource: 'int main(){}', validatorSource: 'int main(){}', standardProgramVersionId: String(versions[0]), validatorProgramVersionId: String(versions[1]), updatedBy: String(owner.userId) } })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  const root = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
  const target = directory()
  if (!fs.existsSync(target)) return
  if (path.dirname(target) !== root || !/^[1-9]\d*$/.test(path.basename(target))) throw new Error('隔离候选对象清理越界')
  const [realRoot, realTarget] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(target)])
  if (realTarget !== target || !realTarget.startsWith(realRoot + path.sep)) throw new Error('隔离候选对象存在符号链接或越界')
  await fs.promises.rm(target, { recursive: true, force: true })
})

describe('数据生成和反例任务撤权时点', () => {
  it.each(['revoked', 'expired', 'regranted', 'account_disabled'] as const)('数据排队期间 %s 拒绝领取且完整释放预占', async change => {
    const job = await generation()
    expect((await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: job.id } } })).status).toBe('reserved')
    if (change === 'expired') await prisma.problemContributorGrant.updateMany({ where: { problemId: problem.id, userId: contributor.userId }, data: { expiresAt: new Date(Date.now() - 1000) } })
    else if (change === 'account_disabled') await prisma.user.update({ where: { id: contributor.userId }, data: { status: 'disabled' } })
    else {
      await revoke()
      if (change === 'regranted') await createProblemContributorGrant({ user: manager(), problemId: String(problem.id), targetUserId: contributor.userId, preset: 'data_contributor' })
    }
    expect(await claimDataGenerationJob('isolated-boundary')).toBeNull()
    expect(await prisma.problemDataGenerationJob.findUniqueOrThrow({ where: { id: Number(job.id) } })).toMatchObject({ status: 'failed', errorCode: 'CONTRIBUTOR_ACCESS_REVOKED', testSetReaderId: null })
    expect(await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: job.id } } })).toMatchObject({ status: 'released', actualCredits: 0 })
    expect(await claimDataGenerationJob('isolated-boundary')).toBeNull()
    expect(await prisma.testcaseCandidate.count()).toBe(0)
    expect(await prisma.problemTestSetReader.count()).toBe(0)
    for (const account of await prisma.evaluationCreditAccount.findMany()) expect(account).toMatchObject({ availableCredits: account.limitCredits, reservedCredits: 0, consumedCredits: 0 })
  })
  it.each(['running', 'completed'] as const)('数据在 %s 时撤权保留既有事实，结果幂等且不能重新提交', async timing => {
    const job = await generation()
    const task = await claimDataGenerationJob('isolated-boundary')
    expect(task?.jobId).toBe(Number(job.id))
    if (timing === 'running') await revoke()
    // 注入执行结果仅验证主服务终态、候选及额度事务，不代表实际沙箱执行。
    const result = { jobId: job.id, fencingToken: task!.fencingToken, cases: [{ id: task!.cases[0].id, status: 'validated', inputData: '11 19\n', outputData: '30\n', generatorTimeMs: 1, validatorTimeMs: 1, standardTimeMs: 1 }] }
    expect(await finalizeDataGenerationJob('isolated-boundary', result)).toEqual({ stale: false })
    if (timing === 'completed') await revoke()
    expect(await finalizeDataGenerationJob('isolated-boundary', result)).toEqual({ stale: true })
    expect(await prisma.problemDataGenerationJob.findUniqueOrThrow({ where: { id: Number(job.id) } })).toMatchObject({ status: 'completed', testSetReaderId: null })
    expect(await prisma.evaluationCreditReservation.findUniqueOrThrow({ where: { taskType_taskId: { taskType: 'candidate_generation', taskId: job.id } } })).toMatchObject({ status: 'settled', actualCredits: 6 })
    expect(await prisma.testcaseCandidate.count()).toBe(1)
    expect(await prisma.problemTestSetSlotCase.count()).toBe(0)
    expect(await prisma.contributionEvent.count()).toBe(0)
    expect(await prisma.problemTestSetReader.count({ where: { status: 'ACTIVE' } })).toBe(0)
    expect((await getMyContributionTask(String(contributor.userId), 'generation', job.id))?.task.problem).toBeNull()
    await expect(generation()).rejects.toMatchObject({ statusCode: 404 })
    const denied = await createAuthenticatedRequest(app, generateTokenFromUser(contributor.user)).post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '2\n' })
    expect(denied.status).toBe(404)
  })
  it.each(['disabled', 'archived'] as const)('反例排队后 %s 不得继续领取和读取评测资产', async change => {
    await prisma.problem.update({ where: { id: problem.id }, data: { status: 'published', visibility: 'public' } })
    const attempt = await hack()
    if (change === 'disabled') await prisma.user.update({ where: { id: contributor.userId }, data: { status: 'disabled' } })
    else await prisma.problem.update({ where: { id: problem.id }, data: { status: 'archived' } })
    expect(await claimNextQueuedHack('isolated-boundary')).toBeNull()
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: Number(attempt.id) } })).toMatchObject({ status: 'stale', failureStage: 'assets' })
    expect(await prisma.problemTestSetReader.count({ where: { status: 'ACTIVE' } })).toBe(0)
    expect(await prisma.testcaseCandidate.count()).toBe(0)
  })
  it.each(['membership_disabled', 'organization_disabled', 'teaching_role_removed'] as const)('组织反例恢复排队后 %s 拒绝执行并释放旧读锁', async change => {
    contributor = await createTestUser({ organization: { role: 'teacher' } })
    await prisma.problem.update({ where: { id: problem.id }, data: { status: 'published', libraryScope: 'school', organizationId: contributor.organization!.organizationId } })
    const attempt = await hack()
    await prisma.$transaction(async tx => {
      const acquired = await acquireTestSetReaderTx(tx, { problemId: problem.id, slot: 'EVOLVING', ownerType: 'HACK_ATTEMPT', ownerId: String(attempt.id) })
      await updateHackAttemptMetadata(tx, { id: Number(attempt.id), state: 'queuing', data: { testSetReaderId: acquired.reader.id } })
    })
    if (change === 'membership_disabled') await prisma.organizationMembership.update({ where: { id: contributor.organization!.membershipId }, data: { status: 'disabled' } })
    else if (change === 'organization_disabled') await prisma.organization.update({ where: { id: contributor.organization!.organizationId }, data: { status: 'disabled' } })
    else {
      await prisma.organizationMembershipRole.deleteMany({ where: { membershipId: contributor.organization!.membershipId } })
      await prisma.organizationMembershipRole.create({ data: { membershipId: contributor.organization!.membershipId, roleKey: 'student', source: 'test_fixture' } })
      await prisma.organizationMembership.update({ where: { id: contributor.organization!.membershipId }, data: { memberRole: 'student' } })
    }
    expect(await claimNextQueuedHack('isolated-boundary')).toBeNull()
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: Number(attempt.id) } })).toMatchObject({ status: 'stale', failureStage: 'assets', testSetReaderId: null })
    expect(await prisma.problemTestSetReader.count({ where: { status: 'ACTIVE' } })).toBe(0)
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })).activeReaderCount).toBe(0)
    expect(await claimNextQueuedHack('isolated-boundary')).toBeNull()
  })
  it('已发布平台题的反例权限不依赖草稿贡献授权或数据贡献开关', async () => {
    await prisma.problem.update({ where: { id: problem.id }, data: { status: 'published', visibility: 'public', dataContributionEnabled: false } })
    const attempt = await hack()
    await revoke()
    expect((await claimNextQueuedHack('isolated-boundary'))?.hackAttemptId).toBe(String(attempt.id))
  })
  it('拒绝失效任务后继续领取其他有效任务，不阻塞队列', async () => {
    await prisma.problem.update({ where: { id: problem.id }, data: { status: 'published', visibility: 'public' } })
    const invalid = await hack()
    const other = await createTestUser()
    const valid = await createProblemHackAttempt({ user: { userId: other.userId, username: other.user.username, accountRole: other.accountRole }, problemId: String(problem.id), body: { inputMode: 'data', inputData: '1 2\n', hackLanguage: 'cpp17', hackSource: 'int main(){}' } })
    await prisma.user.update({ where: { id: contributor.userId }, data: { status: 'disabled' } })
    expect((await claimNextQueuedHack('isolated-boundary'))?.hackAttemptId).toBe(String(valid.id))
    expect((await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: Number(invalid.id) } })).status).toBe('stale')
    expect(await prisma.problemTestSetReader.count({ where: { status: 'ACTIVE' } })).toBe(1)
  })
  it('反例已领取后的拒绝事实可保存，停用账号不获得新执行权限，重复终态不能覆盖', async () => {
    await prisma.problem.update({ where: { id: problem.id }, data: { status: 'published', visibility: 'public' } })
    const attempt = await hack()
    const task = await claimNextQueuedHack('isolated-boundary')
    expect(task?.hackAttemptId).toBe(String(attempt.id))
    await prisma.user.update({ where: { id: contributor.userId }, data: { status: 'disabled' } })
    const denied = await createAuthenticatedRequest(app, generateTokenFromUser(contributor.user)).post(`/api/problems/${problem.id}/hacks`).send({ inputMode: 'data', inputData: '1 2\n', hackLanguage: 'cpp17', hackSource: 'int main(){}' })
    expect(denied.status).toBe(401)
    expect(denied.body.code).toBe('ACCOUNT_DISABLED')
    await finalizeHackResult({ hackAttemptId: String(attempt.id), fencingToken: task!.fencingToken, outcome: 'rejected', baselineResult: 'Accepted', candidateResult: 'Accepted', message: '没有形成有效反例' }, { judgeId: 'isolated-boundary' })
    await finalizeHackResult({ hackAttemptId: String(attempt.id), fencingToken: task!.fencingToken, outcome: 'system_error', message: '不允许重复终态覆盖' }, { judgeId: 'isolated-boundary' })
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: Number(attempt.id) } })).toMatchObject({ status: 'rejected', message: '没有形成有效反例' })
    expect(await prisma.problemTestSetReader.count({ where: { status: 'ACTIVE' } })).toBe(0)
    expect(await prisma.testcaseCandidate.count()).toBe(0)
    expect(await prisma.contributionEvent.count()).toBe(0)
  })
})
