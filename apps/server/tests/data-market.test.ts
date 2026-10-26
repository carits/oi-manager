import crypto from 'node:crypto'
import { DataMarketContracts } from '@oi-manager/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { postCarits } from '../src/modules/carits/application/carits-ledger.service'
import { createAuthenticatedRequest, createTestApp } from './helpers/testRequest'
import { createTestProblem } from './helpers/problemListHelpers'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'

const app = createTestApp()

describe('V1 data product marketplace on the two-slot TestSet model', () => {
  let manager: Awaited<ReturnType<typeof createTestUser>>
  let buyer: Awaited<ReturnType<typeof createTestUser>>
  let outsider: Awaited<ReturnType<typeof createTestUser>>
  let problemId: number
  let graphHash: string
  let snapshotId: number
  let productId: string

  const client = (user: Awaited<ReturnType<typeof createTestUser>>) =>
    createAuthenticatedRequest(app, generateTokenFromUser({ ...user.user, workspaceMode: 'personal' }))

  async function createQualitySlot(nextGraphHash: string, competition = false) {
    const judgeConfigHash = `judge-${nextGraphHash}`
    await prisma.problemTestSetSlot.upsert({
      where: { problemId_slot: { problemId, slot: 'STABLE' } },
      create: {
        problemId, slot: 'STABLE', mode: 'acm', source: 'market-test',
        judgeConfig: 'mode: acm', judgeConfigHash, graphHash: nextGraphHash,
        materializedPath: `/market/${nextGraphHash}`,
      },
      update: {
        judgeConfig: 'mode: acm', judgeConfigHash, graphHash: nextGraphHash,
        materializedPath: `/market/${nextGraphHash}`,
        fencingToken: { increment: 1 },
      },
    })
    const corpus = await prisma.wrongCorpusRevision.create({ data: {
      problemId: String(problemId), revisionNumber: competition ? 2 : 1, status: 'active',
      sampleCount: 20, clusterCount: 8, evaluationCount: 5, holdoutCount: 3,
      corpusHash: `corpus-${nextGraphHash}`, createdBy: String(manager.user.id),
    } })
    const job = await prisma.qualityEvaluationJob.create({ data: {
      problemId, slot: 'STABLE', graphHash: nextGraphHash,
      corpusRevisionId: corpus.id, qualityRuleVersion: 'QUALITY_RULE_V1',
      ruleConfig: {}, inputSnapshot: {}, inputHash: crypto.randomUUID(),
      featureSchemaHash: 'features', solutionProfileSchemaHash: 'solutions',
      checkerHash: 'checker', judgeConfigHash, status: 'SUCCEEDED',
      createdBy: manager.user.id, finishedAt: new Date(),
    } })
    const snapshot = await prisma.testSetQualitySnapshot.create({ data: {
      problemId, slot: 'STABLE', graphHash: nextGraphHash,
      corpusRevisionId: corpus.id, evaluationJobId: job.id,
      qualityRuleVersion: 'QUALITY_RULE_V1', inputHash: job.inputHash,
      correctnessScore: 30, discriminationScore: competition ? 24 : 22,
      coverageScore: 14, diversityScore: 9, subtaskQualityScore: 8, stabilityScore: 9,
      overallScore: competition ? 94 : 92, confidenceScore: competition ? 90 : 76,
      confidenceLevel: competition ? 'VERY_HIGH' : 'HIGH',
      maturityLevel: competition ? 'MATURE' : 'PROVEN',
      wrongProgramCount: 20, behaviorClusterCount: 8, evaluationClusterCount: 5,
      holdoutClusterCount: 3, weightedKillCoverage: .9, evaluationCoverage: .9,
      holdoutCoverage: .88, featureCoverage: .9, criticalFeatureCoverage: 1,
      qualityStatus: 'READY', evidence: {},
    } })
    return snapshot
  }

  beforeEach(async () => {
    manager = await createTestUser({ accountRole: 'platform_admin' })
    buyer = await createTestUser({ organization: { role: 'student' } })
    outsider = await createTestUser({ organization: { role: 'student' } })
    const problem = await createTestProblem({ ownerId: manager.user.id, title: 'Market quality problem' })
    problemId = problem.id
    graphHash = 'graph-stable-1'
    snapshotId = (await createQualitySlot(graphHash)).id
    await postCarits({
      type: 'test_funding', idempotencyKey: `market-test-funding:${crypto.randomUUID()}`,
      referenceType: 'test', referenceId: String(buyer.user.id), operatorUserId: manager.user.id,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -1000n, allowNegative: true },
        { owner: { ownerType: 'USER', userId: buyer.user.id }, amount: 1000n },
      ],
    })
    const created = await client(manager).post(`/api/problems/${problemId}/data-products`).send({
      slot: 'STABLE', qualitySnapshotId: String(snapshotId), updatePolicy: 'UPDATE_90D',
      allowedLicenses: ['PERSONAL', 'ORGANIZATION', 'CONTEST'], includes: { checker: false },
    })
    expect(created.status).toBe(201)
    expect(created.body.data.id).toMatch(/^[1-9]\d*$/)
    expect(created.body.data.problemId).toBe(String(problemId))
    expect(created.body.data.qualitySnapshotId).toBe(String(snapshotId))
    expect(created.body.data.Problem.id).toBe(String(problemId))
    expect(created.body.data.QualitySnapshot.id).toBe(String(snapshotId))
    for (const price of created.body.data.Prices) expect(price.id).toMatch(/^[1-9]\d*$/)
    expect(created.body.data).toMatchObject({ slot: 'STABLE', graphHash, grade: 'VERIFIED' })
    productId = created.body.data.id
  })

  it('uses server prices and grants one current-slot entitlement idempotently', async () => {
    const requestId = crypto.randomUUID()
    const rejected = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', requestId).send({ license: 'PERSONAL', amountCarits: 1 })
    expect(rejected.status).toBe(422)
    expect(rejected.body.code).toBe('CLIENT_PRICE_FORBIDDEN')

    const purchased = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', requestId).send({ license: 'PERSONAL' })
    expect(purchased.status).toBe(201)
    expect(purchased.body.data).toMatchObject({ amountCarits: '90', purchasedGraphHash: graphHash })
    expect(purchased.body.data.Entitlement).not.toHaveProperty('Revisions')
    const entitlementId = purchased.body.data.Entitlement.id as string

    const replay = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', requestId).send({ license: 'PERSONAL' })
    expect(replay.status).toBe(201)
    expect(replay.body.data.id).toBe(purchased.body.data.id)
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: requestId } })).toBe(1)

    const transaction = await prisma.caritsTransaction.findUniqueOrThrow({
      where: { id: Number(purchased.body.data.caritsTransactionId) }, include: { Entries: true },
    })
    expect(transaction.Entries.reduce((sum, entry) => sum + entry.amount, 0n)).toBe(0n)

    const manifest = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(manifest.status).toBe(200)
    expect(manifest.body.data).toMatchObject({
      entitlementId,
      testSet: { slot: 'STABLE', graphHash },
      qualityCertificate: { overallScore: 92 },
    })
    expect(manifest.body.data.judgeConfig).toBeUndefined()
    expect((await client(outsider).get(`/api/data-entitlements/${entitlementId}/manifest`)).status).toBe(404)
  })

  it('商品响应契约失效时回滚创建记录及价格', async () => {
    const schema = DataMarketContracts.createProduct.data
    const parse = schema.parse
    const beforeProducts = await prisma.dataProduct.count()
    const beforePrices = await prisma.dataProductPrice.count()
    schema.parse = (() => { throw new Error('injected invalid product response') }) as typeof parse
    try {
      const failed = await client(manager).post(`/api/problems/${problemId}/data-products`).send({
        slot: 'STABLE', qualitySnapshotId: String(snapshotId), updatePolicy: 'SNAPSHOT',
        allowedLicenses: ['PERSONAL'], includes: { checker: false },
      })
      expect(failed.status).toBe(500)
    } finally { schema.parse = parse }
    expect(await prisma.dataProduct.count()).toBe(beforeProducts)
    expect(await prisma.dataProductPrice.count()).toBe(beforePrices)
  })

  it('购买响应契约失效时回滚扣款与授权，原请求可安全重试', async () => {
    const key = crypto.randomUUID()
    const schema = DataMarketContracts.purchase.data
    const parse = schema.parse
    const beforeBalance = await prisma.caritsAccount.findFirstOrThrow({ where: { ownerType: 'USER', userId: buyer.user.id } })
    schema.parse = (() => { throw new Error('injected invalid purchase response') }) as typeof parse
    try {
      const failed = await client(buyer).post(`/api/data-products/${productId}/purchase`)
        .set('Idempotency-Key', key).send({ license: 'PERSONAL' })
      expect(failed.status).toBe(500)
    } finally { schema.parse = parse }
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: key } })).toBe(0)
    expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: `data-purchase:${key}` } })).toBe(0)
    expect((await prisma.caritsAccount.findUniqueOrThrow({ where: { id: beforeBalance.id } })).balance).toBe(beforeBalance.balance)
    const success = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', key).send({ license: 'PERSONAL' })
    expect(success.status).toBe(201)
    const replay = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', key).send({ license: 'PERSONAL' })
    expect(replay.status).toBe(201)
    expect(replay.body.data.id).toBe(success.body.data.id)
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: key } })).toBe(1)
  })

  it('binds contest licenses through the Contest aggregate', async () => {
    const team = await prisma.team.create({ data: {
      name: 'Licensed contest team', scope: 'personal', isPublic: false,
    } })
    await prisma.teamMember.create({ data: {
      id: crypto.randomUUID(), teamId: team.id, userId: buyer.user.id,
      userType: 'student', role: 'owner', status: 'active',
    } })
    const startAt = new Date()
    const contest = await prisma.contest.create({ data: {
      title: 'Real contest', type: 'judged', format: 'ioi',
      scope: 'personal', organizationId: null, teamId: team.id, contestDate: startAt, startAt,
      endAt: new Date(Date.now() + 3600_000), status: 'upcoming', createdBy: String(buyer.user.id),
    } })
    const purchased = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ license: 'CONTEST', contestId: contest.id })
    expect(purchased.status).toBe(201)
    expect(purchased.body.data).toMatchObject({ licenseType: 'CONTEST', purchasedGraphHash: graphHash })
  })

  it('restricts organization entitlements to authorized organization managers', async () => {
    const teacher = await createTestUser({ organization: { role: 'teacher' } })
    const student = await createTestUser({ organization: {
      role: 'student', organizationId: teacher.organization!.organizationId,
    } })
    const organizationId = teacher.organization!.organizationId
    await postCarits({
      type: 'test_funding', idempotencyKey: `market-org-funding:${crypto.randomUUID()}`,
      referenceType: 'test', referenceId: String(organizationId), operatorUserId: manager.user.id,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -500n, allowNegative: true },
        { owner: { ownerType: 'ORGANIZATION', organizationId }, amount: 500n },
      ],
    })
    const deniedKey = crypto.randomUUID()
    const denied = await client(teacher).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', deniedKey)
      .send({ license: 'ORGANIZATION', organizationId: String(organizationId) })
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('DATA_LICENSE_SCOPE_FORBIDDEN')
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: deniedKey } })).toBe(0)
    expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: `data-purchase:${deniedKey}` } })).toBe(0)

    await prisma.organizationMembershipCapability.create({ data: {
      membershipId: teacher.organization!.membershipId,
      capabilityKey: 'organization.finance.spend', source: 'test_fixture',
    } })
    const purchased = await client(teacher).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ license: 'ORGANIZATION', organizationId: String(organizationId) })
    expect(purchased.status).toBe(201)
    const entitlementId = purchased.body.data.Entitlement.id as string
    expect((await client(student).get(`/api/data-entitlements/${entitlementId}`)).status).toBe(404)
    await prisma.organizationMembershipCapability.delete({ where: {
      membershipId_capabilityKey: { membershipId: teacher.organization!.membershipId, capabilityKey: 'organization.finance.spend' },
    } })
    const revokedKey = crypto.randomUUID()
    const revoked = await client(teacher).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', revokedKey)
      .send({ license: 'ORGANIZATION', organizationId: String(organizationId) })
    expect(revoked.status).toBe(403)
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: revokedKey } })).toBe(0)
  })

  it('拒绝改写已发布商品的证书绑定，保留合法状态更新', async () => {
    const current = await prisma.dataProduct.findUniqueOrThrow({ where: { id: Number(productId) } })
    const alternateProblem = await createTestProblem({ ownerId: manager.user.id, title: '不可变绑定对照题目' })
    const alternateSnapshot = await createQualitySlot('immutable-binding-control', true)
    const changes = [
      { problemId: alternateProblem.id },
      { slot: 'EVOLVING' as const },
      { graphHash: 'changed-binding' },
      { qualitySnapshotId: alternateSnapshot.id },
      { grade: 'COMMUNITY' as const },
      { sellerType: 'ORGANIZATION' as const },
      { sellerUserId: buyer.user.id },
      { sellerOrganizationId: buyer.organization!.organizationId },
      { updatePolicy: 'SNAPSHOT' as const },
      { includes: { checker: true } },
      { publishedAt: new Date(current.publishedAt.getTime() + 1000) },
    ]
    for (const change of changes) {
      await expect(prisma.dataProduct.update({ where: { id: current.id }, data: change }))
        .rejects.toThrow('DataProduct certificate binding is immutable')
      expect(await prisma.dataProduct.findUniqueOrThrow({ where: { id: current.id } })).toEqual(current)
    }
    await prisma.dataProduct.update({
      where: { id: current.id },
      data: { status: 'SUSPENDED', suspendedAt: new Date(), suspensionReason: '隔离回归状态变更' },
    })
    expect(await prisma.dataProduct.findUniqueOrThrow({ where: { id: current.id } }))
      .toMatchObject({ status: 'SUSPENDED', slot: current.slot, graphHash: current.graphHash, qualitySnapshotId: current.qualitySnapshotId })
  })

  it('suspends the affected graph and resolves only against a newer certified graph', async () => {
    const incident = await client(manager).post('/api/test-set-quality-incidents').send({
      problemId: String(problemId), slot: 'STABLE', severity: 'CRITICAL', type: 'CHECKER_BYPASS',
      description: 'Checker accepts a known invalid output for the current Stable graph.',
      evidence: { report: 'regression-1' },
    })
    expect(incident.status).toBe(201)
    expect(incident.body.data).toMatchObject({ affectedGraphHash: graphHash, status: 'CONFIRMED' })
    expect((await prisma.dataProduct.findUniqueOrThrow({ where: { id: Number(productId) } })).status).toBe('SUSPENDED')

    const noFix = await client(manager)
      .post(`/api/test-set-quality-incidents/${incident.body.data.id}/resolve`)
      .send({ fixedByGraphHash: graphHash })
    expect(noFix.status).toBe(422)

    const fixedGraphHash = 'graph-stable-2'
    await createQualitySlot(fixedGraphHash, true)
    const resolved = await client(manager)
      .post(`/api/test-set-quality-incidents/${incident.body.data.id}/resolve`)
      .send({ fixedByGraphHash: fixedGraphHash })
    expect(resolved.status).toBe(200)
    expect(resolved.body.data).toMatchObject({ status: 'RESOLVED', fixedByGraphHash: fixedGraphHash })
    expect(await prisma.problemTestSetSlot.count({ where: { problemId } })).toBe(1)
  })
})
