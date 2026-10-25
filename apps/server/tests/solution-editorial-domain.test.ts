import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { cleanupTestdataFixtures, createTestdataFixture } from './helpers/testdataFixture'
import { processSolutionSimilarityJobs, syncSolutionVerificationSubmission } from '../src/modules/solution/solution.service'

const app = createTestApp()

describe('V1 Solution / Editorial Contribution Domain', () => {
  let author: Awaited<ReturnType<typeof createTestUser>>
  let reviewer: Awaited<ReturnType<typeof createTestUser>>
  let problem: { id: number }
  let organizationId: number

  beforeEach(async () => {
    author = await createTestUser({ organization: { role: 'teacher' } })
    reviewer = await createTestUser({ organization: { role: 'school_principal', organizationId: author.organization!.organizationId } })
    organizationId = author.organization!.organizationId
    const id = crypto.randomInt(10_000_000, 2_000_000_000)
    problem = await prisma.problem.create({ data: {
      id, platform: 'carits', problemId: String(id), title: '题解贡献回归',
      ownerId: author.user.id, libraryScope: 'school', libraryKey: `organization:${organizationId}`, organizationId,
      visibility: 'public', status: 'published', publishedAt: new Date(),
      statementType: 'none', solutionType: 'none', description: '# Stable statement\\nSolve the problem.',
    } })
    await createTestdataFixture(problem.id, author.user.id)
  })

  afterEach(cleanupTestdataFixtures)

  function authorClient() {
    return createAuthenticatedRequest(app, generateTokenFromUser(author.user), { organizationId })
  }

  function reviewerClient() {
    return createAuthenticatedRequest(app, generateTokenFromUser(reviewer.user), { organizationId })
  }

  async function createFullContribution() {
    return authorClient().post(`/api/problems/${problem.id}/solution-contributions`).send({
      type: 'COMMUNITY_EDITORIAL', title: 'Dynamic programming editorial',
      summary: 'A complete proof and implementation.', approachKey: 'dynamic-programming',
      contentMarkdown: '# Idea\nWe define a state for every prefix.\n\n# Correctness\nInduction proves every transition is optimal and covers every feasible answer.\n\n# Implementation\nCompute states in increasing order.',
      algorithmTags: ['DP'], complexityTime: 'O(n)', complexityMemory: 'O(n)',
      language: 'cpp17', referenceCode: '#include <bits/stdc++.h>\nint main(){return 0;}',
      sourceType: 'ORIGINAL', licenseAccepted: true, organizationId: String(organizationId),
    })
  }

  async function finalizeVerification(contributionId: number, result = 'accepted', score = 100) {
    const verification = await prisma.solutionVerification.findFirstOrThrow({
      where: { ContributionRevision: { contributionId } }, include: { Submission: { include: { CurrentJudgeRun: true } } },
    })
    const run = verification.Submission!.CurrentJudgeRun!
    await prisma.judgeRun.update({
      where: { id: run.id },
      data: { status: 'FINALIZED', result, score, finalizedAt: new Date() },
    })
    return verification
  }

  it('freezes submitted snapshots, requires independent verified review, and publishes one rewarded version idempotently', async () => {
    const created = await createFullContribution()
    expect(created.status).toBe(201)
    const contributionId = created.body.data.id as number

    const submitted = await authorClient().post(`/api/solution-contributions/${contributionId}/submit`).send()
    expect(submitted.status).toBe(200)
    expect(submitted.body.data.status).toBe('AUTO_CHECKING')
    expect(submitted.body.data.Revisions).toHaveLength(1)
    const globalAdministrator = await createTestUser({ accountRole: 'super_admin' })
    const ordinaryLedger = await createAuthenticatedRequest(app, generateTokenFromUser(globalAdministrator.user))
      .get('/api/submissions?pageSize=100')
    expect(ordinaryLedger.status).toBe(200)
    expect(ordinaryLedger.body.data.submissions).toEqual([])
    expect((await authorClient().patch(`/api/solution-contributions/${contributionId}`).send({ title: 'mutated' })).status).toBe(409)

    const selfReview = await authorClient().post(`/api/review/solution-contributions/${contributionId}/reviews`).send({ decision: 'APPROVE' })
    expect(selfReview.status).toBe(403)
    expect(selfReview.body.code).toBe('SOLUTION_SELF_REVIEW_FORBIDDEN')

    await finalizeVerification(contributionId)
    const refreshed = await authorClient().post(`/api/solution-contributions/${contributionId}/verification/refresh`).send()
    expect(refreshed.body.data.status).toBe('PASSED')
    expect((await prisma.solutionContribution.findUniqueOrThrow({ where: { id: contributionId } })).status).toBe('TECHNICALLY_VALID')

    const pendingReview = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/reviews`).send({ decision: 'APPROVE' })
    expect(pendingReview.status).toBe(409)
    expect(pendingReview.body.code).toBe('SOLUTION_SIMILARITY_PENDING')
    const currentRevision = await prisma.solutionContributionRevision.findFirstOrThrow({ where: { contributionId, revision: 1 } })
    await prisma.solutionSimilarityJob.delete({ where: { contributionRevisionId: currentRevision.id } })
    const repaired = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/similarity/retry`).send()
    expect(repaired.status).toBe(200)
    expect(repaired.body.data.status).toBe('QUEUED')
    expect((await processSolutionSimilarityJobs(10)).ready).toBeGreaterThanOrEqual(1)
    const comparison = await reviewerClient().get(`/api/review/solution-contributions/${contributionId}/similarity-comparison`)
    expect(comparison.status).toBe(200)
    expect(comparison.body.data.matches).toEqual(expect.any(Array))
    expect(await prisma.platformAuditLog.count({ where: { actorUserId: reviewer.user.id, action: 'solution_similarity_comparison_viewed', targetId: String(contributionId) } })).toBe(1)

    const reviewed = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/reviews`).send({
      reviewType: 'CONTENT', decision: 'APPROVE', checklist: { correctness: true, completeness: true }, comment: 'Verified.',
    })
    expect(reviewed.status).toBe(201)
    expect((await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/accept`).send()).status).toBe(200)
    const published = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/publish`).send({ visibilityPolicy: 'PUBLIC' })
    expect(published.status).toBe(201)
    expect(published.body.data.version).toBe(1)

    const replay = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/publish`).send({ visibilityPolicy: 'PUBLIC' })
    expect(replay.status).toBe(201)
    expect(replay.body.data.id).toBe(published.body.data.id)
    expect(await prisma.problemSolutionVersion.count()).toBe(1)
    const outsider = await createTestUser({ organization: { role: 'teacher' } })
    const outsiderClient = createAuthenticatedRequest(app, generateTokenFromUser(outsider.user), { organizationId: outsider.organization!.organizationId })
    expect((await outsiderClient.get(`/api/solution-contributions/${contributionId}`)).status).toBe(404)
    expect((await outsiderClient.post(`/api/review/solution-contributions/${contributionId}/publish`).send()).status).toBe(403)
    expect(await prisma.problemSolutionVersion.count()).toBe(1)
    const event = await prisma.contributionEvent.findFirstOrThrow({ where: { sourceType: 'problem_solution_version', sourceId: String(published.body.data.id) } })
    expect(event).toMatchObject({ status: 'accepted', type: 'solution_published', score: 20, ruleCode: 'solution_reward', ruleVersion: 1 })
    expect(await prisma.contributionRewardDelivery.count({ where: { contributionId: event.id } })).toBe(1)
    expect(await prisma.organizationContributionAttribution.count({ where: { contributionId: event.id, organizationId } })).toBe(1)

    await expect(prisma.solutionReview.update({ where: { id: reviewed.body.data.id }, data: { comment: 'rewritten' } })).rejects.toThrow()
    await expect(prisma.problemSolutionVersion.update({ where: { id: published.body.data.id }, data: { contentMarkdown: 'rewritten' } })).rejects.toThrow()
  })

  it('turns a failed JudgeRun into NEEDS_REVISION and appends a new immutable submission snapshot', async () => {
    const created = await createFullContribution()
    const contributionId = created.body.data.id as number
    await authorClient().post(`/api/solution-contributions/${contributionId}/submit`).send()
    await finalizeVerification(contributionId, 'wrong_answer', 0)
    const refreshed = await authorClient().post(`/api/solution-contributions/${contributionId}/verification/refresh`).send()
    expect(refreshed.body.data.status).toBe('FAILED')
    expect((await prisma.solutionContribution.findUniqueOrThrow({ where: { id: contributionId } })).status).toBe('NEEDS_REVISION')

    expect((await authorClient().patch(`/api/solution-contributions/${contributionId}`).send({
      contentMarkdown: '# Idea\nA corrected state definition.\n\n# Correctness\nThe induction now handles the missing boundary and every transition.\n\n# Implementation\nCompute the corrected recurrence in order.',
      referenceCode: '#include <bits/stdc++.h>\nint main(){return 0;}',
    })).status).toBe(200)
    const resubmitted = await authorClient().post(`/api/solution-contributions/${contributionId}/resubmit`).send()
    expect(resubmitted.status).toBe(200)
    expect(resubmitted.body.data.Revisions.map((item: any) => item.revision)).toEqual([2, 1])
    expect(await prisma.solutionContributionRevision.count({ where: { contributionId } })).toBe(2)
  })

  it('serializes conflicting reviews and compare-and-swaps acceptance', async () => {
    const first = await createFullContribution()
    const firstId = first.body.data.id as number
    await authorClient().post(`/api/solution-contributions/${firstId}/submit`).send()
    await finalizeVerification(firstId)
    await authorClient().post(`/api/solution-contributions/${firstId}/verification/refresh`).send()
    await processSolutionSimilarityJobs(10)
    const conflicting = await Promise.all([
      reviewerClient().post(`/api/review/solution-contributions/${firstId}/reviews`).send({ decision: 'APPROVE' }),
      reviewerClient().post(`/api/review/solution-contributions/${firstId}/reviews`).send({ decision: 'REQUEST_CHANGES', comment: 'Please revise this conflicting review outcome.' }),
    ])
    expect(conflicting.map(item => item.status).sort()).toEqual([201, 409])
    expect(await prisma.solutionReview.count({ where: { contributionId: firstId } })).toBe(1)

    const second = await createFullContribution()
    const secondId = second.body.data.id as number
    await authorClient().post(`/api/solution-contributions/${secondId}/submit`).send()
    await finalizeVerification(secondId)
    await authorClient().post(`/api/solution-contributions/${secondId}/verification/refresh`).send()
    await processSolutionSimilarityJobs(10)
    await reviewerClient().post(`/api/review/solution-contributions/${secondId}/reviews`).send({ decision: 'APPROVE' })
    const accepted = await Promise.all([
      reviewerClient().post(`/api/review/solution-contributions/${secondId}/accept`).send(),
      reviewerClient().post(`/api/review/solution-contributions/${secondId}/accept`).send(),
    ])
    expect(accepted.map(item => item.status).sort()).toEqual([200, 409])
    expect((await prisma.solutionContribution.findUniqueOrThrow({ where: { id: secondId } })).status).toBe('ACCEPTED')
  })

  it('publishes an accepted correction as V2 while retaining the superseded V1 content', async () => {
    const created = await createFullContribution()
    const contributionId = created.body.data.id as number
    await authorClient().post(`/api/solution-contributions/${contributionId}/submit`).send()
    await finalizeVerification(contributionId)
    await authorClient().post(`/api/solution-contributions/${contributionId}/verification/refresh`).send()
    await processSolutionSimilarityJobs(10)
    await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/reviews`).send({ decision: 'APPROVE' })
    await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/accept`).send()
    const first = await reviewerClient().post(`/api/review/solution-contributions/${contributionId}/publish`).send({ visibilityPolicy: 'MANAGER_ONLY' })

    const correction = await authorClient().post(`/api/solutions/${first.body.data.solutionId}/corrections`).send({
      title: 'Corrected complexity explanation',
      contentMarkdown: 'The prior complexity paragraph omitted the initialization cost; this complete replacement fixes it.',
      sourceType: 'ORIGINAL', licenseAccepted: true, organizationId: String(organizationId),
    })
    expect(correction.status).toBe(201)
    const correctionId = correction.body.data.id as number
    const submitted = await authorClient().post(`/api/solution-contributions/${correctionId}/submit`).send()
    expect(submitted.body.data.status).toBe('AUTO_CHECKING')
    await finalizeVerification(correctionId)
    const refreshed = await authorClient().post(`/api/solution-contributions/${correctionId}/verification/refresh`).send()
    expect(refreshed.body.data.status).toBe('PASSED')
    await processSolutionSimilarityJobs(10)
    await reviewerClient().post(`/api/review/solution-contributions/${correctionId}/reviews`).send({ decision: 'APPROVE' })
    await reviewerClient().post(`/api/review/solution-contributions/${correctionId}/accept`).send()
    const second = await reviewerClient().post(`/api/review/solution-contributions/${correctionId}/publish`).send({ visibilityPolicy: 'PUBLIC' })
    expect(second.body.data.version).toBe(2)
    const versions = await prisma.problemSolutionVersion.findMany({ orderBy: { version: 'asc' } })
    expect(versions.map(item => [item.version, item.status])).toEqual([[1, 'SUPERSEDED'], [2, 'PUBLISHED']])
    expect(versions[0].contentMarkdown).toContain('# Idea')
    expect(versions.map(item => item.visibilityPolicy)).toEqual(['MANAGER_ONLY', 'PUBLIC'])
    // 校内题目仅向当前组织有效成员开放；公开题解不得扩大原题访问范围。
    const reader = await createTestUser({ organization: { role: 'teacher', organizationId: author.organization!.organizationId } })
    const readerClient = createAuthenticatedRequest(app, generateTokenFromUser(reader.user))
    const publicCurrent = await readerClient.get(`/api/solutions/${first.body.data.solutionId}`)
      .set('X-OI-Organization-ID', String(organizationId))
    expect(publicCurrent.status).toBe(200)
    const listed = await readerClient.get(`/api/problems/${problem.id}/solutions`)
      .set('X-OI-Organization-ID', String(organizationId))
    for (const payload of [publicCurrent.body.data, listed.body.data]) {
      const serialized = JSON.stringify(payload)
      for (const forbidden of ['"judgeConfig"', '"testdataPath"', '"verificationId"', '"sourceContributionRevisionId"', '"contentHash"', '"statementSnapshotHash"', '"passwordHash"']) {
        expect(serialized).not.toContain(forbidden)
      }
    }
    expect((await readerClient.get(`/api/solutions/${first.body.data.solutionId}/versions/${first.body.data.id}`)
      .set('X-OI-Organization-ID', String(organizationId))).status).toBe(404)
  })

  async function acceptContribution() {
    const created = await createFullContribution()
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.data.id as number
    const submitted = await authorClient().post(`/api/solution-contributions/${id}/submit`).send()
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200)
    await finalizeVerification(id)
    const refreshed = await authorClient().post(`/api/solution-contributions/${id}/verification/refresh`).send()
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200)
    expect(refreshed.body.data.status).toBe('PASSED')
    await processSolutionSimilarityJobs(10)
    const reviewed = await reviewerClient().post(`/api/review/solution-contributions/${id}/reviews`).send({ decision: 'APPROVE' })
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(201)
    const accepted = await reviewerClient().post(`/api/review/solution-contributions/${id}/accept`).send()
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200)
    return id
  }

  it('已发布投稿重复刷新及后台验证回调不能退回技术验证状态', async () => {
    const id = await acceptContribution()
    const published = await reviewerClient().post(`/api/review/solution-contributions/${id}/publish`).send({ visibilityPolicy: 'PUBLIC' })
    expect(published.status, JSON.stringify(published.body)).toBe(201)
    const before = await prisma.solutionContribution.findUniqueOrThrow({ where: { id } })
    const versions = await prisma.problemSolutionVersion.findMany()
    const events = await prisma.contributionEvent.findMany()
    const deliveries = await prisma.contributionRewardDelivery.findMany()
    const verification = await prisma.solutionVerification.findFirstOrThrow({ where: { ContributionRevision: { contributionId: id } } })
    const refreshed = await authorClient().post(`/api/solution-contributions/${id}/verification/refresh`).send()
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200)
    expect(refreshed.body.data.status).toBe('PASSED')
    expect(await prisma.solutionContribution.findUniqueOrThrow({ where: { id } })).toEqual(before)
    await syncSolutionVerificationSubmission(verification.submissionId!)
    expect(await prisma.solutionContribution.findUniqueOrThrow({ where: { id } })).toEqual(before)
    expect(await prisma.problemSolutionVersion.findMany()).toEqual(versions)
    expect(await prisma.contributionEvent.findMany()).toEqual(events)
    expect(await prisma.contributionRewardDelivery.findMany()).toEqual(deliveries)
  })

  it('旧送审版本的迟到验证回调不能覆盖当前重投版本', async () => {
    const created = await createFullContribution()
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const id = created.body.data.id as number
    expect((await authorClient().post(`/api/solution-contributions/${id}/submit`).send()).status).toBe(200)
    const oldVerification = await finalizeVerification(id, 'wrong_answer', 0)
    expect((await authorClient().post(`/api/solution-contributions/${id}/verification/refresh`).send()).body.data.status).toBe('FAILED')
    expect((await authorClient().patch(`/api/solution-contributions/${id}`).send({ title: '修订后重新提交的完整题解' })).status).toBe(200)
    const resubmitted = await authorClient().post(`/api/solution-contributions/${id}/resubmit`).send()
    expect(resubmitted.status, JSON.stringify(resubmitted.body)).toBe(200)
    expect(resubmitted.body.data.status).toBe('AUTO_CHECKING')
    const before = await prisma.solutionContribution.findUniqueOrThrow({ where: { id } })
    const latest = await prisma.solutionVerification.findFirstOrThrow({ where: { ContributionRevision: { contributionId: id, revision: 2 } } })
    await syncSolutionVerificationSubmission(oldVerification.submissionId!)
    expect(await prisma.solutionContribution.findUniqueOrThrow({ where: { id } })).toEqual(before)
    expect(await prisma.solutionVerification.findUniqueOrThrow({ where: { id: latest.id } })).toEqual(latest)
    expect(await prisma.contributionEvent.count()).toBe(0)
  })

  it.each([1, 2, 3])('第 %s 轮并发发布同一采纳版本仅生成一份事实及奖励', async () => {
    const id = await acceptContribution()
    const published = await Promise.all(Array.from({ length: 2 }, () =>
      reviewerClient().post(`/api/review/solution-contributions/${id}/publish`).send({ visibilityPolicy: 'PUBLIC' })))
    expect(published.map(item => item.status), JSON.stringify(published.map(item => item.body))).toEqual([201, 201])
    expect(published[0].body.data.id).toBe(published[1].body.data.id)
    expect(await prisma.problemSolutionVersion.count()).toBe(1)
    const event = await prisma.contributionEvent.findFirstOrThrow({ where: { sourceType: 'problem_solution_version' } })
    expect(event.sourceId).toBe(String(published[0].body.data.id))
    expect(await prisma.contributionEvent.count()).toBe(1)
    expect(await prisma.contributionRewardDelivery.count({ where: { contributionId: event.id } })).toBe(1)
    expect(await prisma.organizationContributionAttribution.count({ where: { contributionId: event.id, organizationId } })).toBe(1)
  })
})
