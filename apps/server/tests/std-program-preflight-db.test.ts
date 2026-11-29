import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import {
  claimJudgeProgramVerificationJob,
  compileJudgeProgramVersion,
  createJudgeProgram,
  finalizeJudgeProgramVerificationJob,
  preflightJudgeProgramVersion,
  updateJudgeProgram,
} from '../src/modules/problem/problem.judge-program.service'

const judgeId = 'isolated-std-preflight'
const checkerCapability = 'std_fixture_checker_v1'
const interactiveCapability = 'interactive_std_preflight_v1'
const source = 'int main() {}'

function session(capabilities: string[]) {
  return { judgeId, connectionId: 'connection', processBootId: 'boot', languages: ['cpp17'], capabilities }
}

function checkerConfig(code: string) {
  return JSON.stringify({ checker_type: 'testlib', checker: { code, language: 'cpp17' } })
}

async function complete(task: NonNullable<Awaited<ReturnType<typeof claimJudgeProgramVerificationJob>>>, capabilities: string[] = []) {
  const result = await finalizeJudgeProgramVerificationJob(judgeId, {
    jobId: task.jobId, fencingToken: task.fencingToken, outcome: 'success', report: { simulatedSandbox: true },
  }, session(capabilities))
  expect(result).toEqual({ stale: false, requeued: false })
}

async function compiledStandard(judgeConfig: string, expectedStdout?: string) {
  const owner = await createTestUser({ accountRole: 'super_admin' })
  const user: JwtPayload = { userId: owner.userId, username: owner.user.username, accountRole: owner.accountRole }
  const problem = await prisma.problem.create({
    data: { platform: 'carits', problemId: randomUUID(), title: 'STD 预检协议', visibility: 'private', ownerId: owner.userId, judgeConfig },
  })
  const problemId = String(problem.id)
  const item = await createJudgeProgram({
    user, problemId, kind: 'standard', name: 'STD', language: 'cpp17', source,
    fixtures: [{ name: '样例', stdin: '1\n', expectedStdout }],
  })
  const input = { user, problemId, programId: String(item.program.id), versionId: String(item.version.id) }
  const job = await compileJudgeProgramVersion(input)
  const task = await claimJudgeProgramVerificationJob(judgeId, session([]))
  expect(task?.jobId).toBe(String(job.id))
  await complete(task!)
  return { problem, input, activation: { user, problemId, programId: input.programId, currentVersionId: input.versionId } }
}

beforeEach(() => {
  vi.stubEnv('JUDGE_HOME_MODE', 'observe')
  vi.stubEnv('JUDGE_TASK_ADMISSION_MODE', 'observe')
  vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME', 'false')
  vi.stubEnv('JUDGE_PROGRAM_VERIFICATION_MIN_CREATED_AT', '')
  vi.stubEnv('ADMIN_DIRECT_VALIDATOR_ACTIVATION', 'true')
  vi.stubEnv('ADMIN_DIRECT_STANDARD_ACTIVATION', 'true')
})

afterEach(() => vi.unstubAllEnvs())

describe('STD 样例预检数据库边界', () => {
  it('仅由支持 Checker 协议的节点领取，并拒绝使用变更前的预检结果激活', async () => {
    const { problem, input, activation } = await compiledStandard(checkerConfig(source), '2\n')
    const job = await preflightJudgeProgramVersion(input)
    expect(await claimJudgeProgramVerificationJob(judgeId, session([]))).toBeNull()
    expect(await claimJudgeProgramVerificationJob(judgeId, session([interactiveCapability]))).toBeNull()
    const task = await claimJudgeProgramVerificationJob(judgeId, session([checkerCapability]))
    expect(task).toMatchObject({ jobId: String(job.id), problemConfig: { checker: { code: source } }, fixtures: [{ expectedStdout: '2\n' }] })
    await complete(task!, [checkerCapability])

    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig: checkerConfig('int main() { return 1; }') } })
    await expect(updateJudgeProgram(activation)).rejects.toMatchObject({ code: 'STANDARD_PREFLIGHT_CHECKER_CHANGED' })
    expect((await prisma.problemJudgeProgram.findUniqueOrThrow({ where: { id: Number(input.programId) } })).currentVersionId).toBeNull()

    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig: checkerConfig(source) } })
    await expect(updateJudgeProgram(activation)).resolves.toMatchObject({ currentVersionId: input.versionId })
  })

  it('普通样例必须有预期输出，已有普通预检的版本不能绕过新配置的 Checker', async () => {
    const { problem, input, activation } = await compiledStandard('{}')
    await expect(preflightJudgeProgramVersion(input)).rejects.toMatchObject({ code: 'STANDARD_EXPECTED_OUTPUT_REQUIRED' })
    const job = await preflightJudgeProgramVersion({ ...input, fixtures: [{ name: '样例', stdin: '1\n', expectedStdout: '' }] })
    const task = await claimJudgeProgramVerificationJob(judgeId, session([]))
    expect(task?.jobId).toBe(String(job.id))
    await complete(task!)
    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig: checkerConfig(source) } })
    await expect(updateJudgeProgram(activation)).rejects.toMatchObject({ code: 'STANDARD_PREFLIGHT_CHECKER_CHANGED' })
  })

  it('交互样例交给支持交互协议的节点，激活后不写入静态 Hack 标程配置', async () => {
    const config = JSON.stringify({ type: 'interactive', interactor: { code: source, language: 'cpp17' } })
    const { problem, input, activation } = await compiledStandard(config)
    const job = await preflightJudgeProgramVersion(input)
    expect(await claimJudgeProgramVerificationJob(judgeId, session([checkerCapability]))).toBeNull()
    const task = await claimJudgeProgramVerificationJob(judgeId, session([interactiveCapability]))
    expect(task).toMatchObject({ jobId: String(job.id), problemConfig: { type: 'interactive', interactor: { code: source } } })
    await complete(task!, [interactiveCapability])
    await expect(updateJudgeProgram(activation)).resolves.toMatchObject({ currentVersionId: input.versionId })
    expect(await prisma.problemHackConfig.findUnique({ where: { problemId: problem.id } })).toBeNull()
  })
})
