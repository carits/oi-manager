import crypto from 'node:crypto'
import { DataMarketContracts, PaginationQuerySchema } from '@oi-manager/contracts'
import { publicDifficultyDto } from '../problem/problem-difficulty-policy'
import { automaticPriceCarits, DATA_MARKET_PRICING_POLICY_VERSION } from './data-market-pricing'
export { automaticPriceCarits } from './data-market-pricing'
import { DataLicenseType, DataProductGrade, Prisma, type DataEntitlement, type TestSetQualityIncident } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { findContestForLicense, listContestIdsForLicenseScopes } from '../contest/contest-query.facade'
import { postCaritsTransaction } from '../carits/application/carits-ledger.service'
import { notificationService } from '../notification/notification.service'
import { canModifyProblem, canViewProblemAsync, isPlatformManager, problemViewWhere } from '../problem/problem.access'
import { acquireProblemMutationLock, acquireTestSetReader, releaseTestSetReader, TestSetSlotBusyError } from '../problem/problem.testset-slot.service'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { hasOrganizationCapability, resolveOrganizationAuthorization, resolveOrganizationAuthorizationsForUser } from '../authorization/capabilities'

const LICENSES = Object.values(DataLicenseType)
const SALE_UPDATE_POLICIES = ['CURRENT_SLOT'] as const
const INCIDENT_SEVERITIES = ['INFO', 'MINOR', 'MAJOR', 'CRITICAL'] as const
const SYSTEM_RESOURCE_SINK = 'RESOURCE_SINK'
const PRICING_VERSION = DATA_MARKET_PRICING_POLICY_VERSION

export class DataMarketError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
function policyFail(statusCode: number, code: string, message: string): never { throw new DataMarketError(statusCode, code, message) }
function text(value: unknown, max = 2000) { return typeof value === 'string' ? value.trim().slice(0, max) : '' }
function enumValue<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  const parsed = String(value || '').toUpperCase() as T
  if (!allowed.includes(parsed)) policyFail(422, 'DATA_MARKET_FIELD_INVALID', `${field} 无效`)
  return parsed
}
const confidenceRank = { VERY_LOW: 0, LOW: 1, MEDIUM: 2, HIGH: 3, VERY_HIGH: 4 } as const
const maturityRank = { EXPERIMENTAL: 0, VALIDATED: 1, PROVEN: 2, MATURE: 3, BATTLE_TESTED: 4 } as const

export type GradeInput = {
  qualityStatus: string
  overallScore: number | null
  correctnessScore: number
  confidenceLevel: keyof typeof confidenceRank
  maturityLevel: keyof typeof maturityRank
  holdoutClusterCount: number
  criticalIssueCount: number
}
export function determineDataProductGrade(snapshot: GradeInput): DataProductGrade | null {
  if (snapshot.qualityStatus !== 'READY' || snapshot.overallScore == null || snapshot.correctnessScore < 30 || snapshot.criticalIssueCount > 0) return null
  if (snapshot.overallScore >= 92 && confidenceRank[snapshot.confidenceLevel] >= confidenceRank.VERY_HIGH && maturityRank[snapshot.maturityLevel] >= maturityRank.MATURE && snapshot.holdoutClusterCount > 0) return 'COMPETITION_GRADE'
  if (snapshot.overallScore >= 85 && confidenceRank[snapshot.confidenceLevel] >= confidenceRank.HIGH && maturityRank[snapshot.maturityLevel] >= maturityRank.PROVEN && snapshot.holdoutClusterCount > 0) return 'VERIFIED'
  if (snapshot.overallScore >= 70 && confidenceRank[snapshot.confidenceLevel] >= confidenceRank.MEDIUM) return 'COMMUNITY'
  return null
}
function publicSnapshot(snapshot: any) {
  if (!snapshot) return undefined
  return {
    id: String(snapshot.id), slot: snapshot.slot, graphHash: snapshot.graphHash, qualityRuleVersion: snapshot.qualityRuleVersion,
    correctnessScore: snapshot.correctnessScore, discriminationScore: snapshot.discriminationScore,
    coverageScore: snapshot.coverageScore, diversityScore: snapshot.diversityScore, subtaskQualityScore: snapshot.subtaskQualityScore,
    stabilityScore: snapshot.stabilityScore, overallScore: snapshot.overallScore, confidenceScore: snapshot.confidenceScore,
    confidenceLevel: snapshot.confidenceLevel, maturityLevel: snapshot.maturityLevel, qualityStatus: snapshot.qualityStatus,
    criticalIssueCount: snapshot.criticalIssueCount, warningCount: snapshot.warningCount, createdAt: snapshot.createdAt,
  }
}
function publicProblem(problem: any) {
  return problem ? { id: String(problem.id), platform: problem.platform, problemId: problem.problemId, title: problem.title, sourceProblemId: problem.sourceProblemId } : undefined
}
function publicQualityCertificate(certificate: any) {
  if (!certificate || typeof certificate !== 'object' || Array.isArray(certificate)) return undefined
  return {
    certificateVersion: certificate.certificateVersion, generatedAt: certificate.generatedAt, productId: certificate.productId,
    problem: publicProblem(certificate.problem), testSet: certificate.testSet, grade: certificate.grade,
    quality: certificate.quality ? publicSnapshot(certificate.quality) : undefined,
  }
}
function productDto(product: any) {
  return {
    id: String(product.id), problemId: String(product.problemId), slot: product.slot, graphHash: product.graphHash,
    qualitySnapshotId: String(product.qualitySnapshotId), grade: product.grade, updatePolicy: product.updatePolicy,
    status: product.status, includes: product.includes, publishedAt: product.publishedAt, suspendedAt: product.suspendedAt,
    suspensionReason: product.suspensionReason, Problem: publicProblem(product.Problem),
    Prices: product.Prices?.map((price: any) => ({ id: String(price.id), licenseType: price.licenseType, amountCarits: price.amountCarits.toString(), pricingVersion: price.pricingVersion, difficultyLevel: price.difficultyLevel, difficultyRevision: price.difficultyRevision, validFrom: price.validFrom, supersededAt: price.supersededAt })),
    QualitySnapshot: publicSnapshot(product.QualitySnapshot),
  }
}
function purchaseDto(purchase: any): any {
  return {
    id: String(purchase.id), dataProductId: String(purchase.dataProductId), priceId: String(purchase.priceId),
    buyerOrganizationId: purchase.buyerOrganizationId, contestId: purchase.contestId, licenseType: purchase.licenseType,
    purchasedGraphHash: purchase.purchasedGraphHash, qualitySnapshotId: String(purchase.qualitySnapshotId),
    amountCarits: purchase.amountCarits.toString(), status: purchase.status, caritsTransactionId: String(purchase.caritsTransactionId),
    qualityCertificateSnapshot: publicQualityCertificate(purchase.qualityCertificateSnapshot), createdAt: purchase.createdAt,
    Product: purchase.Product ? productDto(purchase.Product) : undefined,
    Entitlement: purchase.Entitlement ? entitlementDto(purchase.Entitlement) : undefined,
  }
}
function entitlementDto(entitlement: any): any {
  return {
    id: entitlement.id, purchaseId: String(entitlement.purchaseId), problemId: String(entitlement.problemId), slot: entitlement.slot,
    buyerOrganizationId: entitlement.buyerOrganizationId, contestId: entitlement.contestId, licenseType: entitlement.licenseType,
    downloadAllowed: entitlement.downloadAllowed, importAllowed: entitlement.importAllowed, updatesUntil: entitlement.updatesUntil,
    revokedAt: entitlement.revokedAt, revokeReason: entitlement.revokeReason, createdAt: entitlement.createdAt,
    Purchase: entitlement.Purchase ? purchaseDto({ ...entitlement.Purchase, Entitlement: undefined }) : undefined,
  }
}
const productInclude = {
  Problem: { select: { id: true, platform: true, problemId: true, title: true, sourceProblemId: true, libraryScope: true, personalOwnerUserId: true, transferWriteFence: true, targetPendingTransferId: true, migratedToProblemId: true, organizationId: true, ownerId: true, status: true, visibility: true } },
  QualitySnapshot: true,
  Prices: { where: { supersededAt: null }, orderBy: [{ licenseType: 'asc' as const }, { pricingVersion: 'desc' as const }] },
}
async function includeProduct(id: number) { return prisma.dataProduct.findUnique({ where: { id }, include: productInclude }) }
const INCLUDE_LABELS: Record<string, string> = {
  validator: '输入检查程序',
  generator: '数据生成程序',
  std: '标准程序',
  editorial: '题解',
}
function normalizeIncludes(value: unknown) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const unsupported = ['validator', 'generator', 'std', 'editorial'].filter(key => input[key] === true)
  if (unsupported.length) policyFail(422, 'DATA_PRODUCT_INCLUDE_UNSUPPORTED', `暂不支持交付：${unsupported.map(key => INCLUDE_LABELS[key] || key).join('、')}`)
  if (input.testdata === false) policyFail(422, 'DATA_PRODUCT_TESTDATA_REQUIRED', '数据商品必须包含测试数据')
  return { testdata: true, checker: input.checker === true }
}

/** 发布和扣款前核对实际可交付字节；本地 Judge 引用不等于可下载对象。 */
export async function assertDataProductDeliverable(tx: Prisma.TransactionClient, problemId: number, slot: 'STABLE' | 'EVOLVING') {
  const include = { InputObject: true, OutputObject: true } as const
  const [cases, groups] = await Promise.all([
    tx.problemTestSetSlotCase.findMany({ where: { problemId, slot }, include, take: 10_001 }),
    tx.problemTestSetSlotGroupCase.findMany({ where: { problemId, slot }, include, take: 10_001 }),
  ])
  const selected = [...cases, ...groups]
  if (!selected.length || selected.length > 10_000) policyFail(409, 'DATA_DELIVERY_UNAVAILABLE', '当前数据无法完整交付，暂不可出售或购买')
  const objects = [...new Map(selected.flatMap(item => [item.InputObject, item.OutputObject]).map(object => [object.id, object])).values()]
  if (objects.some(object => object.problemId !== problemId || object.storageKey.startsWith('judge-local/') || object.size < 0 || object.size > 64 * 1024 * 1024)
      || objects.reduce((sum, object) => sum + object.size, 0) > 256 * 1024 * 1024) policyFail(409, 'DATA_DELIVERY_STORAGE_UNAVAILABLE', '当前存储暂不支持完整交付，不能出售或扣款')
  const store = getTestdataBlobStore()
  const signal = AbortSignal.timeout(15_000)
  try {
    for (const object of objects) {
      signal.throwIfAborted()
      const bytes = await store.get(problemBlobKey(String(problemId), object.storageKey), { maxBytes: object.size, signal })
      if (bytes.length !== object.size || crypto.createHash('sha256').update(bytes).digest('hex') !== object.sha256) throw new Error('CONTENT_MISMATCH')
    }
  } catch {
    policyFail(409, 'DATA_DELIVERY_STORAGE_UNAVAILABLE', '数据文件缺失、校验不通过或暂不可读取，未进行扣款')
  }
}

export async function createDataProduct(user: JwtPayload, problemId: number, body: any) {
  const slot = body?.slot === 'EVOLVING' ? 'EVOLVING' : 'STABLE'
  const snapshotId = Number(body?.qualitySnapshotId)
  const updatePolicy = enumValue(body?.updatePolicy, SALE_UPDATE_POLICIES, '数据访问方式')
  const requestedLicenses: DataLicenseType[] = body?.allowedLicenses === undefined ? [...LICENSES] : Array.isArray(body.allowedLicenses)
    ? [...new Set<DataLicenseType>(body.allowedLicenses.map((item: unknown) => enumValue(item, LICENSES, '授权范围')))] : []
  if (!Number.isSafeInteger(snapshotId) || snapshotId <= 0) policyFail(422, 'DATA_PRODUCT_BINDING_REQUIRED', '必须关联当前测试数据的质量报告')
  if (!requestedLicenses.length) policyFail(422, 'DATA_PRODUCT_LICENSE_REQUIRED', '至少开放一种许可证')
  const [problem, current, snapshot] = await Promise.all([
    prisma.problem.findUnique({ where: { id: problemId } }),
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot } } }),
    prisma.testSetQualitySnapshot.findFirst({ where: { id: snapshotId, problemId, slot } }),
  ])
  if (!problem || problem.libraryScope === 'personal' || !canModifyProblem(user, problem)) policyFail(403, 'DATA_PRODUCT_FORBIDDEN', '只有题目管理员可以发布数据商品')
  if (!current || !snapshot || snapshot.graphHash !== current.graphHash) policyFail(422, 'DATA_PRODUCT_BINDING_INVALID', '质量报告与当前测试数据不匹配')
  const critical = await prisma.testSetQualityIncident.count({ where: { problemId, slot, affectedGraphHash: current.graphHash, severity: 'CRITICAL', status: { not: 'RESOLVED' } } })
  if (critical) policyFail(409, 'DATA_PRODUCT_CRITICAL_INCIDENT', '当前测试数据存在未解决的严重质量问题')
  const grade = determineDataProductGrade(snapshot as GradeInput)
  if (!grade) policyFail(409, 'DATA_PRODUCT_QUALITY_INELIGIBLE', '质量报告尚未达到出售门槛')
  const sellerOrganizationId = problem.libraryScope === 'school' ? problem.organizationId : null
  return prisma.$transaction(async tx => {
  await acquireProblemMutationLock(tx, problemId)
  const lockedSlot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot } } })
  if (!lockedSlot || lockedSlot.writerGateClosed || lockedSlot.graphHash !== current.graphHash || lockedSlot.fencingToken !== current.fencingToken) policyFail(409, 'DATA_PRODUCT_TEST_SET_CHANGED', '数据已变化，请重新认证后发布')
  await assertDataProductDeliverable(tx, problemId, slot)
  const product = await tx.dataProduct.create({ data: {
    problemId, slot, graphHash: current.graphHash, qualitySnapshotId: snapshotId,
    sellerType: sellerOrganizationId ? 'ORGANIZATION' : 'USER', sellerUserId: user.userId, sellerOrganizationId,
    grade, updatePolicy, includes: normalizeIncludes(body?.includes),
    Prices: { create: requestedLicenses.map(licenseType => {
      const difficultyLevel = publicDifficultyDto(problem).difficulty
      const amountCarits = automaticPriceCarits(grade, licenseType, difficultyLevel)
      return { licenseType, amountCarits, pricingVersion: PRICING_VERSION, difficultyLevel, difficultyRevision: problem.difficultyRevision, pricingEvidence: { grade, licenseType, difficultyLevel, difficultyRevision: problem.difficultyRevision, policyVersion: PRICING_VERSION, formula: 'grade_base_x_license_factor_x_difficulty_multiplier_round_5' } }
    }) },
  } })
  const loaded = await tx.dataProduct.findUniqueOrThrow({ where: { id: product.id }, include: productInclude })
  // 提交前校验完整成功响应，契约错误必须与创建记录一起回滚。
  return DataMarketContracts.createProduct.data.parse(productDto(loaded))
  }, { timeout: 45_000 })
}
export async function listDataProducts(user: JwtPayload, query: Record<string, unknown> = {}) {
  const problemId = query.problemId === undefined ? undefined : Number(query.problemId)
  const { page, pageSize } = PaginationQuerySchema.parse(query)
  const where: Prisma.DataProductWhereInput = {
    status: 'ACTIVE', updatePolicy: 'CURRENT_SLOT', Problem: problemViewWhere(user),
    ...(problemId ? { problemId } : {}),
  }
  const [rows, total] = await prisma.$transaction([
    prisma.dataProduct.findMany({ where, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: productInclude }),
    prisma.dataProduct.count({ where }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  return { items: rows.map(productDto), page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
}
export async function getDataProduct(user: JwtPayload, id: number) {
  const product = await includeProduct(id)
  if (!product || !await canViewProblemAsync(user, product.Problem)) policyFail(404, 'DATA_PRODUCT_NOT_FOUND', '数据商品不存在')
  return productDto(product)
}
async function purchaseScope(user: JwtPayload, licenseType: DataLicenseType, body: any) {
  if (licenseType === 'PERSONAL') return { buyerOrganizationId: null, contestId: null, payer: { ownerType: 'USER' as const, userId: user.userId } }
  if (licenseType === 'ORGANIZATION') {
    const organizationId = Number(body?.organizationId)
    if (!Number.isSafeInteger(organizationId) || organizationId <= 0) policyFail(422, 'DATA_LICENSE_SCOPE_REQUIRED', '组织许可证必须选择所属组织')
    if (!await hasOrganizationCapability(user.userId, organizationId, 'organization.finance.spend', { requireMembership: true })) policyFail(403, 'DATA_LICENSE_SCOPE_FORBIDDEN', '当前身份没有组织资产支出权限，请联系组织负责人')
    return { buyerOrganizationId: organizationId, contestId: null, payer: { ownerType: 'ORGANIZATION' as const, organizationId } }
  }
  const publicContestId = String(body?.contestId ?? '')
  if (!/^\d+$/.test(publicContestId)) policyFail(422, 'DATA_LICENSE_SCOPE_REQUIRED', '比赛许可证必须选择有效比赛')
  const resolved = await findContestForLicense(Number(publicContestId))
  const contest = resolved?.contest || null
  const teamManager = contest?.Team?.TeamMember.some((member: any) => member.userId === user.userId && member.status === 'active' && ['owner', 'admin'].includes(member.role))
  const organizationManager = contest?.organizationId ? await hasOrganizationCapability(user.userId, contest.organizationId, 'contest.manage') : false
  if (!contest || (!isPlatformManager(user.accountRole) && !teamManager && !organizationManager)) policyFail(403, 'DATA_LICENSE_SCOPE_FORBIDDEN', '只有比赛所属团队或组织管理员可以购买比赛许可证')
  return { buyerOrganizationId: contest.organizationId || contest.Team?.organizationId || null, contestId: resolved!.canonical.id, payer: { ownerType: 'USER' as const, userId: user.userId } }
}
function activeEntitlementScope(licenseType: DataLicenseType, buyerUserId: number, scope: { buyerOrganizationId: number | null; contestId: number | null }) {
  if (licenseType === 'PERSONAL') return { licenseType, buyerUserId }
  if (licenseType === 'ORGANIZATION') return { licenseType, buyerOrganizationId: scope.buyerOrganizationId }
  return { licenseType, contestId: scope.contestId }
}
function isPurchaseSerializationConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === 'P2034') return true
  // 账本的原生锁定查询将 PostgreSQL 事务冲突包装为 P2010，而非 P2034。
  if (error.code === 'P2010' && ['40001', '40P01'].includes(String(error.meta?.code))) return true
  if (error.code !== 'P2002') return false
  const target = error.meta?.target
  if (typeof target === 'string') return [
    'DataEntitlement_active_personal_slot_key', 'DataEntitlement_active_organization_slot_key', 'DataEntitlement_active_contest_slot_key',
  ].includes(target)
  if (error.meta?.modelName !== 'DataEntitlement' || !Array.isArray(target)) return false
  const keys = new Set(target)
  return keys.size === 3 && keys.has('problemId') && keys.has('slot') &&
    ['buyerUserId', 'buyerOrganizationId', 'contestId'].some(key => keys.has(key))
}
function requestFingerprint(input: Record<string, unknown>) { return crypto.createHash('sha256').update(JSON.stringify(input, Object.keys(input).sort())).digest('hex') }
function qualityCertificate(product: any) {
  return { certificateVersion: 2, generatedAt: new Date().toISOString(), productId: product.id, problem: publicProblem(product.Problem), testSet: { slot: product.slot, graphHash: product.graphHash }, grade: product.grade, quality: publicSnapshot(product.QualitySnapshot) }
}
export async function purchaseDataProduct(user: JwtPayload, productId: number, body: any, idempotencyKey: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) policyFail(400, 'IDEMPOTENCY_KEY_REQUIRED', '请求参数异常，请刷新后重试')
  if (body && ['price', 'amount', 'amountCarits', 'priceId'].some(key => Object.prototype.hasOwnProperty.call(body, key))) policyFail(422, 'CLIENT_PRICE_FORBIDDEN', '购买价格只能由服务端读取')
  const licenseType = enumValue(body?.license, LICENSES, '授权类型')
  const scope = await purchaseScope(user, licenseType, body)
  const fingerprint = requestFingerprint({ productId, licenseType, buyerUserId: user.userId, buyerOrganizationId: scope.buyerOrganizationId, contestId: scope.contestId })
  // SERIALIZABLE 在等待锁前即可取得快照；冲突必须用新事务重读，不复用旧快照。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async tx => {
        if (scope.buyerOrganizationId && licenseType === 'ORGANIZATION') {
          const authorization = await resolveOrganizationAuthorization(user.userId, scope.buyerOrganizationId, tx)
          if (!authorization?.capabilities.has('organization.finance.spend')) policyFail(403, 'DATA_LICENSE_SCOPE_FORBIDDEN', '当前身份没有组织资产支出权限，请联系组织负责人')
        }
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-purchase:${idempotencyKey}`}, 0)) IS NULL AS locked`
        const existing = await tx.dataPurchase.findUnique({ where: { idempotencyKey }, include: { Entitlement: true } })
        if (existing) {
          if (existing.requestFingerprint !== fingerprint) policyFail(409, 'IDEMPOTENCY_KEY_REUSED', '该操作已提交或已失效，请刷新后重试')
          return DataMarketContracts.purchase.data.parse(purchaseDto(existing))
        }
        const product = await tx.dataProduct.findUnique({ where: { id: productId }, include: productInclude })
        if (!product || !await canViewProblemAsync(user, product.Problem)) policyFail(404, 'DATA_PRODUCT_NOT_FOUND', '数据商品不存在')
        if (product.status !== 'ACTIVE') policyFail(409, 'DATA_PRODUCT_NOT_AVAILABLE', '数据商品当前不可购买')
        if (product.updatePolicy !== 'CURRENT_SLOT') policyFail(409, 'DATA_PRODUCT_POLICY_RETIRED', '该商品使用已停售的旧版访问承诺，已有购买权益保留，请选择当前数据访问权商品')
        await acquireProblemMutationLock(tx, product.problemId)
        const current = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: product.problemId, slot: product.slot } } })
        if (!current || current.writerGateClosed || current.graphHash !== product.graphHash) policyFail(409, 'DATA_PRODUCT_TEST_SET_CHANGED', '商品对应的测试数据已更新，请由发布者重新认证并发布')
        if (product.QualitySnapshot.qualityStatus !== 'READY' || product.QualitySnapshot.criticalIssueCount > 0) policyFail(409, 'DATA_PRODUCT_CERTIFICATE_INVALID', '商品质量证书当前不可用于购买')
        // Lock the active price row, then re-read it. Difficulty confirmation can rotate
        // prices concurrently; a purchase must debit exactly the version it locked.
        const lockedPriceRows = await tx.$queryRaw<Array<{ id: number }>>`SELECT "id" FROM "DataProductPrice" WHERE "dataProductId" = ${product.id} AND "licenseType" = ${licenseType}::"DataLicenseType" AND "supersededAt" IS NULL FOR UPDATE`
        const price = lockedPriceRows[0] ? await tx.dataProductPrice.findUnique({ where: { id: lockedPriceRows[0].id } }) : null
        if (!price || price.supersededAt !== null) policyFail(422, 'DATA_PRODUCT_LICENSE_UNAVAILABLE', '该商品未开放所选许可证')
        const beneficiary = licenseType === 'PERSONAL' ? user.userId : licenseType === 'ORGANIZATION' ? scope.buyerOrganizationId : scope.contestId
        const scopeLock = `data-entitlement:${licenseType}:${beneficiary}:${product.problemId}:${product.slot}`
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scopeLock}, 0)) IS NULL AS locked`
        const duplicate = await tx.dataEntitlement.findFirst({ where: {
          revokedAt: null, problemId: product.problemId, slot: product.slot,
          ...activeEntitlementScope(licenseType, user.userId, scope),
        } })
        if (duplicate) policyFail(409, 'DATA_PRODUCT_ALREADY_OWNED', '当前授权范围已拥有该题数据访问权')
        await assertDataProductDeliverable(tx, product.problemId, product.slot)
        const purchaseReferenceId = idempotencyKey
        const transaction = await postCaritsTransaction(tx, {
          type: 'data_product_purchase', idempotencyKey: `data-purchase:${idempotencyKey}`, referenceType: 'data_purchase', referenceId: purchaseReferenceId,
          operatorUserId: user.userId, organizationId: scope.buyerOrganizationId || undefined,
          metadata: { productId, licenseType, slot: product.slot, graphHash: product.graphHash, priceId: price.id, pricingVersion: price.pricingVersion },
          entries: [{ owner: scope.payer, amount: -price.amountCarits }, { owner: { ownerType: 'SYSTEM', systemKey: SYSTEM_RESOURCE_SINK }, amount: price.amountCarits, allowNegative: true }],
        })
        const purchase = await tx.dataPurchase.create({ data: {
          dataProductId: product.id, priceId: price.id, buyerUserId: user.userId, buyerOrganizationId: scope.buyerOrganizationId,
          contestId: scope.contestId, licenseType, purchasedGraphHash: product.graphHash, qualitySnapshotId: product.qualitySnapshotId,
          amountCarits: price.amountCarits, idempotencyKey, requestFingerprint: fingerprint, caritsTransactionId: transaction.id,
          qualityCertificateSnapshot: qualityCertificate(product),
        } })
        const entitlement = await tx.dataEntitlement.create({ data: {
          id: crypto.randomUUID(), purchaseId: purchase.id, problemId: product.problemId, slot: product.slot, buyerUserId: user.userId, buyerOrganizationId: scope.buyerOrganizationId,
          contestId: scope.contestId, licenseType, updatesUntil: null,
        } })
        // 写后响应未知可用原幂等键重试；不允许不合法 DTO 在扣款事务外才失败。
        return DataMarketContracts.purchase.data.parse(purchaseDto({ ...purchase, Entitlement: entitlement }))
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (!isPurchaseSerializationConflict(error)) throw error
      if (attempt === 2) policyFail(409, 'DATA_PURCHASE_CONFLICT', '相同授权范围正在处理购买，请使用原请求重试')
    }
  }
  policyFail(409, 'DATA_PURCHASE_CONFLICT', '相同授权范围正在处理购买，请使用原请求重试')
}

async function accessibleScopeIds(user: JwtPayload) {
  const [authorizations, teamMemberships] = await Promise.all([
    resolveOrganizationAuthorizationsForUser(user.userId),
    prisma.teamMember.findMany({ where: { userId: user.userId, status: 'active', role: { in: ['owner', 'admin'] } }, select: { teamId: true } }),
  ])
  const organizationIds = authorizations.filter(item => item.capabilities.has('contest.manage')).map(item => item.organizationId)
  const contests = await listContestIdsForLicenseScopes({ organizationIds, teamIds: teamMemberships.map(item => item.teamId) })
  return { organizations: organizationIds, contests }
}
function entitlementVisible(user: JwtPayload, entitlement: DataEntitlement, scopes: { organizations: number[]; contests: number[] }) {
  if (isPlatformManager(user.accountRole)) return true
  if (entitlement.licenseType === 'PERSONAL') return entitlement.buyerUserId === user.userId
  if (entitlement.licenseType === 'ORGANIZATION') return Boolean(entitlement.buyerOrganizationId && scopes.organizations.includes(entitlement.buyerOrganizationId))
  return Boolean(entitlement.contestId && scopes.contests.includes(entitlement.contestId))
}
function entitlementVisibilityWhere(user: JwtPayload, scopes: { organizations: number[]; contests: number[] }) {
  return isPlatformManager(user.accountRole) ? {} : { OR: [
    { licenseType: 'PERSONAL' as const, buyerUserId: user.userId },
    { licenseType: 'ORGANIZATION' as const, buyerOrganizationId: { in: scopes.organizations } },
    { licenseType: 'CONTEST' as const, contestId: { in: scopes.contests } },
  ] }
}
const purchaseInclude = { Entitlement: true, Product: { include: productInclude } } as const
export async function listDataPurchases(user: JwtPayload, query: Record<string, unknown> = {}) {
  const { page, pageSize } = PaginationQuerySchema.parse(query)
  const where = entitlementVisibilityWhere(user, await accessibleScopeIds(user))
  const [rows, total] = await prisma.$transaction([
    prisma.dataPurchase.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: purchaseInclude }),
    prisma.dataPurchase.count({ where }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  return { items: rows.map(purchaseDto), page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
}
export async function listDataEntitlements(user: JwtPayload, query: Record<string, unknown> = {}) {
  const { page, pageSize } = PaginationQuerySchema.parse(query)
  const where = entitlementVisibilityWhere(user, await accessibleScopeIds(user))
  const [rows, total] = await prisma.$transaction([
    prisma.dataEntitlement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: { Purchase: { include: { Product: { include: productInclude } } } } }),
    prisma.dataEntitlement.count({ where }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  return { items: rows.map(entitlementDto), page, pageSize, total, totalPages: Math.ceil(total / pageSize) }
}
export async function getDataEntitlement(user: JwtPayload, id: string) {
  const [entitlement, scopes] = await Promise.all([
    prisma.dataEntitlement.findUnique({ where: { id }, include: { Purchase: { include: { Product: { include: productInclude } } } } }),
    accessibleScopeIds(user),
  ])
  if (!entitlement || !entitlementVisible(user, entitlement, scopes)) policyFail(404, 'DATA_ENTITLEMENT_NOT_FOUND', '数据授权不存在')
  return entitlementDto(entitlement)
}
async function requireEntitlement(user: JwtPayload, entitlementId: string) {
  const [entitlement, scopes] = await Promise.all([
    prisma.dataEntitlement.findUnique({ where: { id: entitlementId }, include: { Purchase: { include: { Product: { include: { Problem: true } } } } } }),
    accessibleScopeIds(user),
  ])
  if (!entitlement || !entitlementVisible(user, entitlement, scopes) || entitlement.revokedAt) policyFail(404, 'DATA_ENTITLEMENT_NOT_FOUND', '数据授权不存在')
  return { entitlement, product: entitlement.Purchase.Product }
}
const DELIVERY_TTL_MS = 15 * 60_000
const DELIVERY_READ_TIMEOUT_MS = 30_000
const DELIVERY_RETAIN_GRACE_MS = 2 * 60_000
const DELIVERY_MAX_OBJECT_BYTES = 64 * 1024 * 1024
const DELIVERY_MAX_CASES = 10_000

export async function getEntitlementManifest(user: JwtPayload, entitlementId: string) {
  const { entitlement, product } = await requireEntitlement(user, entitlementId)
  const includes = product.includes as Record<string, boolean>
  if (!entitlement.downloadAllowed || !includes.testdata) policyFail(403, 'DATA_ENTITLEMENT_DOWNLOAD_FORBIDDEN', '当前授权不允许下载测试数据')
  if (!await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: product.problemId, slot: product.slot } }, select: { problemId: true } })) {
    policyFail(409, 'DATA_DELIVERY_NOT_READY', '当前评测数据尚未配置，请联系题目维护者')
  }
  const held = await acquireTestSetReader({ problemId: product.problemId, slot: product.slot, ownerType: 'DATA_EXPORT', ownerId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60_000) })
    .catch(error => { if (error instanceof TestSetSlotBusyError) policyFail(409, 'DATA_DELIVERY_UPDATING', '评测数据正在更新，请稍后重新打开授权清单'); throw error })
  try {
    return await prisma.$transaction(async tx => {
      // 同一经办人限量创建窗口；对象引用必须在释放槽 Reader 前持久化。
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-delivery:${user.userId}`}, 0)) IS NULL AS locked`
      await acquireProblemMutationLock(tx, product.problemId)
      const now = new Date()
      const existing = await tx.dataDeliveryWindow.findFirst({ where: { actorId: user.userId, entitlementId, expiresAt: { gt: now } }, orderBy: { createdAt: 'desc' } })
      if (existing) {
        const saved = DataMarketContracts.manifest.data.parse(existing.manifest)
        if (saved.testSet.fencingToken === held.slot.fencingToken && saved.testSet.graphHash === held.slot.graphHash) return saved
      }
      if (await tx.dataDeliveryWindow.count({ where: { actorId: user.userId, expiresAt: { gt: now } } }) >= 10) {
        policyFail(429, 'DATA_DELIVERY_LIMIT', '同时下载的数据批次过多，请完成已有下载或稍后重试')
      }
      const [cases, groupCases, quality] = await Promise.all([
        tx.problemTestSetSlotCase.findMany({ where: { problemId: product.problemId, slot: product.slot }, orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }], take: DELIVERY_MAX_CASES + 1, include: { InputObject: true, OutputObject: true } }),
        tx.problemTestSetSlotGroupCase.findMany({ where: { problemId: product.problemId, slot: product.slot }, orderBy: [{ groupId: 'asc' }, { orderIndex: 'asc' }, { id: 'asc' }], take: DELIVERY_MAX_CASES + 1, include: { InputObject: true, OutputObject: true, Group: { include: { Subtask: true } } } }),
        tx.testSetQualitySnapshot.findFirst({ where: { problemId: product.problemId, slot: product.slot, graphHash: held.slot.graphHash, qualityStatus: 'READY' }, orderBy: { createdAt: 'desc' } }),
      ])
      const selected = held.slot.mode === 'acm' ? cases : groupCases
      if (selected.length > DELIVERY_MAX_CASES) policyFail(422, 'DATA_DELIVERY_TOO_LARGE', '本批测试数据过多，暂不能在线下载，请联系题目维护者')
      const objects = new Map<number, { id: number; sha256: string; size: number; storageKey: string }>()
      for (const item of selected) for (const object of [item.InputObject, item.OutputObject]) {
        if (object.storageKey.startsWith('judge-local/')) policyFail(503, 'DATA_DELIVERY_STORAGE_UNAVAILABLE', '当前评测存储尚不支持数据下载，请联系维护者')
        if (!Number.isSafeInteger(object.size) || object.size < 0 || object.size > DELIVERY_MAX_OBJECT_BYTES) policyFail(422, 'DATA_DELIVERY_TOO_LARGE', '单个测试文件超过在线下载范围，请联系题目维护者')
        objects.set(object.id, object)
      }
      const deliveryId = crypto.randomUUID(), expiresAt = new Date(now.getTime() + DELIVERY_TTL_MS)
      const objectRef = (object: { id: number; sha256: string; size: number }) => ({ id: object.id, sha256: object.sha256, size: object.size, downloadHref: `/api/data-entitlements/${entitlementId}/objects/${object.id}?deliveryId=${deliveryId}` })
      const manifestCases = held.slot.mode === 'acm'
        ? cases.map(item => ({ orderIndex: item.orderIndex, inputName: item.inputName, outputName: item.outputName, input: objectRef(item.InputObject), output: objectRef(item.OutputObject) }))
        : groupCases.map(item => ({ subtaskId: item.Group.Subtask.subtaskId, groupKey: item.Group.key, orderIndex: item.orderIndex, inputName: item.inputName, outputName: item.outputName, input: objectRef(item.InputObject), output: objectRef(item.OutputObject) }))
      const manifest = DataMarketContracts.manifest.data.parse({
        manifestVersion: 3, deliveryId, expiresAt: expiresAt.toISOString(), entitlementId, licenseType: entitlement.licenseType,
        problem: { id: product.Problem.id, problemId: product.Problem.problemId, title: product.Problem.title },
        testSet: { slot: product.slot, graphHash: held.slot.graphHash, mode: held.slot.mode, judgeConfigHash: held.slot.judgeConfigHash, fencingToken: held.slot.fencingToken },
        qualityCertificate: publicSnapshot(quality), includes, judgeConfig: includes.checker ? held.slot.judgeConfig : undefined,
        cases: manifestCases,
      })
      const encoded = JSON.stringify(manifest)
      if (Buffer.byteLength(encoded) > 8 * 1024 * 1024) policyFail(422, 'DATA_DELIVERY_TOO_LARGE', '下载清单过大，请联系题目维护者')
      await tx.dataDeliveryWindow.create({ data: {
        id: deliveryId, actorId: user.userId, entitlementId, expiresAt,
        retainUntil: new Date(expiresAt.getTime() + DELIVERY_RETAIN_GRACE_MS), manifest: JSON.parse(encoded),
        Objects: { create: [...objects.values()].map(object => ({ objectId: object.id, sha256: object.sha256, size: object.size, storageKey: object.storageKey })) },
      } })
      return manifest
    }, { timeout: 30_000 })
  } finally { await releaseTestSetReader(held.reader.id) }
}
export async function readEntitlementObject(user: JwtPayload, entitlementId: string, objectId: number, deliveryId: string) {
  if (!Number.isSafeInteger(objectId) || objectId <= 0) policyFail(404, 'DATA_OBJECT_NOT_FOUND', '数据对象不存在')
  const { entitlement, product } = await requireEntitlement(user, entitlementId)
  const includes = product.includes as Record<string, boolean>
  if (!entitlement.downloadAllowed || !includes.testdata) policyFail(403, 'DATA_ENTITLEMENT_DOWNLOAD_FORBIDDEN', '当前授权不允许下载测试数据')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deliveryId)) policyFail(422, 'DATA_DELIVERY_REQUIRED', '请重新打开授权清单后下载')
  const window = await prisma.dataDeliveryWindow.findFirst({ where: { id: deliveryId, entitlementId, actorId: user.userId } })
  if (!window) policyFail(404, 'DATA_DELIVERY_NOT_FOUND', '下载批次不存在，请重新打开授权清单')
  if (window.expiresAt.getTime() <= Date.now()) policyFail(410, 'DATA_DELIVERY_EXPIRED', '下载批次已过期，请重新打开授权清单')
  const object = await prisma.dataDeliveryObject.findUnique({ where: { windowId_objectId: { windowId: deliveryId, objectId } }, include: { Object: { select: { problemId: true } } } })
  if (!object || object.Object.problemId !== product.problemId) policyFail(404, 'DATA_OBJECT_NOT_ENTITLED', '该文件不属于当前下载批次')
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const content = await Promise.race([
      getTestdataBlobStore().get(problemBlobKey(String(product.problemId), object.storageKey), { maxBytes: object.size, signal: controller.signal }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new DataMarketError(504, 'DATA_DELIVERY_TIMEOUT', '文件读取超时，请在有效期内重试')); controller.abort() }, DELIVERY_READ_TIMEOUT_MS) }),
    ])
    if (content.length !== object.size || crypto.createHash('sha256').update(content).digest('hex') !== object.sha256) {
      policyFail(409, 'DATA_DELIVERY_INTEGRITY_FAILED', '测试文件校验失败，请联系题目维护者，不要使用本次文件')
    }
    // 下载窗口不替代实时授权；读取期间撤销或移除成员也不得交付。
    const latest = await requireEntitlement(user, entitlementId)
    if (!latest.entitlement.downloadAllowed || !(latest.product.includes as Record<string, boolean>).testdata) policyFail(403, 'DATA_ENTITLEMENT_DOWNLOAD_FORBIDDEN', '当前授权不允许下载测试数据')
    return { content, sha256: object.sha256, fileName: 'testdata.bin' }
  } catch (error) {
    if (error instanceof DataMarketError) throw error
    policyFail(503, 'DATA_DELIVERY_STORAGE_UNAVAILABLE', '测试文件暂时无法读取，请稍后重试')
  } finally { if (timer) clearTimeout(timer); controller.abort() }
}
export async function upgradeDataEntitlement(user: JwtPayload, id: string, _body: any) {
  await getDataEntitlement(user, id)
  policyFail(410, 'DATA_ENTITLEMENT_UPGRADE_RETIRED', '双槽模型下授权始终读取当前数据，不再存在版本升级')
}

function incidentDto(incident: TestSetQualityIncident) {
  return { ...incident, id: String(incident.id), problemId: String(incident.problemId) }
}

async function suspendForCriticalIncident(tx: Prisma.TransactionClient, incident: { id: number; problemId: number; slot: 'STABLE' | 'EVOLVING'; affectedGraphHash: string; description: string }) {
  await tx.dataProduct.updateMany({ where: { problemId: incident.problemId, slot: incident.slot, graphHash: incident.affectedGraphHash, status: 'ACTIVE' }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspensionReason: incident.description, suspensionIncidentId: incident.id } })
  const affected = await tx.dataEntitlement.findMany({ where: { revokedAt: null, problemId: incident.problemId }, select: { buyerUserId: true } })
  for (const entitlement of affected) await notificationService.create({ userId: entitlement.buyerUserId, type: 'data_quality_critical_incident', title: '已购数据发现严重质量问题', body: incident.description, href: '/personal/data-market', sourceType: 'test_set_quality_incident', sourceId: String(incident.id) }, tx)
}
export async function createQualityIncident(user: JwtPayload, body: any) {
  const problemId = Number(body?.problemId)
  const slot = body?.slot === 'EVOLVING' ? 'EVOLVING' : 'STABLE'
  const severity = enumValue(body?.severity, INCIDENT_SEVERITIES, '严重程度')
  if (!Number.isSafeInteger(problemId) || problemId <= 0) policyFail(422, 'QUALITY_INCIDENT_FORBIDDEN', '题目标识无效')
  const type = text(body?.type, 100), description = text(body?.description, 10_000)
  const [problem, current] = await Promise.all([prisma.problem.findUnique({ where: { id: problemId } }), prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot } } })])
  if (!problem || !current || !canModifyProblem(user, problem)) policyFail(403, 'QUALITY_INCIDENT_FORBIDDEN', '只有题目管理员可以登记当前测试数据的质量问题')
  if (!type || description.length < 10) policyFail(422, 'QUALITY_INCIDENT_DETAILS_REQUIRED', '事故类型和至少 10 个字符的说明为必填项')
  const evidence = body?.evidence && typeof body.evidence === 'object' ? body.evidence : {}
  const incident = await prisma.$transaction(async tx => {
    const critical = severity === 'CRITICAL'
    const created = await tx.testSetQualityIncident.create({ data: { problemId, slot, affectedGraphHash: current.graphHash, severity, type, description, evidence, status: critical ? 'CONFIRMED' : 'OPEN', discoveredByUserId: user.userId, confirmedByUserId: critical ? user.userId : null, confirmedAt: critical ? new Date() : null } })
    if (critical) await suspendForCriticalIncident(tx, created)
    return created
  })
  if (incident.severity === 'CRITICAL') await enqueueQualityAfterIncident(incident.problemId, user.userId)
  return incidentDto(incident)
}
export async function listQualityIncidents(user: JwtPayload, problemId: number) {
  const problem = await prisma.problem.findUnique({ where: { id: problemId } })
  if (!problem || problem.libraryScope === 'personal' || !canModifyProblem(user, problem)) policyFail(403, 'QUALITY_INCIDENT_FORBIDDEN', '只有题目管理员可以读取质量事故')
  return (await prisma.testSetQualityIncident.findMany({ where: { problemId }, orderBy: { discoveredAt: 'desc' } })).map(incidentDto)
}
export async function confirmQualityIncident(user: JwtPayload, id: number) {
  const incident = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`quality-incident:${id}`}, 0)) IS NULL AS locked`
    const found = await tx.testSetQualityIncident.findUnique({ where: { id }, include: { Problem: true } })
    if (!found || !canModifyProblem(user, found.Problem)) policyFail(403, 'QUALITY_INCIDENT_FORBIDDEN', '只有题目管理员可以确认质量事故')
    if (found.status !== 'OPEN') return { ...found, Problem: publicDifficultyDto(found.Problem) }
    const updated = await tx.testSetQualityIncident.update({ where: { id }, data: { status: 'CONFIRMED', confirmedByUserId: user.userId, confirmedAt: new Date() } })
    if (updated.severity === 'CRITICAL') await suspendForCriticalIncident(tx, updated)
    return updated
  })
  await enqueueQualityAfterIncident(incident.problemId, user.userId)
  return incidentDto(incident)
}
async function enqueueQualityAfterIncident(problemId: number, userId: number) {
  await import('../problem/problem.quality.service').then(({ enqueueLatestQualityAfterEvidenceChange }) => enqueueLatestQualityAfterEvidenceChange(problemId, userId))
    .catch(error => console.warn('[quality-evaluation] incident change enqueue skipped', { problemId, error: (error as Error).message }))
}
export async function resolveQualityIncident(user: JwtPayload, id: number, body: any) {
  const fixedByGraphHash = text(body?.fixedByGraphHash, 100)
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`quality-incident:${id}`}, 0)) IS NULL AS locked`
    const incident = await tx.testSetQualityIncident.findUnique({ where: { id }, include: { Problem: true } })
    if (!incident || !canModifyProblem(user, incident.Problem)) policyFail(403, 'QUALITY_INCIDENT_FORBIDDEN', '只有题目管理员可以解决质量事故')
    if (incident.status === 'RESOLVED') return { ...incident, Problem: publicDifficultyDto(incident.Problem) }
    if (incident.severity === 'CRITICAL') {
      const current = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: incident.problemId, slot: incident.slot } } })
      if (!current || !fixedByGraphHash || fixedByGraphHash === incident.affectedGraphHash || current.graphHash !== fixedByGraphHash) policyFail(422, 'QUALITY_INCIDENT_FIX_REQUIRED', '严重质量事故必须由当前数据槽的新图哈希修复')
      const certificate = await tx.testSetQualitySnapshot.findFirst({ where: { problemId: incident.problemId, slot: incident.slot, graphHash: fixedByGraphHash, qualityStatus: 'READY', criticalIssueCount: 0 } })
      if (!certificate) policyFail(422, 'QUALITY_INCIDENT_FIX_INVALID', '当前修复数据尚无可用质量证书')
    }
    return tx.testSetQualityIncident.update({ where: { id }, data: { status: 'RESOLVED', resolvedByUserId: user.userId, resolvedAt: new Date(), fixedByGraphHash: fixedByGraphHash || null } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  await enqueueQualityAfterIncident(result.problemId, user.userId)
  return incidentDto(result)
}
