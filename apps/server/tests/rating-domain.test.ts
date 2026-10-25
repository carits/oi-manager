import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { beforeEach, describe, expect, it } from 'vitest'
import { calculateMultiElo } from '../src/modules/rating/domain/multi-elo'
import { buildStanding, normalizeScoringRules } from '../src/modules/rating/domain/contest-scoring'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestTeam, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { prisma } from '../src/prisma'
import { lockRatingParticipantTx, processDueContestRatings } from '../src/modules/rating/application/contest-rating.service'
import { ensureContestRejudgeBarrierTx } from '../src/modules/contest/contest-command.service'

const app = createTestApp()

type ContestRuntimeFixtureArgs = {
  data: {
    title: string
    description?: string | null
    format: string
    type?: string
    scope: string
    organizationId?: number | null
    teamId?: number | null
    startTime: Date
    endTime: Date
    status: string
    finalizationStatus?: Prisma.ContestUncheckedCreateInput['finalizationStatus']
    createdBy: number
  }
}

async function createContestRuntimeFixture(args: ContestRuntimeFixtureArgs) {
  const source = args.data
  const aggregate = await prisma.contest.create({
    data: {
      createdBy: String(source.createdBy),
      organizationId: source.organizationId ?? null,
      teamId: source.teamId ?? null,
      title: source.title,
      description: source.description ?? null,
      contestDate: source.startTime,
      startAt: source.startTime,
      endAt: source.endTime,
      format: source.format,
      status: source.status,
      type: 'judged',
      scope: source.scope,
      finalizationStatus: source.finalizationStatus ?? 'LIVE',
    },
  })
  return {
    ...source,
    id: aggregate.id,
    canonicalContestId: aggregate.id,
    startTime: aggregate.startAt!,
    endTime: aggregate.endAt!,
  }
}

async function createFinalizedContestSubmission(data: Prisma.SubmissionUncheckedCreateInput, result: string, score: number) {
  const submission = await prisma.submission.create({ data })
  const run = await prisma.judgeRun.create({
    data: {
      submissionId: submission.id,
      runNumber: 1,
      runType: 'NORMAL',
      status: 'FINALIZED',
      result,
      score,
      finalizedAt: data.createdAt instanceof Date ? data.createdAt : new Date(),
    },
  })
  await prisma.submission.update({ where: { id: submission.id }, data: { currentJudgeRunId: run.id } })
  return submission
}

describe('Carits Multi-player Elo V1', () => {
  it('is balanced, deterministic and tie aware', () => {
    const result = calculateMultiElo([
      { userId: 'a', rating: 1500, rank: 1, tieGroup: 'score:100' },
      { userId: 'b', rating: 1500, rank: 2, tieGroup: 'score:80' },
      { userId: 'c', rating: 1500, rank: 2, tieGroup: 'score:80' },
      { userId: 'd', rating: 1500, rank: 4, tieGroup: 'score:0' },
    ])
    expect(result.map(item => item.appliedDelta)).toEqual([48, 0, 0, -48])
    expect(result.reduce((sum, item) => sum + item.appliedDelta, 0)).toBe(0)
    expect(result[1].actualPerformance).toBe(result[2].actualPerformance)
  })

  it('gives a strong favorite a smaller reward for winning', () => {
    const result = calculateMultiElo([
      { userId: 'favorite', rating: 2200, rank: 1, tieGroup: '1' },
      { userId: 'challenger', rating: 1400, rank: 2, tieGroup: '2' },
    ])
    expect(result[0].appliedDelta).toBeGreaterThanOrEqual(0)
    expect(result[0].appliedDelta).toBeLessThan(2)
    expect(result[1].appliedDelta).toBe(-result[0].appliedDelta)
  })
})

describe('contest scoring adapters', () => {
  const participants = [
    { userId: 'a', organizationIdSnapshot: 'org', disposition: 'NORMAL' as const, ratingLocked: true },
    { userId: 'b', organizationIdSnapshot: 'org', disposition: 'NORMAL' as const, ratingLocked: true },
  ]
  const problems = [{ id: 'p', points: 150 }]
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))

  it('uses last submission for OI and best submission for IOI', () => {
    const submissions = [
      { id: 1, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 80, createdAt: at(10), submissionPhase: null },
      { id: 2, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 40, createdAt: at(20), submissionPhase: null },
      { id: 3, userId: 'b', trainingProblemId: 'p', result: 'wrong_answer', score: 60, createdAt: at(15), submissionPhase: null },
    ]
    expect(buildStanding({ track: 'OI', startTime: at(0), problems, submissions, participants })[0]).toMatchObject({ userId: 'b', totalScore: 90 })
    expect(buildStanding({ track: 'IOI', startTime: at(0), problems, submissions, participants })[0]).toMatchObject({ userId: 'a', totalScore: 120 })
  })

  it('applies ACM penalty only to solved problems and excludes CE', () => {
    const submissions = [
      { id: 1, userId: 'a', trainingProblemId: 'p', result: 'compile_error', score: 0, createdAt: at(10), submissionPhase: null },
      { id: 2, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 0, createdAt: at(20), submissionPhase: null },
      { id: 3, userId: 'a', trainingProblemId: 'p', result: 'accepted', score: 100, createdAt: at(30), submissionPhase: null },
      { id: 4, userId: 'b', trainingProblemId: 'p', result: 'wrong_answer', score: 0, createdAt: at(5), submissionPhase: null },
    ]
    const rows = buildStanding({ track: 'ACM', startTime: at(0), problems, submissions, participants })
    expect(rows[0]).toMatchObject({ userId: 'a', solvedCount: 1, penaltySeconds: 3000 })
    expect(rows[1]).toMatchObject({ userId: 'b', solvedCount: 0, penaltySeconds: 0 })
  })

  it('consumes the frozen ACM penalty rules instead of current code defaults', () => {
    const submissions = [
      { id: 1, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 0, createdAt: at(5), submissionPhase: null },
      { id: 2, userId: 'a', trainingProblemId: 'p', result: 'accepted', score: 100, createdAt: at(30), submissionPhase: null },
    ]
    const rows = buildStanding({
      track: 'ACM', startTime: at(0), problems, submissions, participants,
      scoringRules: { version: 1, wrongPenaltySeconds: 900, penaltyVerdicts: ['WA'], compileErrorPenalty: false, ratingTiePolicy: 'SOLVED_PENALTY' },
    })
    expect(rows[0]).toMatchObject({ userId: 'a', solvedCount: 1, penaltySeconds: 2700 })
  })

  it('can replay a frozen best-submission score policy independent of the track default', () => {
    const submissions = [
      { id: 1, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 80, createdAt: at(10), submissionPhase: null },
      { id: 2, userId: 'a', trainingProblemId: 'p', result: 'wrong_answer', score: 40, createdAt: at(20), submissionPhase: 'FINAL' },
    ]
    const [row] = buildStanding({
      track: 'OI', startTime: at(0), problems, submissions, participants: [participants[0]],
      scoringRules: { version: 1, problemPolicy: 'BEST_SUBMISSION', tiePolicy: 'SCORE', judgeMaxScore: 100 },
    })
    expect(row.totalScore).toBe(120)
  })

  it('keeps an audited result out of rating and forces a sanctioned participant to last place', () => {
    const rows = buildStanding({
      track: 'IOI', startTime: at(0), problems,
      submissions: [
        { id: 1, userId: 'a', trainingProblemId: 'p', result: 'accepted', score: 100, createdAt: at(10), submissionPhase: null },
        { id: 2, userId: 'b', trainingProblemId: 'p', result: 'wrong_answer', score: 10, createdAt: at(10), submissionPhase: null },
        { id: 3, userId: 'c', trainingProblemId: 'p', result: 'wrong_answer', score: 50, createdAt: at(10), submissionPhase: null },
      ],
      participants: [
        { ...participants[0], disposition: 'FORCE_LAST' },
        { ...participants[1], disposition: 'NORMAL' },
        { userId: 'c', organizationIdSnapshot: 'org', disposition: 'KEEP_RESULT', ratingLocked: true },
      ],
    })
    expect(rows.map(row => row.userId)).toEqual(['c', 'b', 'a'])
    expect(rows[0].ratingEligible).toBe(false)
    expect(rows[2]).toMatchObject({ rank: 3, ratingEligible: true, participantDisposition: 'FORCE_LAST' })
  })
})

describe('rating domain HTTP and persistence', () => {
  let organizationId: number
  let manager: Awaited<ReturnType<typeof createTestUser>>
  let first: Awaited<ReturnType<typeof createTestUser>>
  let second: Awaited<ReturnType<typeof createTestUser>>
  let managerToken: string

  beforeEach(async () => {
    const school = (await createTestSchoolWithPrincipal(`Rating ${crypto.randomUUID()}`)).school
    organizationId = school.organizationId!
    manager = await createTestUser({ organization: { role: 'school_principal', organizationId: school.organizationId! } })
    first = await createTestUser({ organization: { role: 'student', organizationId: school.organizationId! } })
    second = await createTestUser({ organization: { role: 'student', organizationId: school.organizationId! } })
    managerToken = generateTestToken({ userId: manager.user.id, username: manager.user.username, accountRole: manager.user.accountRole })
  })

  async function createFinishedContest(options: { title?: string; startHoursAgo?: number; endHoursAgo?: number } = {}) {
    const startHoursAgo = options.startHoursAgo ?? 2
    const endHoursAgo = options.endHoursAgo ?? 1
    const problem = await prisma.problem.create({ data: { platform: 'carits', problemId: String(crypto.randomInt(100_000_000, 2_000_000_000)), title: 'Rating test', ownerId: manager.user.id, visibility: 'public', libraryScope: 'platform', libraryKey: 'platform', status: 'published', publishedAt: new Date() } })
    const stable = await prisma.problemTestSetSlot.create({ data: {
      problemId: problem.id, slot: 'STABLE', mode: 'oi', source: 'test_fixture',
      judgeConfig: 'mode: oi\ncases: []\n', judgeConfigHash: `config-${problem.id}`,
      graphHash: `graph-${problem.id}`, materializedPath: 'stable',
    } })
    const contest = await createContestRuntimeFixture({ data: { title: options.title || 'Rated IOI contest', format: 'ioi', type: 'contest', scope: 'campus', organizationId, startTime: new Date(Date.now() - startHoursAgo * 3600_000), endTime: new Date(Date.now() - endHoursAgo * 3600_000), status: 'finished', finalizationStatus: 'JUDGING', createdBy: manager.user.id } })
    const canonicalProblem = await prisma.contestProblem.create({ data: {
      contestId: contest.canonicalContestId, canonicalProblemId: problem.id,
      testSetSlot: 'STABLE', testSetGraphHash: stable.graphHash,
      testSetJudgeConfigHash: stable.judgeConfigHash, testSetFencingToken: stable.fencingToken,
      alias: 'A', orderIndex: 0, points: 100, title: problem.title, ojName: problem.platform, problemId: problem.problemId,
    } })
    const scoringRules = normalizeScoringRules('IOI', { version: 2, problemPolicy: 'BEST_SUBMISSION' })
    const rulesHash = crypto.createHash('sha256').update(JSON.stringify({ track: 'IOI', scoringRules })).digest('hex')
    await prisma.contestRatingConfig.create({ data: { contestId: contest.canonicalContestId, scope: 'ORGANIZATION', track: 'IOI', organizationMinParticipants: 2, globalMinParticipants: 2, scoringRules, rulesHash, createdBy: String(manager.user.id) } })
    for (const [index, user] of [first, second].entries()) {
      await createFinalizedContestSubmission({ userId: user.user.id, oj: 'carits', problemId: problem.problemId, problemInternalId: String(problem.id), language: 'cpp', code: 'int main(){}', codeLength: 12, submitMethod: 'local', submitScope: 'contest', workspaceScope: 'campus', organizationId, canonicalContestId: canonicalProblem.contestId, canonicalContestProblemId: canonicalProblem.id, createdAt: new Date(contest.startTime.getTime() + (index + 1) * 60_000) }, index === 0 ? 'accepted' : 'wrong_answer', index === 0 ? 100 : 20)
    }
    return contest
  }

  it('finalizes one immutable standing and applies one organization batch idempotently', async () => {
    const contest = await createFinishedContest()
    const firstResponse = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))
    expect(firstResponse.status, JSON.stringify(firstResponse.body)).toBe(200)
    expect(firstResponse.body.data.finalizationStatus).toBe('FINALIZED')
    expect(firstResponse.body.data.standing.entries.map((item: any) => item.userId)).toEqual([String(first.user.id), String(second.user.id)])
    expect(firstResponse.body.data.batches).toHaveLength(1)
    expect(firstResponse.body.data.batches[0]).toMatchObject({ scope: 'ORGANIZATION', status: 'APPLIED', fieldSize: 2 })
    expect(firstResponse.body.data.standing.entries.map((item: { totalScore: number }) => item.totalScore)).toEqual([100, 20])
    const batch = firstResponse.body.data.batches[0]
    expect(typeof batch.id).toBe('string')
    expect(batch.organizationId).toBe(String(organizationId))
    expect(batch.changes.map((item: { userId: string; appliedDelta: number }) => [item.userId, item.appliedDelta]))
      .toEqual([[String(first.user.id), 48], [String(second.user.id), -48]])
    const firstToken = generateTestToken({ userId: first.user.id, username: first.user.username, accountRole: first.user.accountRole })
    const detail = await createAuthenticatedRequest(app, firstToken).get(`/api/contests/${contest.id}/rating`).set('X-OI-Organization-ID', String(organizationId))
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    expect(detail.body.data.myChanges).toEqual([expect.objectContaining({
      userId: String(first.user.id), batchId: batch.id, organizationId: String(organizationId), appliedDelta: 48,
    })])

    const again = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))
    expect(again.status).toBe(200)
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)
    const canonical = await prisma.contest.findUniqueOrThrow({ where: { id: contest.id } })
    expect(await prisma.contestRatingConfig.count({ where: { contestId: canonical.id } })).toBe(1)
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: canonical.id } })).toBe(1)
    expect(await prisma.ratingBatch.count({ where: { contestId: canonical.id } })).toBe(1)
    const accounts = await prisma.ratingAccount.findMany({ orderBy: { userId: 'asc' } })
    expect(accounts).toHaveLength(2)
    expect(accounts.reduce((sum, account) => sum + account.rating - 1500, 0)).toBe(0)
  })

  it.each(['GLOBAL', 'BOTH'] as const)('平台 %s 结算与重放保持各积分池和公开文本编号', async scope => {
    const contest = await createFinishedContest()
    const platformAdmin = await createTestUser({ accountRole: 'platform_admin' })
    const token = generateTestToken({ userId: platformAdmin.user.id, username: platformAdmin.user.username, accountRole: platformAdmin.user.accountRole })
    await prisma.contest.update({ where: { id: contest.id }, data: {
      scope: 'platform', organizationId: null, createdBy: String(platformAdmin.user.id),
    } })
    await prisma.contestRatingConfig.update({ where: { contestId: contest.id }, data: { scope } })
    await prisma.submission.updateMany({ where: { canonicalContestId: contest.id }, data: {
      workspaceScope: 'personal', organizationId: null,
    } })

    const finalized = await createAuthenticatedRequest(app, token).post(`/api/contests/${contest.id}/finalize`)
    expect(finalized.status, JSON.stringify(finalized.body)).toBe(200)
    const batches = finalized.body.data.batches
    expect(batches).toHaveLength(scope === 'BOTH' ? 2 : 1)
    for (const batch of batches) {
      expect(typeof batch.id).toBe('string')
      expect(batch).toMatchObject({ status: 'APPLIED', fieldSize: 2 })
      expect(batch.organizationId).toBe(batch.scope === 'GLOBAL' ? null : String(organizationId))
      expect(batch.changes.map((item: { appliedDelta: number }) => item.appliedDelta)).toEqual([48, -48])
    }
    const frozen = await prisma.contestParticipant.findMany({ where: { contestId: contest.id } })
    expect(frozen).toHaveLength(2)
    expect(frozen.every(item => item.organizationIdSnapshot === (scope === 'BOTH' ? String(organizationId) : null))).toBe(true)

    const secondSubmission = await prisma.submission.findFirstOrThrow({ where: { canonicalContestId: contest.id, userId: second.user.id } })
    await prisma.judgeRun.update({ where: { id: secondSubmission.currentJudgeRunId! }, data: { result: 'accepted', score: 100 } })
    expect(await prisma.$transaction(tx => ensureContestRejudgeBarrierTx(tx, contest.id))).toBe(true)
    const firstToken = generateTestToken({ userId: first.user.id, username: first.user.username, accountRole: first.user.accountRole })
    const denied = await createAuthenticatedRequest(app, firstToken).post(`/api/contests/${contest.id}/rating/rebuild`)
    expect(denied.status).toBe(403)
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.id, status: 'SUPERSEDED' } })).toBe(0)

    const rebuilt = await createAuthenticatedRequest(app, token).post(`/api/contests/${contest.id}/rating/rebuild`)
    expect(rebuilt.status, JSON.stringify(rebuilt.body)).toBe(200)
    expect(rebuilt.body.data.standing.revision).toBe(2)
    for (const batch of rebuilt.body.data.batches) {
      expect(batch).toMatchObject({ status: 'APPLIED', fieldSize: 2 })
      expect(batch.changes).toHaveLength(2)
      expect(batch.changes.every((item: { appliedDelta: number }) => item.appliedDelta === 0)).toBe(true)
    }
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.id, status: 'SUPERSEDED' } })).toBe(batches.length)
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: contest.id } })).toBe(2)
    const accounts = await prisma.ratingAccount.findMany()
    expect(accounts).toHaveLength(batches.length * 2)
    expect(accounts.every(item => item.rating === 1500 && item.ratedContestCount === 1)).toBe(true)
  })

  it('冻结计分摘要错误时回滚全部榜单与积分事实', async () => {
    const contest = await createFinishedContest()
    await prisma.contestRatingConfig.update({ where: { contestId: contest.id }, data: { rulesHash: '0'.repeat(64) } })
    const response = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('RATING_SCORING_RULES_HASH_MISMATCH')
    expect(await prisma.contestStandingSnapshot.count()).toBe(0)
    expect(await prisma.contestParticipant.count()).toBe(0)
    expect(await prisma.ratingBatch.count()).toBe(0)
    expect(await prisma.ratingAccount.count()).toBe(0)
    expect(await prisma.ratingChange.count()).toBe(0)
    expect((await prisma.contest.findUniqueOrThrow({ where: { id: contest.id } })).finalizationStatus).toBe('JUDGING')
  })

  it('accepts canonical Contest.id for rating routes', async () => {
    const contest = await createFinishedContest()
    const response = await createAuthenticatedRequest(app, managerToken)
      .get('/api/contests/' + contest.canonicalContestId + '/rating-config')
      .set('X-OI-Organization-ID', String(organizationId))

    expect(response.status, JSON.stringify(response.body)).toBe(200)
  })

  it('binds contest rating management routes to the active organization context', async () => {
    const contest = await createFinishedContest({ title: 'Rating context guarded contest' })
    const otherSchool = (await createTestSchoolWithPrincipal(`Rating route context ${crypto.randomUUID()}`)).school
    const membership = await prisma.organizationMembership.create({
      data: {
        organizationId: otherSchool.organizationId!,
        userId: manager.user.id,
        memberRole: 'teacher',
        relationType: 'employee',
        status: 'active',
        joinedAt: new Date(),
        RoleAssignments: { create: { roleKey: 'teacher', source: 'test_fixture' } },
      },
    })
    await prisma.organizationTeacherProfile.create({
      data: { id: crypto.randomUUID(), membershipId: membership.id, name: '跨校 Rating 比赛管理员', status: 'active' },
    })

    const wrongConfig = await createAuthenticatedRequest(app, managerToken)
      .get(`/api/contests/${contest.id}/rating-config`)
      .set('X-OI-Organization-ID', String(otherSchool.organizationId!))
    expect(wrongConfig.status).toBe(404)

    const wrongFinalize = await createAuthenticatedRequest(app, managerToken)
      .post(`/api/contests/${contest.id}/finalize`)
      .set('X-OI-Organization-ID', String(otherSchool.organizationId!))
    expect(wrongFinalize.status).toBe(404)

    const correctConfig = await createAuthenticatedRequest(app, managerToken)
      .get(`/api/contests/${contest.id}/rating-config`)
      .set('X-OI-Organization-ID', String(organizationId))
    expect(correctConfig.status).toBe(200)
  })

  it('freezes config after the contest starts and rejects ordinary users from global rating', async () => {
    const future = await createContestRuntimeFixture({ data: { title: 'Future contest', format: 'oi', type: 'contest', scope: 'campus', organizationId, startTime: new Date(Date.now() + 3600_000), endTime: new Date(Date.now() + 7200_000), status: 'upcoming', createdBy: manager.user.id } })
    const global = await createAuthenticatedRequest(app, managerToken).put(`/api/contests/${future.id}/rating-config`).set('X-OI-Organization-ID', String(organizationId)).send({ scope: 'GLOBAL', expectedRevision: 0 })
    expect(global.status).toBe(403)
    const organization = await createAuthenticatedRequest(app, managerToken).put(`/api/contests/${future.id}/rating-config`).set('X-OI-Organization-ID', String(organizationId)).send({ scope: 'ORGANIZATION', expectedRevision: 0, organizationMinParticipants: 2 })
    expect(organization.status).toBe(200)
    await prisma.contestRatingConfig.update({ where: { contestId: future.canonicalContestId }, data: { lockedAt: new Date() } })
    const frozen = await createAuthenticatedRequest(app, managerToken).put(`/api/contests/${future.id}/rating-config`).set('X-OI-Organization-ID', String(organizationId)).send({ scope: 'NONE', expectedRevision: 1 })
    expect(frozen.status).toBe(409)
    expect(frozen.body.code).toBe('RATING_CONFIG_FROZEN')
  })

  it('rejects GLOBAL and BOTH for an organization contest even when the actor is a platform administrator', async () => {
    const platformAdmin = await createTestUser({ accountRole: 'platform_admin' })
    const platformMembership = await prisma.organizationMembership.create({ data: {
      organizationId, userId: platformAdmin.user.id,
      memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date(),
    } })
    await prisma.organizationMembershipRole.create({ data: {
      membershipId: platformMembership.id, roleKey: 'teacher',
      source: 'test', grantedBy: String(manager.user.id),
    } })
    const platformToken = generateTestToken({ userId: platformAdmin.user.id, username: platformAdmin.user.username, accountRole: platformAdmin.user.accountRole })
    const future = await createContestRuntimeFixture({ data: { title: 'Organization-only rating contest', format: 'oi', type: 'contest', scope: 'campus', organizationId, startTime: new Date(Date.now() + 3600_000), endTime: new Date(Date.now() + 7200_000), status: 'upcoming', createdBy: platformAdmin.user.id } })

    for (const scope of ['GLOBAL', 'BOTH']) {
      const response = await createAuthenticatedRequest(app, platformToken).put(`/api/contests/${future.id}/rating-config`).set('X-OI-Organization-ID', String(organizationId)).send({ scope, expectedRevision: 0 })
      expect(response.status).toBe(422)
      expect(response.body.code).toBe('GLOBAL_RATING_CONTEST_SCOPE_INVALID')
    }

    const config = await createAuthenticatedRequest(app, platformToken).get(`/api/contests/${future.id}/rating-config`).set('X-OI-Organization-ID', String(organizationId))
    expect(config.status, JSON.stringify(config.body)).toBe(200)
    expect(config.body.data).toMatchObject({ context: 'organization', allowedScopes: ['NONE', 'ORGANIZATION'] })
  })

  it('allows only NONE for a personal-team contest', async () => {
    const team = await createTestTeam({ organizationId: null, ownerId: manager.user.id, ownerType: 'teacher', scope: 'personal' })
    const future = await createContestRuntimeFixture({ data: { title: 'Personal team contest', format: 'icpc', type: 'contest', scope: 'personal', teamId: team.id, startTime: new Date(Date.now() + 3600_000), endTime: new Date(Date.now() + 7200_000), status: 'upcoming', createdBy: manager.user.id } })
    const personalToken = generateTestToken({ userId: manager.user.id, username: manager.user.username, accountRole: manager.user.accountRole })
    const config = await createAuthenticatedRequest(app, personalToken).get(`/api/contests/${future.id}/rating-config`)
    expect(config.status, JSON.stringify(config.body)).toBe(200)
    expect(config.body.data).toMatchObject({ context: 'personal_team', allowedScopes: ['NONE'] })

    const response = await createAuthenticatedRequest(app, personalToken).put(`/api/contests/${future.id}/rating-config`).send({ scope: 'ORGANIZATION', expectedRevision: 0 })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('TEAM_ACM_RATING_UNSUPPORTED')
  })

  it('requires and freezes an explicit organization snapshot for multi-organization BOTH participation', async () => {
    const otherSchool = (await createTestSchoolWithPrincipal(`Rating secondary ${crypto.randomUUID()}`)).school
    const otherOrganizationId = otherSchool.organizationId!
    for (const user of [first, second]) {
      await prisma.organizationMembership.create({ data: {
        organizationId: otherOrganizationId, userId: user.user.id,
        memberRole: 'student', relationType: 'enrolled', status: 'active', joinedAt: new Date(),
      } })
    }
    const contest = await createContestRuntimeFixture({ data: {
      title: 'Platform BOTH contest', format: 'ioi', type: 'contest', scope: 'platform',
      startTime: new Date(Date.now() - 3600_000), endTime: new Date(Date.now() + 3600_000),
      status: 'ongoing', createdBy: manager.user.id,
    } })
    await prisma.contestRatingConfig.create({ data: {
      contestId: contest.canonicalContestId, scope: 'BOTH', track: 'IOI',
      scoringRules: { problemPolicy: 'BEST_SUBMISSION' }, rulesHash: 'both-fixture', createdBy: String(manager.user.id),
    } })
    const firstToken = generateTestToken({ userId: first.user.id, username: first.user.username, accountRole: first.user.accountRole })

    const initial = await createAuthenticatedRequest(app, firstToken).get(`/api/contests/${contest.id}/rating-participation`)
    expect(initial.status).toBe(200)
    expect(initial.body.data).toMatchObject({
      scope: 'BOTH', context: 'platform', selectedOrganizationId: null,
      requiresExplicitSelection: true, canChange: true, locked: false,
    })
    expect(initial.body.data.organizations.map((item: any) => item.id).sort()).toEqual([String(organizationId), String(otherOrganizationId)].sort())

    for (const invalidOrganizationId of ['2147483647', crypto.randomUUID()]) {
      const invalid = await createAuthenticatedRequest(app, firstToken).put(`/api/contests/${contest.id}/rating-participation`).send({ organizationId: invalidOrganizationId })
      expect(invalid.status).toBe(422)
      expect(invalid.body.code).toBe('RATING_ORGANIZATION_INVALID')
    }

    const selected = await createAuthenticatedRequest(app, firstToken).put(`/api/contests/${contest.id}/rating-participation`).send({ organizationId: String(organizationId) })
    expect(selected.status).toBe(200)
    expect(selected.body.data).toMatchObject({ selectedOrganizationId: String(organizationId), selectionPersisted: true, canChange: true })
    const changed = await createAuthenticatedRequest(app, firstToken).put(`/api/contests/${contest.id}/rating-participation`).send({ organizationId: String(otherOrganizationId) })
    expect(changed.status).toBe(200)
    expect(changed.body.data.selectedOrganizationId).toBe(String(otherOrganizationId))

    await prisma.$transaction(tx => lockRatingParticipantTx(tx, contest, String(first.user.id), new Date()))
    const participant = await prisma.contestParticipant.findFirstOrThrow({ where: { contestId: contest.canonicalContestId, userId: String(first.user.id) } })
    expect(participant).toMatchObject({ organizationIdSnapshot: String(otherOrganizationId), ratingStatus: 'RATING_LOCKED' })
    expect(participant.firstSubmissionAt).not.toBeNull()

    const frozen = await createAuthenticatedRequest(app, firstToken).put(`/api/contests/${contest.id}/rating-participation`).send({ organizationId: String(organizationId) })
    expect(frozen.status).toBe(409)
    expect(frozen.body.code).toBe('RATING_PARTICIPATION_FROZEN')

    await expect(prisma.$transaction(tx => lockRatingParticipantTx(tx, contest, String(second.user.id), new Date())))
      .rejects.toMatchObject({ code: 'RATING_ORGANIZATION_SELECTION_REQUIRED' })
    expect(await prisma.contestParticipant.findFirst({ where: { contestId: contest.canonicalContestId, userId: String(second.user.id) } })).toBeNull()
  })

  it('allows GLOBAL participation without an organization and fixes organization contests automatically', async () => {
    const globalContest = await createContestRuntimeFixture({ data: {
      title: 'Platform GLOBAL contest', format: 'oi', type: 'contest', scope: 'platform',
      startTime: new Date(Date.now() - 3600_000), endTime: new Date(Date.now() + 3600_000),
      status: 'ongoing', createdBy: manager.user.id,
    } })
    await prisma.contestRatingConfig.create({ data: {
      contestId: globalContest.canonicalContestId, scope: 'GLOBAL', track: 'OI',
      scoringRules: { problemPolicy: 'LAST_SUBMISSION' }, rulesHash: 'global-fixture', createdBy: String(manager.user.id),
    } })
    await prisma.$transaction(tx => lockRatingParticipantTx(tx, globalContest, String(first.user.id), new Date()))
    expect(await prisma.contestParticipant.findFirst({ where: { contestId: globalContest.canonicalContestId, userId: String(first.user.id) } }))
      .toMatchObject({ organizationIdSnapshot: null, ratingStatus: 'RATING_LOCKED' })

    const organizationContest = await createContestRuntimeFixture({ data: {
      title: 'Fixed organization contest', format: 'oi', type: 'contest', scope: 'campus', organizationId,
      startTime: new Date(Date.now() - 3600_000), endTime: new Date(Date.now() + 3600_000),
      status: 'ongoing', createdBy: manager.user.id,
    } })
    await prisma.contestRatingConfig.create({ data: {
      contestId: organizationContest.canonicalContestId, scope: 'ORGANIZATION', track: 'OI',
      scoringRules: { problemPolicy: 'LAST_SUBMISSION' }, rulesHash: 'organization-fixture', createdBy: String(manager.user.id),
    } })
    await prisma.$transaction(tx => lockRatingParticipantTx(tx, organizationContest, String(second.user.id), new Date()))
    expect(await prisma.contestParticipant.findFirst({ where: { contestId: organizationContest.canonicalContestId, userId: String(second.user.id) } }))
      .toMatchObject({ organizationIdSnapshot: String(organizationId), ratingStatus: 'RATING_LOCKED' })
  })

  it('binds organization rating leaderboards to the active organization context', async () => {
    const otherSchool = (await createTestSchoolWithPrincipal(`Rating context ${crypto.randomUUID()}`)).school
    const membership = await prisma.organizationMembership.create({
      data: {
        organizationId: otherSchool.organizationId!,
        userId: manager.user.id,
        memberRole: 'teacher',
        relationType: 'employee',
        status: 'active',
        joinedAt: new Date(),
        RoleAssignments: { create: { roleKey: 'teacher', source: 'test_fixture' } },
      },
    })
    await prisma.organizationTeacherProfile.create({
      data: { id: crypto.randomUUID(), membershipId: membership.id, name: '跨校 Rating 管理员', status: 'active' },
    })

    const wrongContext = await createAuthenticatedRequest(app, managerToken)
      .get(`/api/ratings/organizations/${otherSchool.organizationId}/OI`)
      .set('X-OI-Organization-ID', String(organizationId))
    expect(wrongContext.status).toBe(403)
    expect(wrongContext.body.code).toBe('ORGANIZATION_RATING_ACCESS_DENIED')

    const correctContext = await createAuthenticatedRequest(app, managerToken)
      .get(`/api/ratings/organizations/${otherSchool.organizationId}/OI`)
      .set('X-OI-Organization-ID', String(otherSchool.organizationId!))
    expect(correctContext.status).toBe(200)
  })

  it('keeps Rating history private to the authenticated user', async () => {
    const firstToken = generateTestToken({ userId: first.user.id, username: first.user.username, accountRole: first.user.accountRole })
    const own = await createAuthenticatedRequest(app, firstToken).get(`/api/ratings/users/${first.user.id}/history?track=OI`)
    expect(own.status).toBe(200)

    const other = await createAuthenticatedRequest(app, firstToken).get(`/api/ratings/users/${second.user.id}/history?track=OI`)
    expect(other.status).toBe(403)
    expect(other.body.code).toBe('RATING_HISTORY_ACCESS_DENIED')
  })

  it('returns competition ranks across ties and preserves full-pool rank when filtering', async () => {
    const fourth = await createTestUser({ organization: { role: 'student', organizationId: organizationId } })
    const pool = await prisma.ratingPool.create({ data: { scopeType: 'GLOBAL', organizationId: null, track: 'OI' } })
    const rows = [
      [manager.user.id, 1700],
      [first.user.id, 1600],
      [second.user.id, 1600],
      [fourth.user.id, 1500],
    ] as const
    await prisma.ratingAccount.createMany({ data: rows.map(([userId, rating]) => ({ poolId: pool.id, userId, rating, peakRating: rating })) })
    const firstToken = generateTestToken({ userId: first.user.id, username: first.user.username, accountRole: first.user.accountRole })

    const leaderboard = await createAuthenticatedRequest(app, firstToken).get('/api/ratings/global/OI')
    expect(leaderboard.status).toBe(200)
    expect(leaderboard.body.data.items.map((item: any) => item.rank)).toEqual([1, 2, 2, 4])

    const filtered = await createAuthenticatedRequest(app, firstToken).get(`/api/ratings/global/OI?q=${encodeURIComponent(fourth.user.username)}`)
    expect(filtered.status).toBe(200)
    expect(filtered.body.data.items).toHaveLength(1)
    expect(filtered.body.data.items[0]).toMatchObject({ userId: fourth.user.id, rank: 4 })
  })

  it('audits participant disposition and serializes it with finalization', async () => {
    const contest = await createFinishedContest()
    await prisma.contestParticipant.createMany({ data: [first, second].map(user => ({
      id: crypto.randomUUID(), contestId: contest.canonicalContestId, userId: String(user.user.id), userType: 'student',
      organizationIdSnapshot: String(organizationId), ratingStatus: 'RATING_LOCKED', firstSubmissionAt: new Date(), ratingLockedAt: new Date(),
    })) })

    const [disposition, finalization] = await Promise.all([
      createAuthenticatedRequest(app, managerToken).patch(`/api/contests/${contest.id}/rating-participants/${second.user.id}`).set('X-OI-Organization-ID', String(organizationId)).send({ disposition: 'EXCLUDE', reason: '竞赛纪律人工复核排除' }),
      createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/finalize`).set('X-OI-Organization-ID', String(organizationId)),
    ])
    expect(finalization.status).toBe(200)
    expect([200, 409]).toContain(disposition.status)

    const participant = await prisma.contestParticipant.findFirstOrThrow({ where: { contestId: contest.canonicalContestId, userId: String(second.user.id) } })
    const audit = await prisma.organizationAuditLog.findFirst({ where: { organizationId, action: 'contest_rating_participant_disposition_updated', targetUserId: String(second.user.id) } })
    if (disposition.status === 200) {
      expect(participant.ratingDisposition).toBe('EXCLUDE')
      expect(audit).not.toBeNull()
    } else {
      expect(disposition.body.code).toBe('CONTEST_RATING_DISPOSITION_FROZEN')
      expect(participant.ratingDisposition).toBe('NORMAL')
      expect(audit).toBeNull()
    }
    expect((await prisma.contest.findUniqueOrThrow({ where: { id: contest.canonicalContestId } })).finalizationStatus).toBe('FINALIZED')
  })

  it('automatically finalizes due rated contests and is idempotent', async () => {
    const contest = await createFinishedContest({ title: 'Scheduler-rated contest' })
    const firstRun = await processDueContestRatings()
    expect(firstRun).toMatchObject({ scanned: 1, finalized: 1, waiting: 0, failed: 0 })
    expect((await prisma.contest.findUniqueOrThrow({ where: { id: contest.canonicalContestId } })).finalizationStatus).toBe('FINALIZED')
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)

    const secondRun = await processDueContestRatings()
    expect(secondRun).toMatchObject({ scanned: 0, finalized: 0, waiting: 0, failed: 0 })
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.canonicalContestId } })).toBe(1)
  })

  it('blocks a later contest until the earlier contest in the same pool is settled', async () => {
    const earlier = await createFinishedContest({ title: 'Earlier rated contest', startHoursAgo: 5, endHoursAgo: 4 })
    const later = await createFinishedContest({ title: 'Later rated contest', startHoursAgo: 3, endHoursAgo: 2 })

    const blocked = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${later.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))
    expect(blocked.status).toBe(409)
    expect(blocked.body.code).toBe('EARLIER_RATED_CONTEST_PENDING')
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: later.canonicalContestId } })).toBe(0)

    expect((await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${earlier.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))).status).toBe(200)
    expect((await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${later.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))).status).toBe(200)
    const batches = await prisma.ratingBatch.findMany({ where: { contestId: { in: [earlier.canonicalContestId, later.canonicalContestId] } }, orderBy: { sequenceAt: 'asc' } })
    expect(batches).toHaveLength(2)
    expect(batches[0].contestId).toBe(earlier.canonicalContestId)
    expect(batches[1].contestId).toBe(later.canonicalContestId)
  })

  it('creates a new standing and superseding batch when a finalized contest is rebuilt', async () => {
    const contest = await createFinishedContest()
    const finalized = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/finalize`).set('X-OI-Organization-ID', String(organizationId))
    expect(finalized.status).toBe(200)
    const secondSubmission = await prisma.submission.findFirstOrThrow({ where: { canonicalContestId: contest.canonicalContestId, userId: second.user.id } })
    if (!secondSubmission.currentJudgeRunId) throw new Error('Current JudgeRun missing')
    await prisma.judgeRun.update({ where: { id: secondSubmission.currentJudgeRunId }, data: { score: 100, result: 'accepted' } })
    expect(await prisma.$transaction(tx => ensureContestRejudgeBarrierTx(tx, contest.canonicalContestId))).toBe(true)

    const rebuilt = await createAuthenticatedRequest(app, managerToken).post(`/api/contests/${contest.id}/rating/rebuild`).set('X-OI-Organization-ID', String(organizationId))
    expect(rebuilt.status).toBe(200)
    expect(rebuilt.body.data.finalizationStatus).toBe('FINALIZED')
    expect(rebuilt.body.data.standing.revision).toBe(2)
    expect(await prisma.contestStandingSnapshot.count({ where: { contestId: contest.canonicalContestId } })).toBe(2)
    expect(await prisma.ratingBatch.count({ where: { contestId: contest.canonicalContestId, status: 'SUPERSEDED' } })).toBe(1)
    const active = await prisma.ratingBatch.findMany({ where: { contestId: contest.canonicalContestId, status: 'APPLIED' }, include: { Changes: true } })
    expect(active).toHaveLength(1)
    expect(active[0].batchRevision).toBe(2)
    expect(active[0].Changes.every(change => change.appliedDelta === 0)).toBe(true)
  })
})
