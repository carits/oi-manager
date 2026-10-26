import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { cleanupTestdataFixtures, createTestdataFixture } from './helpers/testdataFixture'

const app = createTestApp()
afterEach(cleanupTestdataFixtures)

async function createProblem(ownerId: number) {
  const id = crypto.randomInt(10_000_000, 2_000_000_000)
  return prisma.problem.create({ data: {
    id, platform: 'carits', problemId: String(id), title: '候选贡献接口回归', ownerId,
    visibility: 'public', libraryScope: 'platform', libraryKey: 'platform', status: 'published',
    dataContributionEnabled: true, statementType: 'none', solutionType: 'none',
  } })
}

describe('bounded Candidate HTTP boundary', () => {
  let manager: Awaited<ReturnType<typeof createTestUser>>, student: Awaited<ReturnType<typeof createTestUser>>, problem: Awaited<ReturnType<typeof createProblem>>
  beforeEach(async () => {
    manager = await createTestUser({ accountRole: 'platform_admin' })
    student = await createTestUser({ organization: { role: 'student' } })
    problem = await createProblem(manager.user.id)
    // 活动程序状态是控制面前置夹具，不代表编译器或沙箱验收。
    for (const kind of ['standard', 'validator']) {
      const source = 'int main(){return 0;}'
      const program = await prisma.problemJudgeProgram.create({ data: {
        problemId: problem.id, kind, name: kind, language: 'cpp17', createdBy: String(manager.user.id),
      } })
      const version = await prisma.problemJudgeProgramVersion.create({ data: {
        programId: program.id, problemId: String(problem.id), versionNumber: 1, language: 'cpp17', source,
        sourceSha256: crypto.createHash('sha256').update(source).digest('hex'),
        compileStatus: 'passed', lifecycleStatus: 'active', protocol: kind === 'standard' ? 'oj.standard/v1' : 'oj.validator/v1',
        activatedAt: new Date(), createdBy: String(manager.user.id),
      } })
      await prisma.problemJudgeProgram.update({ where: { id: program.id }, data: { currentVersionId: String(version.id) } })
    }
    await createTestdataFixture(problem.id, manager.user.id)
  })

  it('未开启贡献时拒绝提交，不因程序可用而绕过开关', async () => {
    await prisma.problem.update({ where: { id: problem.id }, data: { dataContributionEnabled: false } })
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const response = await client.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '1 2\n' })
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('CONTRIBUTION_DISABLED')
    expect(await prisma.problemDataGenerationJob.count({ where: { problemId: problem.id } })).toBe(0)
  })

  it('lets a submit-capable user contribute while keeping the management pool private', async () => {
    const studentClient = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' })), managerClient = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const membership = await prisma.organizationMembership.findFirstOrThrow({ where: { userId: student.user.id, status: 'active' } })
    const grant = await managerClient.post(`/api/problems/${problem.id}/contributor-grants`).send({
      targetUserId: student.user.id, preset: 'data_contributor', attributionOrganizationId: membership.organizationId,
    })
    expect(grant.status, JSON.stringify(grant.body)).toBe(201)
    const contribution = await studentClient.post(`/api/problems/${problem.id}/candidates/data`).send({ name: 'edge', inputData: '1 2\n', contributionOrganizationId: String(membership.organizationId) })
    expect(contribution.status, JSON.stringify(contribution.body)).toBe(202)
    expect(contribution.body.data).toMatchObject({ status: 'queued' })
    expect(contribution.body.data.jobId).toBeTruthy()
    expect(await prisma.problemDataGenerationJob.findUniqueOrThrow({ where: { id: Number(contribution.body.data.jobId) } })).toMatchObject({ contributionOrganizationId: membership.organizationId })
    const readiness = await studentClient.get(`/api/problems/${problem.id}/contribution-readiness`)
    expect(readiness.body.data).toMatchObject({ canContribute: true, mode: 'acm', standard: { status: 'active' }, validator: { status: 'active' } })
    const mine = await studentClient.get(`/api/problems/${problem.id}/contributions/mine`)
    expect(mine.body.data[0]).toMatchObject({ jobId: contribution.body.data.jobId, status: 'queued', stage: 'received' })
    const privatePool = await studentClient.get(`/api/problems/${problem.id}/candidate-pool`)
    expect(privatePool.status).toBe(403)
    expect(privatePool.body.code).toBe('PROBLEM_MANAGER_REQUIRED')
    expect(privatePool.body.data).toBeUndefined()
    const pool = await managerClient.get(`/api/problems/${problem.id}/candidate-pool`)
    expect(pool.status).toBe(200)
    expect(pool.body.data.policy.selectorMode).toBe('auto')
  })

  it('rejects a forged contribution organization snapshot', async () => {
    const stranger = await createTestUser({ organization: { role: 'student' } })
    const foreignMembership = await prisma.organizationMembership.findFirstOrThrow({ where: { userId: stranger.user.id, status: 'active' } })
    const studentClient = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const managerClient = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const invalidGrant = await managerClient.post(`/api/problems/${problem.id}/contributor-grants`).send({
      targetUserId: student.user.id, preset: 'data_contributor', attributionOrganizationId: foreignMembership.organizationId,
    })
    expect(invalidGrant.status).toBe(422)
    expect(invalidGrant.body.code).toBe('ATTRIBUTION_MEMBERSHIP_REQUIRED')
    const ownMembership = await prisma.organizationMembership.findFirstOrThrow({ where: { userId: student.user.id, status: 'active' } })
    const grant = await managerClient.post(`/api/problems/${problem.id}/contributor-grants`).send({
      targetUserId: student.user.id, preset: 'data_contributor', attributionOrganizationId: ownMembership.organizationId,
    })
    expect(grant.status, JSON.stringify(grant.body)).toBe(201)
    const contribution = await studentClient.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '1 2\n', contributionOrganizationId: String(foreignMembership.organizationId) })
    expect(contribution.status).toBe(409)
    expect(contribution.body.code).toBe('CONTRIBUTION_ORGANIZATION_CONFLICT')
    expect(await prisma.problemDataGenerationJob.count()).toBe(0)
    expect(await prisma.problemDataGenerationCase.count()).toBe(0)
    expect(await prisma.problemContributorGrant.findUniqueOrThrow({ where: { id: grant.body.data.id } }))
      .toMatchObject({ attributionOrganizationId: ownMembership.organizationId, status: 'active' })
  })

  it('公开贡献不把客户端提供的组织编号写成归因事实', async () => {
    const stranger = await createTestUser({ organization: { role: 'student' } })
    const foreignMembership = await prisma.organizationMembership.findFirstOrThrow({ where: { userId: stranger.user.id, status: 'active' } })
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const response = await client.post(`/api/problems/${problem.id}/candidates/data`).send({
      inputData: '1 2\n', contributionOrganizationId: String(foreignMembership.organizationId),
    })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(await prisma.problemDataGenerationJob.findUniqueOrThrow({ where: { id: Number(response.body.data.jobId) } }))
      .toMatchObject({ contributionOrganizationId: null })
    expect(await prisma.problemContributorGrant.count()).toBe(0)
    const pool = await client.get(`/api/problems/${problem.id}/candidate-pool`)
    expect(pool.status).toBe(403)
    expect(pool.body.code).toBe('PROBLEM_MANAGER_REQUIRED')
    expect(pool.body.data).toBeUndefined()
  })

  it('reports an explicit blocker and rejects direct API calls when Validator is not active', async () => {
    await prisma.problemJudgeProgram.updateMany({ where: { problemId: problem.id, kind: 'validator' }, data: { status: 'archived' } })
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const readiness = await client.get(`/api/problems/${problem.id}/contribution-readiness`)
    expect(readiness.status).toBe(200)
    expect(readiness.body.data.canContribute).toBe(false)
    expect(readiness.body.data.blockers).toContainEqual(expect.objectContaining({ code: 'VALIDATOR_NOT_ACTIVE' }))
    const contribution = await client.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '1 2\n' })
    expect(contribution.status).toBe(409)
    expect(contribution.body.code).toBe('VALIDATOR_NOT_ACTIVE')
  })

  it('prevents another active contribution task for the same problem', async () => {
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const first = await client.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '3 4\n' })
    expect(first.status, JSON.stringify(first.body)).toBe(202)
    const second = await client.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '5 6\n' })
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('GENERATION_JOB_ACTIVE')
  })

  it('does not let a contributor turn the manager generation endpoint into a contribution endpoint', async () => {
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const response = await client.post(`/api/problems/${problem.id}/data-generation-jobs`).send({ contribution: true, sourceMode: 'input', cases: [{ name: 'bypass', inputData: '1 2\n' }] })
    expect(response.status).toBe(404)
  })

  it('does not let the legacy generation promoter bypass Candidate selection', async () => {
    const studentClient = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const managerClient = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const contribution = await studentClient.post(`/api/problems/${problem.id}/candidates/data`).send({ inputData: '9 10\n' })
    expect(contribution.status).toBe(202)
    await prisma.problemDataGenerationJob.update({ where: { id: Number(contribution.body.data.jobId) }, data: { status: 'completed', finishedAt: new Date() } })
    const response = await managerClient.post(`/api/problems/${problem.id}/data-generation-jobs/${contribution.body.data.jobId}/promote`).send({ expectedEvolvingFencingToken: 0 })
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('CONTRIBUTION_PROMOTION_MANAGED_BY_SELECTOR')
  })

  it('requires a complete Generator v1 manifest and stores a server-generated seed', async () => {
    const client = createAuthenticatedRequest(app, generateTokenFromUser({ ...student.user, workspaceMode: 'personal' }))
    const source = 'import json\nctx=json.load(__import__("sys").stdin)\nprint(ctx["seed"])\n'
    const invalid = await client.post(`/api/problems/${problem.id}/candidates/generator`).send({ language: 'python3', source, manifest: { apiVersion: 'oj.generator/v1', protocol: 'oj.generator/v1', profiles: [{ id: 'default', params: {} }] } })
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('GENERATOR_MANIFEST_INVALID')

    const accepted = await client.post(`/api/problems/${problem.id}/candidates/generator`).send({ language: 'python3', source, manifest: { apiVersion: 'oj.generator/v1', protocol: 'oj.generator/v1', language: 'python3', entry: 'main.py', parameterSchema: {}, profiles: [{ id: 'default', label: '默认', params: {} }] } })
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202)
    const generatedCase = await prisma.problemDataGenerationCase.findFirstOrThrow({ where: { jobId: Number(accepted.body.data.jobId) } })
    expect(generatedCase.seed).toMatch(/^\d+$/)
    const job = await prisma.problemDataGenerationJob.findUniqueOrThrow({ where: { id: Number(accepted.body.data.jobId) } })
    expect((job.config as any).generatorManifest).toMatchObject({ language: 'python3', entry: 'main.py' })
  })

  it('rejects a verified but not active program version in a formal generation job', async () => {
    const standard = await prisma.problemJudgeProgram.findFirstOrThrow({ where: { problemId: problem.id, kind: 'standard' } })
    const validator = await prisma.problemJudgeProgram.findFirstOrThrow({ where: { problemId: problem.id, kind: 'validator' } })
    await prisma.problemJudgeProgramVersion.update({ where: { id: Number(standard.currentVersionId!) }, data: { lifecycleStatus: 'verified' } })
    const client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const response = await client.post(`/api/problems/${problem.id}/data-generation-jobs`).send({
      sourceMode: 'input', standardVersionId: standard.currentVersionId, validatorVersionId: validator.currentVersionId,
      cases: [{ name: 'formal', inputData: '1 2\n' }],
    })
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('PROGRAM_VERSION_NOT_ACTIVE')
  })

  it('serializes affected Subtask IDs as arrays for manager Candidate APIs', async () => {
    const candidate = await prisma.testcaseCandidate.create({ data: {
      id: crypto.randomUUID(), problemId: problem.id, source: 'generator', targetRole: 'hack_gate', status: 'ADMITTED', evaluationStage: 'awaiting_corpus',
      inputSha256: '1'.repeat(64), outputSha256: '2'.repeat(64), inputSize: 4, outputSize: 2,
      inputFileName: 'candidate.in', outputFileName: 'candidate.out', affectedSubtaskIds: '[1,2]', createdBy: String(manager.user.id),
    } })
    const client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
    const detail = await client.get(`/api/problems/${problem.id}/candidates/${candidate.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data.affectedSubtaskIds).toEqual([1, 2])
    const pool = await client.get(`/api/problems/${problem.id}/candidate-pool`)
    expect(pool.status).toBe(200)
    expect(pool.body.data.candidates.find((item: any) => item.id === candidate.id)?.affectedSubtaskIds).toEqual([1, 2])
  })
})
