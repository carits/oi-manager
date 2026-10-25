import crypto from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { recordPromotedContribution } from '../src/modules/contribution/application/contribution-reward.service'
import { postCarits } from '../src/modules/carits/application/carits-ledger.service'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken, generateTokenFromUser } from './helpers/testToken'
import { createTestProblem } from './helpers/problemListHelpers'

let fixtureId = 2_000_000
function nextFixtureId() { return ++fixtureId }

const app = createTestApp()

describe('contribution economy HTTP permissions', () => {
  let user: Awaited<ReturnType<typeof createTestUser>>
  let platformAdmin: Awaited<ReturnType<typeof createTestUser>>
  let superAdmin: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    user = await createTestUser()
    platformAdmin = await createTestUser({ accountRole: 'platform_admin' })
    superAdmin = await createTestUser({ accountRole: 'super_admin' })
  })

  async function createPendingContribution() {
    const id = nextFixtureId()
    await prisma.contributionEvent.create({ data: {
      id, actorUserId: user.user.id, type: 'candidate_promoted', sourceType: 'testcase_candidate', sourceId: crypto.randomUUID(),
      score: 100, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: `http:${id}`,
      status: 'pending', occurredAt: new Date(), evidence: {
        candidateSource: 'direct_data', selectionMode: 'emergency',
        rewardCarits: '20', organizationRewardCarits: '0',
      },
    } })
    return id
  }

  it('keeps platform auditors read-only and lets only super administrators decide', async () => {
    const contributionId = await createPendingContribution()
    const userClient = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))
    const superClient = createAuthenticatedRequest(app, generateTokenFromUser(superAdmin.user))

    expect((await userClient.get('/api/platform/contributions')).status).toBe(403)
    expect((await platformClient.get('/api/platform/contributions')).status).toBe(200)
    expect((await platformClient.post(`/api/platform/contributions/${contributionId}/accept`).send()).status).toBe(403)
    expect((await superClient.post(`/api/platform/contributions/${contributionId}/accept`).send()).status).toBe(200)
    expect((await prisma.contributionRewardDelivery.count({ where: { contributionId } }))).toBe(1)
  })

  it('paginates personal and platform contribution records without hiding the pending total', async () => {
    const acceptedIds: number[] = []
    for (let index = 0; index < 3; index += 1) {
      const id = nextFixtureId()
      acceptedIds.push(id)
      await prisma.contributionEvent.create({ data: {
        id, actorUserId: user.user.id, type: 'candidate_promoted', sourceType: 'testcase_candidate', sourceId: crypto.randomUUID(),
        score: 100, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: `pagination-accepted:${id}`,
        status: 'accepted', occurredAt: new Date(Date.now() + index), acceptedAt: new Date(Date.now() + index),
        evidence: { rewardCarits: '20', organizationRewardCarits: '0' },
      } })
    }
    await createPendingContribution()
    const userClient = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))

    const personal = await userClient.get('/api/contributions/me/events?page=2&pageSize=2')
    expect(personal.status).toBe(200)
    expect(personal.body.data).toMatchObject({ page: 2, pageSize: 2, total: 4, totalPages: 2 })
    expect(personal.body.data.items).toHaveLength(2)
    expect(personal.body.data.items.every((item: any) => acceptedIds.includes(item.id))).toBe(true)
    const personalFirstPage = await userClient.get('/api/contributions/me/events?page=1&pageSize=2')
    expect(personalFirstPage.body.data.items.some((item: any) => item.status === 'pending')).toBe(true)

    const audit = await platformClient.get('/api/platform/contributions?status=accepted&page=1&pageSize=2')
    expect(audit.status).toBe(200)
    expect(audit.body.data).toMatchObject({ page: 1, pageSize: 2, total: 3, totalPages: 2, pending: 1 })
    expect(audit.body.data.items).toHaveLength(2)
    expect(audit.body.data.items.every((item: any) => item.status === 'accepted')).toBe(true)
  })

  it('searches and paginates contribution rankings through the shared ranking contract', async () => {
    const other = await createTestUser()
    const now = new Date()
    await prisma.contributionEvent.createMany({ data: [
      {
        id: nextFixtureId(), actorUserId: user.user.id, type: 'candidate_promoted', sourceType: 'testcase_candidate', sourceId: crypto.randomUUID(),
        score: 100, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: `ranking:${user.user.id}`,
        status: 'accepted', occurredAt: now, acceptedAt: now, evidence: {},
      },
      {
        id: nextFixtureId(), actorUserId: other.user.id, type: 'hack_promoted', sourceType: 'testcase_candidate', sourceId: crypto.randomUUID(),
        score: 150, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: `ranking:${other.user.id}`,
        status: 'accepted', occurredAt: now, acceptedAt: now, evidence: {},
      },
    ] })
    const client = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const page = await client.get('/api/contributions/rankings/users?page=1&pageSize=1')
    expect(page.status).toBe(200)
    expect(page.body.data).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 })
    expect(page.body.data.items).toHaveLength(1)
    expect(page.body.data.items[0]).toMatchObject({ userId: other.user.id, contributionScore: 150 })

    const filtered = await client.get(`/api/contributions/rankings/users?q=${encodeURIComponent(user.user.username)}`)
    expect(filtered.status).toBe(200)
    expect(filtered.body.data.items).toHaveLength(1)
    expect(filtered.body.data.items[0]).toMatchObject({ userId: user.user.id, contributionScore: 100 })
  })

  it('lets platform auditors inspect bound Candidate and slot evidence through the audit API', async () => {
    const problem = await createTestProblem({ ownerId: user.user.id, title: '贡献证据测试题' })
    const promotedGraphHash = 'b'.repeat(64)
    const candidateId = crypto.randomUUID()
    await prisma.testcaseCandidate.create({ data: {
      id: candidateId, problemId: problem.id, source: 'hack', targetRole: 'hack_gate', status: 'PROMOTED',
      evaluationStage: 'completed', inputSha256: '1'.repeat(64), outputSha256: '2'.repeat(64),
      inputSize: 4, outputSize: 2, inputFileName: 'hack.in', outputFileName: 'hack.out',
      createdBy: String(user.user.id), promotedGraphHash, promotedAt: new Date(),
    } })
    const event = await prisma.$transaction(tx => recordPromotedContribution(tx, {
      candidateId, promotedGraphHash, selectionMode: 'auto',
    }))
    expect(event).not.toBeNull()
    const contributionId = event!.id
    expect(event!.evidence).toMatchObject({ problemId: problem.id, candidateId, promotedGraphHash })
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))
    const userClient = createAuthenticatedRequest(app, generateTokenFromUser(user.user))

    expect((await userClient.get(`/api/platform/contributions/${contributionId}/evidence?kind=candidate`)).status).toBe(403)
    const candidate = await platformClient.get(`/api/platform/contributions/${contributionId}/evidence?kind=candidate`)
    expect(candidate.status).toBe(200)
    expect(candidate.body.data).toMatchObject({ kind: 'candidate', problemId: problem.id, candidate: { id: candidateId, promotedGraphHash } })
    await prisma.problemTestSetSlot.create({ data: {
      problemId: problem.id, slot: 'EVOLVING', mode: 'acm', source: 'hack', judgeConfig: '{"mode":"acm","cases":[]}',
      judgeConfigHash: 'a'.repeat(64), graphHash: promotedGraphHash, materializedPath: 'slots/evolving', fencingToken: 1,
    } })
    const personal = await userClient.get('/api/contributions/me/events')
    expect(personal.status).toBe(200)
    expect(personal.body.data.items).toContainEqual(expect.objectContaining({
      id: contributionId, sourceId: candidateId,
    }))
    expect(personal.body.data.items.find((item: { id: number }) => item.id === contributionId)).not.toHaveProperty('evidence')
    const audit = await platformClient.get('/api/platform/contributions')
    expect(audit.status).toBe(200)
    expect(audit.body.data.items).toContainEqual(expect.objectContaining({
      id: contributionId, problem: expect.objectContaining({ id: problem.id, title: problem.title }),
    }))
    const detail = await platformClient.get('/api/platform/contributions/' + contributionId)
    expect(detail.status).toBe(200)
    expect(detail.body.data).toMatchObject({ id: contributionId, evidence: { problemId: problem.id } })
    const evolving = await platformClient.get('/api/platform/contributions/' + contributionId + '/evidence?kind=evolving')
    expect(evolving.status).toBe(200)
    expect(evolving.body.data).toMatchObject({ kind: 'evolving', problemId: problem.id, graphHash: promotedGraphHash, isCurrent: true })
  })

  it('rejects malformed numeric identities and mismatched immutable evidence without mutating facts', async () => {
    const problem = await createTestProblem({ ownerId: user.user.id })
    const otherProblem = await createTestProblem({ ownerId: user.user.id })
    const candidateId = crypto.randomUUID(), promotedGraphHash = 'b'.repeat(64)
    await prisma.testcaseCandidate.create({ data: {
      id: candidateId, problemId: problem.id, source: 'hack', targetRole: 'hack_gate', status: 'PROMOTED',
      evaluationStage: 'completed', inputSha256: '1'.repeat(64), outputSha256: '2'.repeat(64),
      inputSize: 4, outputSize: 2, inputFileName: 'hack.in', outputFileName: 'hack.out',
      createdBy: String(user.user.id), promotedGraphHash, promotedAt: new Date(),
    } })
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))
    const variants = [
      { problemId: String(problem.id), promotedGraphHash },
      { problemId: 0, promotedGraphHash },
      { problemId: 1.5, promotedGraphHash },
      { problemId: 2_147_483_648, promotedGraphHash },
      { problemId: otherProblem.id, promotedGraphHash },
      { problemId: problem.id, promotedGraphHash: 'c'.repeat(64) },
    ]
    const originalCandidate = await prisma.testcaseCandidate.findUniqueOrThrow({ where: { id: candidateId } })
    for (const evidence of variants) {
      const event = await prisma.contributionEvent.create({ data: {
        actorUserId: user.user.id, type: 'hack_promoted', sourceType: 'testcase_candidate', sourceId: candidateId,
        score: 150, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: crypto.randomUUID(),
        status: 'pending', occurredAt: new Date(), evidence: { ...evidence, candidateId },
      } })
      for (const kind of ['candidate', 'evolving']) {
        const response = await platformClient.get('/api/platform/contributions/' + event.id + '/evidence?kind=' + kind)
        expect(response.status).toBe(409)
        expect(response.body.code).toBe('CONTRIBUTION_EVIDENCE_INVALID')
      }
      expect(await prisma.contributionEvent.findUniqueOrThrow({ where: { id: event.id } })).toEqual(event)
      expect(await prisma.contributionRewardDelivery.count({ where: { contributionId: event.id } })).toBe(0)
    }
    expect(await prisma.testcaseCandidate.findUniqueOrThrow({ where: { id: candidateId } })).toEqual(originalCandidate)
  })

  it('uses the authenticated user for purchases and preserves HTTP idempotency', async () => {
    await postCarits({
      type: 'test_reward', idempotencyKey: `http-reward:${crypto.randomUUID()}`,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'REWARD_POOL' }, amount: -20n, allowNegative: true },
        { owner: { ownerType: 'USER', userId: user.user.id }, amount: 20n },
      ],
    })
    const client = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const key = crypto.randomUUID()
    const first = await client.post('/api/resources/evaluation-credits/purchase').set('Idempotency-Key', key).send({ packageCode: 'EVAL_5K', userId: superAdmin.user.id })
    const repeated = await client.post('/api/resources/evaluation-credits/purchase').set('Idempotency-Key', key).send({ packageCode: 'EVAL_5K', userId: superAdmin.user.id })
    expect(first.status).toBe(201)
    expect(repeated.status).toBe(201)
    expect(repeated.body.data.id).toBe(first.body.data.id)
    expect(await prisma.resourcePurchase.count({ where: { userId: user.user.id } })).toBe(1)
    expect(await prisma.resourcePurchase.count({ where: { userId: superAdmin.user.id } })).toBe(0)
  })

  it('allows only a super administrator to retry a failed reward delivery', async () => {
    const contributionId = nextFixtureId()
    await prisma.contributionEvent.create({ data: {
      id: contributionId, actorUserId: user.user.id, type: 'candidate_promoted', sourceType: 'testcase_candidate', sourceId: crypto.randomUUID(),
      score: 100, ruleCode: 'canonical_testcase_promoted', ruleVersion: 1, dedupeKey: `retry:${contributionId}`,
      status: 'accepted', occurredAt: new Date(), acceptedAt: new Date(), evidence: { candidateSource: 'direct_data' },
      RewardDelivery: { create: { id: nextFixtureId(), policyCode: 'canonical_testcase_promoted', policyVersion: 1, userCarits: 20n, status: 'failed', attemptCount: 5 } },
    } })
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))
    const superClient = createAuthenticatedRequest(app, generateTokenFromUser(superAdmin.user))
    expect((await platformClient.post(`/api/platform/contributions/${contributionId}/retry-reward`).send()).status).toBe(403)
    expect((await superClient.post(`/api/platform/contributions/${contributionId}/retry-reward`).send()).status).toBe(200)
    expect(await prisma.contributionRewardDelivery.findUniqueOrThrow({ where: { contributionId } })).toMatchObject({ status: 'pending', attemptCount: 0 })
  })

  it('serializes platform ledger amounts and never returns raw BigInt entries', async () => {
    await postCarits({
      type: 'platform_http_test', idempotencyKey: `platform-http:${crypto.randomUUID()}`,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'REWARD_POOL' }, amount: -7n, allowNegative: true },
        { owner: { ownerType: 'USER', userId: user.user.id }, amount: 7n },
      ],
    })
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user)).get('/api/carits/platform')
    expect(response.status).toBe(200)
    const transaction = response.body.data.transactions.find((item: any) => item.type === 'platform_http_test')
    expect(transaction).toBeTruthy()
    expect(transaction).not.toHaveProperty('Entries')
    expect(transaction.entries).toHaveLength(2)
    expect(transaction.entries.every((entry: any) => typeof entry.amount === 'string')).toBe(true)
  })

  it('denies organization wallet access after a school is isolated as legacy', async () => {
    const fixture = await createTestSchoolWithPrincipal(`Legacy wallet ${crypto.randomUUID()}`)
    const principal = await prisma.user.findUniqueOrThrow({ where: { id: fixture.principal.userId } })
    const client = createAuthenticatedRequest(app, generateTestToken({
      userId: principal.id, username: principal.username, accountRole: 'user',
    }), { organizationId: String(fixture.school.organizationId!) })
    expect((await client.get(`/api/carits/organizations/${fixture.school.organizationId}`)).status).toBe(200)
    await prisma.school.update({ where: { id: fixture.school.id }, data: { directoryStatus: 'legacy', nameKey: null } })
    expect((await client.get(`/api/carits/organizations/${fixture.school.organizationId}`)).status).toBe(403)
  })

  it('protects platform AI governance and returns a JSON-safe adjustment ledger', async () => {
    const userClient = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const platformClient = createAuthenticatedRequest(app, generateTokenFromUser(platformAdmin.user))
    expect((await userClient.get('/api/platform-admin/ai/token-usage')).status).toBe(403)

    const invalid = await platformClient.post('/api/platform-admin/ai/token-pool/adjust').send({
      amount: 0,
      reason: '无效调整',
      idempotencyKey: `invalid:${crypto.randomUUID()}`,
    })
    expect(invalid.status).toBe(422)
    expect(invalid.body.code).toBe('API_CONTRACT_REQUEST_INVALID')

    const idempotencyKey = `platform-ai-http:${crypto.randomUUID()}`
    const first = await platformClient.post('/api/platform-admin/ai/token-pool/adjust').send({
      amount: 7,
      reason: '平台 AI 治理接口测试',
      idempotencyKey,
    })
    const repeated = await platformClient.post('/api/platform-admin/ai/token-pool/adjust').send({
      amount: 7,
      reason: '平台 AI 治理接口测试',
      idempotencyKey,
    })
    expect(first.status).toBe(200)
    expect(repeated.status).toBe(200)
    expect(repeated.body.data.id).toBe(first.body.data.id)
    expect(first.body.data).toMatchObject({ type: 'adjust', amount: '7' })
    expect(typeof first.body.data.availableAfter).toBe('string')
    const conflicting = await platformClient.post('/api/platform-admin/ai/token-pool/adjust').send({
      amount: 8,
      reason: '复用幂等键的冲突请求',
      idempotencyKey,
    })
    expect(conflicting.status).toBe(409)
    expect(conflicting.body.code).toBe('IDEMPOTENCY_KEY_REUSED')

    const usage = await platformClient.get('/api/platform-admin/ai/token-usage')
    expect(usage.status).toBe(200)
    expect(usage.body.data.entries.some((entry: { id: string }) => entry.id === first.body.data.id)).toBe(true)
  })
})
