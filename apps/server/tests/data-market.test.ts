import crypto from 'node:crypto'
import { DataMarketContracts } from '@oi-manager/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { postCarits, postCaritsTransaction } from '../src/modules/carits/application/carits-ledger.service'
import { createAuthenticatedRequest, createTestApp } from './helpers/testRequest'
import { createTestProblem } from './helpers/problemListHelpers'
import { createTestUser } from './helpers/testUser'
import { canViewProblem, problemViewWhere } from '../src/modules/problem/problem.authorization'
import type { JwtPayload } from '@oi-manager/shared'
import { createDataProduct } from '../src/modules/data-market/data-market.service'
import { ingestTestdataObject, replaceTestSetSlot, processTestSetWriters } from '../src/modules/problem/problem.testset-slot.service'
import { getTestdataBlobStore, problemBlobKey } from '../src/modules/storage/blob-store'
import { collectOrphanTestdataObjects } from '../src/lib/testdata-object-gc'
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

  async function createQualitySlot(nextGraphHash: string, competition = false, slot: 'STABLE' | 'EVOLVING' = 'STABLE') {
    const judgeConfigHash = `judge-${nextGraphHash}`
    await prisma.problemTestSetSlot.upsert({
      where: { problemId_slot: { problemId, slot } },
      create: {
        problemId, slot, mode: 'acm', source: 'market-test',
        judgeConfig: 'mode: acm', judgeConfigHash, graphHash: nextGraphHash,
        materializedPath: `/market/${nextGraphHash}`,
      },
      update: {
        judgeConfig: 'mode: acm', judgeConfigHash, graphHash: nextGraphHash,
        materializedPath: `/market/${nextGraphHash}`,
        fencingToken: { increment: 1 },
      },
    })
    if (!await prisma.problemTestSetSlotCase.count({ where: { problemId, slot } })) {
      const input = await ingestTestdataObject(problemId, Buffer.from('1\n'))
      const output = await ingestTestdataObject(problemId, Buffer.from('2\n'))
      await prisma.problemTestSetSlotCase.create({ data: { id: crypto.randomUUID(), problemId, slot, inputObjectId: input.id, outputObjectId: output.id, inputName: '1.in', outputName: '1.out', orderIndex: 0 } })
    }
    const corpus = await prisma.wrongCorpusRevision.create({ data: {
      problemId: String(problemId), revisionNumber: await prisma.wrongCorpusRevision.count({ where: { problemId: String(problemId) } }) + 1, status: 'active',
      sampleCount: 20, clusterCount: 8, evaluationCount: 5, holdoutCount: 3,
      corpusHash: `corpus-${nextGraphHash}`, createdBy: String(manager.user.id),
    } })
    const job = await prisma.qualityEvaluationJob.create({ data: {
      problemId, slot, graphHash: nextGraphHash,
      corpusRevisionId: corpus.id, qualityRuleVersion: 'QUALITY_RULE_V1',
      ruleConfig: {}, inputSnapshot: {}, inputHash: crypto.randomUUID(),
      featureSchemaHash: 'features', solutionProfileSchemaHash: 'solutions',
      checkerHash: 'checker', judgeConfigHash, status: 'SUCCEEDED',
      createdBy: manager.user.id, finishedAt: new Date(),
    } })
    const snapshot = await prisma.testSetQualitySnapshot.create({ data: {
      problemId, slot, graphHash: nextGraphHash,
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
      slot: 'STABLE', qualitySnapshotId: String(snapshotId), updatePolicy: 'CURRENT_SLOT',
      allowedLicenses: ['PERSONAL', 'ORGANIZATION', 'CONTEST'], includes: { checker: false },
    })
    expect(created.status).toBe(201)
    expect(created.body.data.id).toMatch(/^[1-9]\d*$/)
    expect(created.body.data.problemId).toBe(String(problemId))
    expect(created.body.data.qualitySnapshotId).toBe(String(snapshotId))
    expect(created.body.data.Problem.id).toBe(String(problemId))
    expect(created.body.data.QualitySnapshot.id).toBe(String(snapshotId))
    for (const price of created.body.data.Prices) expect(price.id).toMatch(/^[1-9]\d*$/)
    expect(created.body.data).toMatchObject({ slot: 'STABLE', graphHash, grade: 'VERIFIED', updatePolicy: 'CURRENT_SLOT' })
    productId = created.body.data.id
  })

  it('拒绝新售旧版承诺，历史商品记录仍可核对且没有扣款', async () => {
    const base = await prisma.dataProduct.findUniqueOrThrow({ where: { id: Number(productId) } })
    for (const policy of ['SNAPSHOT', 'UPDATE_90D', 'LIFETIME_UPDATES'] as const) {
      const body = { slot: 'STABLE', qualitySnapshotId: String(snapshotId), updatePolicy: policy, allowedLicenses: ['PERSONAL'], includes: { checker: false } }
      const rejected = await client(manager).post(`/api/problems/${problemId}/data-products`).send(body)
      expect(rejected.status).toBe(422)
      await expect(createDataProduct({ userId: manager.user.id, username: manager.user.username, accountRole: 'platform_admin' }, problemId, body))
        .rejects.toMatchObject({ statusCode: 422, code: 'DATA_MARKET_FIELD_INVALID' })
      // 仅测试库构造历史记录；迁移和应用均不得重写既有承诺。
      const legacy = await prisma.dataProduct.create({ data: {
        problemId, slot: base.slot, graphHash, qualitySnapshotId: snapshotId,
        sellerType: base.sellerType, sellerUserId: manager.user.id, grade: base.grade,
        updatePolicy: policy, includes: base.includes!,
      } })
      expect((await client(manager).get(`/api/data-products/${legacy.id}`)).body.data.updatePolicy).toBe(policy)
      const key = crypto.randomUUID()
      const denied = await client(buyer).post(`/api/data-products/${legacy.id}/purchase`)
        .set('Idempotency-Key', key).send({ license: 'PERSONAL' })
      expect(denied.status).toBe(409)
      expect(denied.body.code).toBe('DATA_PRODUCT_POLICY_RETIRED')
      expect(await prisma.dataPurchase.count({ where: { idempotencyKey: key } })).toBe(0)
      expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: `data-purchase:${key}` } })).toBe(0)
      expect((await prisma.dataProduct.findUniqueOrThrow({ where: { id: legacy.id } })).updatePolicy).toBe(policy)
    }
    const listed = await client(buyer).get('/api/data-products')
    expect(listed.status).toBe(200)
    expect(listed.body.data.items).toHaveLength(1)
    expect(listed.body.data.items[0].updatePolicy).toBe('CURRENT_SLOT')
  })

  it('不可交付的本地 Judge 数据禁止上架和扣款，权益与账本均不增加', async () => {
    const object = await prisma.testdataObject.findFirstOrThrow({ where: { problemId } })
    await prisma.testdataObject.update({ where: { id: object.id }, data: { storageKey: 'judge-local/' + object.sha256 } })
    const publish = await client(manager).post(`/api/problems/${problemId}/data-products`).send({ slot: 'STABLE', qualitySnapshotId: String(snapshotId), updatePolicy: 'CURRENT_SLOT', allowedLicenses: ['PERSONAL'], includes: { checker: false } })
    expect(publish.status).toBe(409)
    const key = crypto.randomUUID()
    const purchased = await client(buyer).post(`/api/data-products/${productId}/purchase`).set('Idempotency-Key', key).send({ license: 'PERSONAL' })
    expect(purchased.status).toBe(409)
    expect(purchased.body.code).toBe('DATA_DELIVERY_STORAGE_UNAVAILABLE')
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: key } })).toBe(0)
    expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: `data-purchase:${key}` } })).toBe(0)
    expect(await prisma.dataEntitlement.count({ where: { buyerUserId: buyer.user.id } })).toBe(0)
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
    expect(purchased.body.data.Entitlement.slot).toBe('STABLE')
    const { slot: _slot, ...missingSlot } = purchased.body.data.Entitlement
    expect(DataMarketContracts.purchase.data.safeParse({ ...purchased.body.data, Entitlement: missingSlot }).success).toBe(false)
    expect(DataMarketContracts.purchase.data.safeParse({ ...purchased.body.data, Entitlement: { ...missingSlot, slot: 'UNKNOWN' } }).success).toBe(false)
    expect(purchased.body.data.Entitlement.updatesUntil).toBeNull()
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
    const newSnapshot = await createQualitySlot('response-contract-new-graph', true)
    const schema = DataMarketContracts.createProduct.data
    const parse = schema.parse
    const beforeProducts = await prisma.dataProduct.count()
    const beforePrices = await prisma.dataProductPrice.count()
    schema.parse = (() => { throw new Error('injected invalid product response') }) as typeof parse
    try {
      const failed = await client(manager).post(`/api/problems/${problemId}/data-products`).send({
        slot: 'STABLE', qualitySnapshotId: String(newSnapshot.id), updatePolicy: 'CURRENT_SLOT',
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
    await prisma.teamMember.create({ data: {
      id: crypto.randomUUID(), teamId: team.id, userId: outsider.user.id,
      userType: 'student', role: 'admin', status: 'active',
    } })
    await postCarits({
      type: 'test_funding', idempotencyKey: `contest-scope-fund:${crypto.randomUUID()}`,
      referenceType: 'test', referenceId: String(outsider.user.id), operatorUserId: manager.user.id,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -1000n, allowNegative: true },
        { owner: { ownerType: 'USER', userId: outsider.user.id }, amount: 1000n },
      ],
    })
    const purchased = await Promise.all([buyer, outsider].map(actor => client(actor)
      .post(`/api/data-products/${productId}/purchase`).set('Idempotency-Key', crypto.randomUUID())
      .send({ license: 'CONTEST', contestId: contest.id })))
    expect(purchased.map(result => result.status).sort()).toEqual([201, 409])
    expect(purchased.find(result => result.status === 201)!.body.data).toMatchObject({ licenseType: 'CONTEST', purchasedGraphHash: graphHash })
    expect(purchased.find(result => result.status === 409)!.body.code).toBe('DATA_PRODUCT_ALREADY_OWNED')
    expect(await prisma.dataEntitlement.count({ where: { contestId: contest.id, slot: 'STABLE', revokedAt: null } })).toBe(1)
    const wallets = await prisma.caritsAccount.findMany({ where: { userId: { in: [buyer.user.id, outsider.user.id] } } })
    expect(wallets.map(row => row.balance).sort()).toEqual([1000n, 730n])

  })


  it('同组织不同经办人并发采购只扣一次，撤销后允许重新购买', async () => {
    const first = await createTestUser({ organization: { role: 'teacher' } })
    const organizationId = first.organization!.organizationId
    const second = await createTestUser({ organization: { role: 'teacher', organizationId } })
    for (const actor of [first, second]) await prisma.organizationMembershipCapability.create({ data: {
      membershipId: actor.organization!.membershipId, capabilityKey: 'organization.finance.spend', source: 'test_fixture',
    } })
    await postCarits({
      type: 'test_funding', idempotencyKey: `org-scope-fund:${crypto.randomUUID()}`,
      referenceType: 'test', referenceId: String(organizationId), operatorUserId: manager.user.id,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -1000n, allowNegative: true },
        { owner: { ownerType: 'ORGANIZATION', organizationId }, amount: 1000n },
      ],
    })
    const scope = { license: 'ORGANIZATION', organizationId: String(organizationId) }
    for (let round = 0; round < 3; round += 1) {
      const keys = [crypto.randomUUID(), crypto.randomUUID()]
      const results = await Promise.all([first, second].map((actor, index) => client(actor)
        .post(`/api/data-products/${productId}/purchase`).set('Idempotency-Key', keys[index]).send(scope)))
      expect(results.map(result => result.status).sort()).toEqual([201, 409])
      expect(results.find(result => result.status === 409)!.body.code).toBe('DATA_PRODUCT_ALREADY_OWNED')
      expect(await prisma.dataEntitlement.count({ where: { problemId, slot: 'STABLE', buyerOrganizationId: organizationId, revokedAt: null } })).toBe(1)
      expect(await prisma.dataPurchase.count({ where: { buyerOrganizationId: organizationId } })).toBe(round + 1)
      expect((await prisma.caritsAccount.findUniqueOrThrow({ where: { organizationId } })).balance).toBe(1000n - BigInt(round + 1) * 180n)
      const active = await prisma.dataEntitlement.findFirstOrThrow({ where: { problemId, buyerOrganizationId: organizationId, revokedAt: null } })
      // 只构造隔离库撤销场景，不删除订单、账本或原授权事实。
      if (round < 2) await prisma.dataEntitlement.update({ where: { id: active.id }, data: { revokedAt: new Date(), revokeReason: 'test_fixture' } })
    }
    expect(await prisma.dataEntitlement.count({ where: { problemId, buyerOrganizationId: organizationId } })).toBe(3)
  })

  it('数据库阻止绕过服务创建重复权益，并回滚同事务扣款', async () => {
    const key = crypto.randomUUID()
    const purchased = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', key).send({ license: 'PERSONAL' })
    expect(purchased.status).toBe(201)
    const existing = await prisma.dataPurchase.findUniqueOrThrow({ where: { id: Number(purchased.body.data.id) } })
    const entitlement = await prisma.dataEntitlement.findUniqueOrThrow({ where: { purchaseId: existing.id } })
    const duplicateKey = crypto.randomUUID()
    const balance = (await prisma.caritsAccount.findUniqueOrThrow({ where: { userId: buyer.user.id } })).balance
    await expect(prisma.$transaction(async tx => {
      const transaction = await postCaritsTransaction(tx, {
        type: 'data_product_purchase', idempotencyKey: `data-purchase:${duplicateKey}`,
        referenceType: 'test', referenceId: duplicateKey, operatorUserId: buyer.user.id,
        entries: [
          { owner: { ownerType: 'USER', userId: buyer.user.id }, amount: -90n },
          { owner: { ownerType: 'SYSTEM', systemKey: 'RESOURCE_SINK' }, amount: 90n, allowNegative: true },
        ],
      })
      const duplicate = await tx.dataPurchase.create({ data: {
        dataProductId: existing.dataProductId, priceId: existing.priceId,
        buyerUserId: existing.buyerUserId, licenseType: existing.licenseType,
        purchasedGraphHash: existing.purchasedGraphHash, qualitySnapshotId: existing.qualitySnapshotId,
        amountCarits: existing.amountCarits, idempotencyKey: duplicateKey, requestFingerprint: existing.requestFingerprint,
        caritsTransactionId: transaction.id, qualityCertificateSnapshot: {},
      } })
      await tx.dataEntitlement.create({ data: {
        id: crypto.randomUUID(), purchaseId: duplicate.id, problemId, slot: 'STABLE',
        buyerUserId: buyer.user.id, licenseType: 'PERSONAL',
      } })
    })).rejects.toMatchObject({ code: 'P2002' })
    expect(await prisma.dataPurchase.count({ where: { idempotencyKey: duplicateKey } })).toBe(0)
    expect(await prisma.caritsTransaction.count({ where: { idempotencyKey: `data-purchase:${duplicateKey}` } })).toBe(0)
    expect((await prisma.caritsAccount.findUniqueOrThrow({ where: { userId: buyer.user.id } })).balance).toBe(balance)
    await expect(prisma.dataEntitlement.update({ where: { id: entitlement.id }, data: { slot: 'EVOLVING' } }))
      .rejects.toThrow('DataEntitlement purchase binding is immutable')
  })

  it('同一人的正式与演进数据分别授权，不同个人互不占用权益', async () => {
    const evolving = await createQualitySlot('graph-evolving-1', false, 'EVOLVING')
    const created = await client(manager).post(`/api/problems/${problemId}/data-products`).send({
      slot: 'EVOLVING', qualitySnapshotId: String(evolving.id), updatePolicy: 'CURRENT_SLOT',
      allowedLicenses: ['PERSONAL'], includes: { checker: false },
    })
    expect(created.status).toBe(201)
    for (const id of [productId, created.body.data.id]) {
      expect((await client(buyer).post(`/api/data-products/${id}/purchase`)
        .set('Idempotency-Key', crypto.randomUUID()).send({ license: 'PERSONAL' })).status).toBe(201)
    }
    expect((await prisma.dataEntitlement.findMany({ where: { problemId, buyerUserId: buyer.user.id } })).map(row => row.slot).sort())
      .toEqual(['EVOLVING', 'STABLE'])
    await postCarits({
      type: 'test_funding', idempotencyKey: `personal-scope-fund:${crypto.randomUUID()}`,
      referenceType: 'test', referenceId: String(outsider.user.id), operatorUserId: manager.user.id,
      entries: [
        { owner: { ownerType: 'SYSTEM', systemKey: 'TEST_MARKET_TREASURY' }, amount: -1000n, allowNegative: true },
        { owner: { ownerType: 'USER', userId: outsider.user.id }, amount: 1000n },
      ],
    })
    expect((await client(outsider).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', crypto.randomUUID()).send({ license: 'PERSONAL' })).status).toBe(201)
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
  it('商品先过滤权限再分页，固定时间的记录按编号稳定排序并限制批量大小', async () => {
    const originalId = problemId
    const publishedAt = new Date('2026-01-01T00:00:00Z')
    const visibleIds: number[] = [Number(productId)]
    for (let index = 0; index < 6; index++) {
      const problem = await createTestProblem({ ownerId: manager.user.id, title: `分页题目${index}` })
      problemId = problem.id
      const snapshot = await createQualitySlot(`paging-${index}`)
      const product = await prisma.dataProduct.create({ data: {
        problemId, slot: 'STABLE', graphHash: `paging-${index}`, qualitySnapshotId: snapshot.id,
        sellerType: 'USER', sellerUserId: manager.user.id, grade: 'VERIFIED',
        updatePolicy: 'CURRENT_SLOT', includes: { testdata: true }, publishedAt,
      } })
      if (index % 3 === 0) await prisma.problem.update({ where: { id: problemId }, data: { status: 'draft' } })
      else visibleIds.push(product.id)
    }
    problemId = originalId
    const actual: string[] = []
    for (let page = 1; page <= 3; page++) {
      const response = await client(buyer).get(`/api/data-products?page=${page}&pageSize=2`)
      expect(response.status).toBe(200)
      expect(response.body.data).toMatchObject({ page, pageSize: 2, total: 5, totalPages: 3 })
      expect(response.body.data.items.length).toBeLessThanOrEqual(2)
      actual.push(...response.body.data.items.map((item: { id: string }) => item.id))
    }
    expect(actual).toEqual([String(productId), ...visibleIds.slice(1).sort((x, y) => y - x).map(String)])
    expect(new Set(actual).size).toBe(5)
    expect((await client(manager).get('/api/data-products?pageSize=2')).body.data.total).toBe(7)
    expect((await client(buyer).get('/api/data-products?pageSize=101')).status).toBe(422)
    expect((await client(buyer).get('/api/data-products?page=0')).status).toBe(422)
    const beyond = await client(buyer).get('/api/data-products?page=99&pageSize=2')
    expect(beyond.body.data).toMatchObject({ items: [], total: 5, totalPages: 3 })
  })

  it('购买与授权采用同一可见范围和有界契约，不泄露其他人的总数', async () => {
    expect((await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', crypto.randomUUID()).send({ license: 'PERSONAL' })).status).toBe(201)
    for (const endpoint of ['data-purchases', 'data-entitlements']) {
      const own = await client(buyer).get(`/api/${endpoint}?page=1&pageSize=1`)
      expect(own.status).toBe(200)
      expect(own.body.data).toMatchObject({ page: 1, pageSize: 1, total: 1, totalPages: 1 })
      expect(own.body.data.items).toHaveLength(1)
      const other = await client(outsider).get(`/api/${endpoint}?pageSize=1`)
      expect(other.status).toBe(200)
      expect(other.body.data).toMatchObject({ items: [], total: 0, totalPages: 0 })
      expect((await client(buyer).get(`/api/${endpoint}?pageSize=101`)).status).toBe(422)
    }
  })

  it('数据库可见性谓词与逐题策略在账号、组织和作者范围一致', async () => {
    const organizationId = buyer.organization!.organizationId
    const fixtures = []
    for (const library of ['platform', 'school'] as const) {
      for (const status of ['published', 'draft']) {
        for (const own of [true, false]) {
          const problem = await createTestProblem({ ownerId: own ? buyer.user.id : manager.user.id })
          fixtures.push(await prisma.problem.update({ where: { id: problem.id }, data: {
            libraryScope: library, libraryKey: library === 'platform' ? 'platform' : `organization:${organizationId}`,
            organizationId: library === 'school' ? organizationId : null, status,
          } }))
        }
      }
    }
    const base: JwtPayload = { userId: buyer.user.id, username: buyer.user.username, accountRole: 'user' }
    const actors: JwtPayload[] = [
      base,
      { ...base, accountRole: 'platform_admin' },
      { ...base, organizationId, organizationRole: 'student', organizationCapabilities: [] },
      { ...base, organizationId, organizationRole: 'teacher', organizationCapabilities: ['problem.create', 'problem.manage'] },
      { ...base, organizationId, organizationRole: 'school_principal', organizationCapabilities: ['problem.create', 'problem.manage'] },
      { ...base, organizationId: outsider.organization!.organizationId, organizationRole: 'teacher', organizationCapabilities: ['problem.create', 'problem.manage'] },
    ]
    for (const actor of actors) {
      const found = await prisma.problem.findMany({ where: { AND: [{ id: { in: fixtures.map(row => row.id) } }, problemViewWhere(actor)] }, select: { id: true } })
      expect(found.map(row => row.id).sort()).toEqual(fixtures.filter(row => canViewProblem(actor, row)).map(row => row.id).sort())
    }
  })

  async function buyForDelivery() {
    const purchased = await client(buyer).post(`/api/data-products/${productId}/purchase`)
      .set('Idempotency-Key', crypto.randomUUID()).send({ license: 'PERSONAL' })
    expect(purchased.status).toBe(201)
    return purchased.body.data.Entitlement.id as string
  }
  async function deliveryCase(input: string, output: string) {
    const i = await ingestTestdataObject(problemId, Buffer.from(input))
    const o = await ingestTestdataObject(problemId, Buffer.from(output))
    return { inputName: '1.in', outputName: '1.out', inputObjectId: i.id, outputObjectId: o.id, source: 'official' }
  }
  async function publishDeliveryCase(item: Awaited<ReturnType<typeof deliveryCase>>) {
    if (!await prisma.problemHackConfig.findUnique({ where: { problemId } })) {
      const versions: Record<string, string> = {}
      for (const kind of ['standard', 'validator']) {
        const source = 'int main(){return 0;}'
        const program = await prisma.problemJudgeProgram.create({ data: { problemId, kind, name: kind, language: 'cpp17', status: 'active', createdBy: String(manager.user.id) } })
        const version = await prisma.problemJudgeProgramVersion.create({ data: { programId: program.id, problemId: String(problemId), versionNumber: 1, language: 'cpp17', source, sourceSha256: crypto.createHash('sha256').update(source).digest('hex'), compileStatus: 'passed', lifecycleStatus: 'active', createdBy: String(manager.user.id) } })
        await prisma.problemJudgeProgram.update({ where: { id: program.id }, data: { currentVersionId: String(version.id) } })
        versions[kind] = String(version.id)
      }
      await prisma.problemHackConfig.create({ data: { id: crypto.randomUUID(), problemId, standardSource: '', validatorSource: '', standardProgramVersionId: versions.standard, validatorProgramVersionId: versions.validator, updatedBy: String(manager.user.id) } })
    }
    const writer = await replaceTestSetSlot({
      problemId, slot: 'STABLE', source: 'admin_edit', requestedBy: String(manager.user.id),
      baseConfigText: 'mode: acm', spec: { mode: 'acm', cases: [item] },
    })
    expect(writer).toMatchObject({ status: 'QUEUED', errorCode: 'PLATFORM_SEMANTIC_VERIFICATION_PENDING' })
    const proof = await prisma.problemSemanticVerification.findUniqueOrThrow({ where: { writerId: writer.id } })
    const snapshot = proof.inputSnapshot as unknown as { request: { cases: Array<{ key: string }> } }
    // 市场集成夹具提供逐例 Judge 报告，保留真实快照/摘要/门禁校验；不代表运行了物理 Judge。
    await prisma.problemSemanticVerification.update({ where: { id: proof.id }, data: { status: 'passed', report: {
      outcome: 'passed', standard: { passed: true, verdict: 'Accepted', score: 100 }, checker: { passed: true },
      validator: { passed: snapshot.request.cases.length, failed: 0 }, cases: snapshot.request.cases.map(testcase => ({ key: testcase.key, validatorPassed: true })),
    } } })
    await prisma.problemTestSetWriter.update({ where: { id: writer.id }, data: { nextCheckAt: new Date() } })
    await processTestSetWriters({ problemId, slot: 'STABLE' })
    const completed = await prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id: writer.id } })
    expect(completed.status, JSON.stringify(completed)).toBe('SUCCEEDED')
  }

  it('下载清单在槽更新后仍交付原文件，期间无长 Reader 且回收器保护引用', async () => {
    const entitlementId = await buyForDelivery()
    await prisma.problemTestSetSlot.update({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, data: { writerGateClosed: true } })
    const busy = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(busy.status).toBe(409)
    expect(busy.body.code).toBe('DATA_DELIVERY_UPDATING')
    await prisma.problemTestSetSlot.update({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, data: { writerGateClosed: false } })
    const first = await deliveryCase('1 2\n', '3\n')
    await publishDeliveryCase(first)
    const manifest = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(manifest.status).toBe(200)
    const frozen = manifest.body.data
    expect(frozen.manifestVersion).toBe(3)
    expect(frozen.cases).toHaveLength(1)
    expect(frozen.cases[0].input.downloadHref).toContain(frozen.deliveryId)
    expect(await prisma.problemTestSetReader.count({ where: { problemId, status: 'ACTIVE' } })).toBe(0)
    // 同一批次重复打开不会无界增加窗口。
    expect((await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)).body.data.deliveryId).toBe(frozen.deliveryId)
    const second = await deliveryCase('7 8\n', '15\n')
    await publishDeliveryCase(second)
    await collectOrphanTestdataObjects({ olderThanMs: 0 })
    expect(await prisma.testdataObject.findUnique({ where: { id: first.inputObjectId } })).not.toBeNull()
    const downloaded = await client(buyer).get(frozen.cases[0].input.downloadHref)
    expect(downloaded.status).toBe(200)
    expect(Buffer.from(downloaded.body).toString()).toBe('1 2\n')
    expect(downloaded.headers['cache-control']).toBe('private, no-store')
    const fresh = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(fresh.status).toBe(200)
    expect(fresh.body.data.deliveryId).not.toBe(frozen.deliveryId)
    expect(fresh.body.data.cases[0].input.id).toBe(second.inputObjectId)
    expect((await client(buyer).get(`/api/data-entitlements/${entitlementId}/objects/${second.inputObjectId}?deliveryId=${frozen.deliveryId}`)).status).toBe(404)
    await prisma.dataDeliveryWindow.update({ where: { id: frozen.deliveryId }, data: { expiresAt: new Date(Date.now() - 180_000), retainUntil: new Date(Date.now() - 60_000) } })
    expect((await client(buyer).get(frozen.cases[0].input.downloadHref)).status).toBe(410)
    await collectOrphanTestdataObjects({ olderThanMs: 0 })
    expect(await prisma.testdataObject.findUnique({ where: { id: first.inputObjectId } })).toBeNull()
    expect(await prisma.testdataObject.findUnique({ where: { id: second.inputObjectId } })).not.toBeNull()
  })

  it('短期窗口不绕过实时授权、账号范围和文件完整性检查', async () => {
    const entitlementId = await buyForDelivery()
    await publishDeliveryCase(await deliveryCase('a\n', 'b\n'))
    const manifest = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(manifest.status).toBe(200)
    const href = manifest.body.data.cases[0].input.downloadHref
    expect((await client(outsider).get(href)).status).toBe(404)
    expect((await client(buyer).get(href.split('?')[0])).status).toBe(422)
    const object = await prisma.testdataObject.findUniqueOrThrow({ where: { id: manifest.body.data.cases[0].input.id } })
    const store = getTestdataBlobStore()
    const original = await store.get(problemBlobKey(String(problemId), object.storageKey))
    const corrupt = vi.spyOn(store, 'get').mockResolvedValueOnce(Buffer.from('damaged'))
    try {
      const result = await client(buyer).get(href)
      expect(result.status).toBe(409)
      expect(result.body.code).toBe('DATA_DELIVERY_INTEGRITY_FAILED')
      expect(JSON.stringify(result.body)).not.toContain(object.storageKey)
    } finally { corrupt.mockRestore() }
    const missing = vi.spyOn(store, 'get').mockRejectedValueOnce(new Error('private-internal-path'))
    try {
      const result = await client(buyer).get(href)
      expect(result.status).toBe(503)
      expect(result.body.code).toBe('DATA_DELIVERY_STORAGE_UNAVAILABLE')
      expect(JSON.stringify(result.body)).not.toContain('private-internal-path')
    } finally { missing.mockRestore() }
    expect((await client(buyer).get(href)).status).toBe(200)
    expect(original.toString()).toBe('a\n')
    await prisma.dataEntitlement.update({ where: { id: entitlementId }, data: { revokedAt: new Date() } })
    expect((await client(buyer).get(href)).status).toBe(404)
    expect(await prisma.dataDeliveryObject.count({ where: { windowId: manifest.body.data.deliveryId } })).toBe(2)
  })

  it('读取期间撤权拒绝交付，并拒绝超限批次而不残留 Reader', async () => {
    const entitlementId = await buyForDelivery()
    await publishDeliveryCase(await deliveryCase('c\n', 'd\n'))
    const manifest = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(manifest.status).toBe(200)
    const href = manifest.body.data.cases[0].input.downloadHref
    const store = getTestdataBlobStore(), get = store.get.bind(store)
    const duringRead = vi.spyOn(store, 'get').mockImplementationOnce(async key => {
      const bytes = await get(key)
      await prisma.dataEntitlement.update({ where: { id: entitlementId }, data: { revokedAt: new Date() } })
      return bytes
    })
    try { expect((await client(buyer).get(href)).status).toBe(404) } finally { duringRead.mockRestore() }
    await prisma.dataEntitlement.update({ where: { id: entitlementId }, data: { revokedAt: null } })
    const disabled = vi.spyOn(store, 'get').mockImplementationOnce(async key => {
      const bytes = await get(key)
      await prisma.dataEntitlement.update({ where: { id: entitlementId }, data: { downloadAllowed: false } })
      return bytes
    })
    try { expect((await client(buyer).get(href)).status).toBe(403) } finally { disabled.mockRestore() }
    await prisma.dataEntitlement.update({ where: { id: entitlementId }, data: { downloadAllowed: true } })
    const window = await prisma.dataDeliveryWindow.findUniqueOrThrow({ where: { id: manifest.body.data.deliveryId } })
    for (let i = 0; i < 9; i++) await prisma.dataDeliveryWindow.create({ data: {
      id: crypto.randomUUID(), actorId: buyer.user.id, entitlementId,
      expiresAt: window.expiresAt, retainUntil: window.retainUntil, manifest: window.manifest!,
    } })
    await publishDeliveryCase(await deliveryCase('e\n', 'f\n'))
    const limited = await client(buyer).get(`/api/data-entitlements/${entitlementId}/manifest`)
    expect(limited.status).toBe(429)
    expect(limited.body.code).toBe('DATA_DELIVERY_LIMIT')
    expect(await prisma.dataDeliveryWindow.count({ where: { actorId: buyer.user.id } })).toBe(10)
    expect(await prisma.problemTestSetReader.count({ where: { problemId, status: 'ACTIVE' } })).toBe(0)
  })

})
