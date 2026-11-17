import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { captureQualificationDependencies } from '../src/modules/problem/problem-platform-identity'
import { assertPlatformPublication } from '../src/modules/problem/problem-platform-qualification.service'
import { createJudgeProgram, createJudgeProgramVersion, listJudgePrograms, updateJudgeProgram } from '../src/modules/problem/problem.judge-program.service'
import { reviewPlatformAdmission } from '../src/modules/problem/platform-problem-admission.service'
import { assertPlatformWriterVerification, preparePlatformWriterVerification } from '../src/modules/problem/problem-platform-data-policy.service'

let nextId = 1480000
async function fixture(scope = 'platform') {
  const owner = await createTestUser({ accountRole: 'platform_admin' })
  const problem = await prisma.problem.create({ data: { id: ++nextId, platform: 'carits', problemId: `V2-${crypto.randomUUID()}`, title: 'V2 isolated fixture', libraryScope: scope, libraryKey: scope === 'platform' ? 'platform' : 'school:1', ownerType: 'platform_admin', ownerId: owner.userId, status: 'draft', visibility: 'private' } })
  const user = { userId: owner.userId, username: owner.user.username, accountRole: owner.accountRole, workspaceMode: 'work' as const }
  return { problem, user }
}
async function qualification(problemId: number) {
  const snapshot = { dependencies: await captureQualificationDependencies(problemId) }
  const record = await prisma.platformProblemQualificationRecord.create({ data: { problemId, revision: 1, status: 'qualified', snapshot, checks: [] } })
  await prisma.platformProblemQualification.create({ data: { problemId, historyId: record.id, revision: 1, status: 'qualified', snapshot, checks: [] } })
  return record
}

describe('V2 database governance and race boundaries', () => {
  it('blocks platform Writers without semantic proof while preserving the school import path', async () => {
    const { problem } = await fixture()
    await expect(prisma.$transaction(tx => assertPlatformWriterVerification(tx, problem.id, crypto.randomUUID()))).rejects.toThrow('PLATFORM_SEMANTIC_VERIFICATION_REQUIRED')
    const input = { id: crypto.randomUUID(), problemId: problem.id, slot: 'STABLE' as const, stagingPath: '/isolated', spec: { mode: 'acm' as const, cases: [] }, judgeConfig: 'mode: acm', datasetManifestHash: null }
    expect(await preparePlatformWriterVerification(input)).toBe('failed')
    const school = await fixture('school')
    expect(await preparePlatformWriterVerification({ ...input, problemId: school.problem.id })).toBe('ready')
    await prisma.$transaction(tx => assertPlatformWriterVerification(tx, school.problem.id, input.id))
  })
  it('preserves immutable qualification history and invalidates it after evaluator mutation', async () => {
    const { problem } = await fixture()
    const history = await qualification(problem.id)
    await prisma.$transaction(tx => assertPlatformPublication(tx, problem.id))
    await expect(prisma.platformProblemQualificationRecord.update({ where: { id: history.id }, data: { status: 'rejected' } })).rejects.toThrow()
    await expect(prisma.platformProblemQualificationRecord.delete({ where: { id: history.id } })).rejects.toThrow()
    await prisma.problemJudgeProgram.create({ data: { problemId: problem.id, kind: 'standard', name: 'new standard', language: 'cpp17', createdBy: '1' } })
    expect((await prisma.platformProblemQualification.findUniqueOrThrow({ where: { problemId: problem.id } })).status).toBe('stale')
    await expect(prisma.$transaction(tx => assertPlatformPublication(tx, problem.id))).rejects.toMatchObject({ code: 'PLATFORM_PUBLISH_QUALIFICATION_REQUIRED' })
    expect((await prisma.platformProblemQualificationRecord.findUniqueOrThrow({ where: { id: history.id } })).status).toBe('qualified')
  })

  it('allows only one concurrent review for a captured admission revision', async () => {
    const { problem, user } = await fixture('school')
    const admission = await prisma.platformProblemAdmission.create({ data: { sourceProblemId: problem.id, applicantUserId: user.userId, status: 'SUBMITTED', revision: 1 } })
    const results = await Promise.allSettled([
      reviewPlatformAdmission(user, admission.id, { decision: 'advance', expectedRevision: 1 }),
      reviewPlatformAdmission(user, admission.id, { decision: 'request_changes', expectedRevision: 1, note: '补充授权' }),
    ])
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(item => item.status === 'rejected')).toHaveLength(1)
    const current = await prisma.platformProblemAdmission.findUniqueOrThrow({ where: { id: admission.id } })
    expect(current.revision).toBe(2)
    expect(await prisma.platformAuditLog.count({ where: { targetId: admission.id } })).toBe(1)
  })

  it('keeps both Generators selectable after sequential activation', async () => {
    const { problem, user } = await fixture()
    const versions = []
    for (const name of ['generator A', 'generator B']) {
      const program = await prisma.problemJudgeProgram.create({ data: { problemId: problem.id, kind: 'generator', name, language: 'cpp17', createdBy: String(user.userId) } })
      const version = await prisma.problemJudgeProgramVersion.create({ data: { problemId: String(problem.id), programId: program.id, versionNumber: 1, language: 'cpp17', source: 'int main(){}', sourceSha256: crypto.createHash('sha256').update('int main(){}').digest('hex'), compileStatus: 'passed', lifecycleStatus: 'verified', createdBy: String(user.userId) } })
      await prisma.problemJudgeProgramReview.create({ data: { problemId: problem.id, programId: program.id, versionId: version.id, requestedBy: user.userId, status: 'approved' } })
      await updateJudgeProgram({ user, problemId: String(problem.id), programId: String(program.id), currentVersionId: String(version.id) })
      versions.push(version)
    }
    const programs = await prisma.problemJudgeProgram.findMany({ where: { problemId: problem.id, kind: 'generator' }, orderBy: { id: 'asc' } })
    expect(programs.map(item => item.currentVersionId)).toEqual(versions.map(item => String(item.id)))
  })

  it('enforces three unfinished versions atomically and reuses the same request', async () => {
    const { problem, user } = await fixture()
    const created = await createJudgeProgram({ user, problemId: String(problem.id), kind: 'standard', name: 'std', language: 'cpp17', source: 'int main(){}', requestId: 'initial' })
    const input = { user, problemId: String(problem.id), programId: String(created.program.id), language: 'cpp17', source: 'int main(){return 1;}', requestId: 'same' }
    const same = await Promise.all([createJudgeProgramVersion(input), createJudgeProgramVersion(input)])
    expect(same[0].id).toBe(same[1].id)
    const results = await Promise.allSettled([2, 3, 4].map(index => createJudgeProgramVersion({ ...input, source: `int main(){return ${index};}`, requestId: `race-${index}` })))
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(await prisma.problemJudgeProgramVersion.count({ where: { programId: created.program.id } })).toBe(3)
    for (const result of results) if (result.status === 'rejected') expect(result.reason.code).toBe('PROGRAM_PENDING_LIMIT')
  })

  it('paginates retained version history with twenty entries per page', async () => {
    const { problem, user } = await fixture()
    const program = await prisma.problemJudgeProgram.create({ data: { problemId: problem.id, kind: 'standard', name: 'history', language: 'cpp17', createdBy: String(user.userId) } })
    await prisma.problemJudgeProgramVersion.createMany({ data: Array.from({ length: 25 }, (_, index) => ({ problemId: String(problem.id), programId: program.id, versionNumber: index + 1, language: 'cpp17', source: '// retained', sourceSha256: 'a'.repeat(64), compileStatus: 'passed', lifecycleStatus: 'retired', createdBy: String(user.userId) })) })
    const first = await listJudgePrograms(user, String(problem.id))
    const second = await listJudgePrograms(user, String(problem.id), { page: 2 })
    expect(first[0]).toMatchObject({ versionPageSize: 20, versionTotal: 25 })
    expect(first[0].versions).toHaveLength(20)
    expect(second[0].versions).toHaveLength(5)
    expect(first[0].versions.map(item => item.id).filter(id => second[0].versions.some(item => item.id === id))).toHaveLength(0)
  })
})
