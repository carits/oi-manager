import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint, paginatedDataSchema, PaginationQuerySchema } from './http'

export const DataLicenseSchema = z.enum(['PERSONAL', 'ORGANIZATION', 'CONTEST'])
export type DataLicense = z.infer<typeof DataLicenseSchema>
// 旧承诺仅用于历史响应；新发布入口只接受当前数据访问权。
export const DataProductUpdatePolicySchema = z.enum(['CURRENT_SLOT', 'SNAPSHOT', 'UPDATE_90D', 'LIFETIME_UPDATES'])
const ResourceIdTextSchema = z.string().regex(/^[1-9]\d*$/)
const SlotSchema = z.enum(['STABLE', 'EVOLVING'])
const QualityCertificateSchema = z.object({
  id: ResourceIdTextSchema.optional(), slot: SlotSchema, graphHash: z.string(), overallScore: z.number().nullable(),
  correctnessScore: z.number(), discriminationScore: z.number(), coverageScore: z.number(),
  confidenceLevel: z.string(), maturityLevel: z.string(),
}).passthrough()

export const DataProductSchema = z.object({
  id: ResourceIdTextSchema, problemId: ResourceIdTextSchema, slot: SlotSchema, graphHash: z.string(), qualitySnapshotId: ResourceIdTextSchema,
  grade: z.string(), updatePolicy: DataProductUpdatePolicySchema, status: z.string(), publishedAt: DateTimeWireSchema,
  Problem: z.object({ id: ResourceIdTextSchema.optional(), problemId: z.string(), title: z.string() }).passthrough(),
  QualitySnapshot: QualityCertificateSchema,
  Prices: z.array(z.object({ id: ResourceIdTextSchema, licenseType: DataLicenseSchema, amountCarits: z.string(), pricingVersion: z.number().int().optional(), difficultyLevel: z.string().nullable().optional(), difficultyRevision: z.number().int().nullable().optional() }).passthrough()),
}).passthrough()
export type DataProduct = z.infer<typeof DataProductSchema>

export const DataEntitlementSchema = z.object({
  id: z.string(), problemId: ResourceIdTextSchema, slot: SlotSchema, licenseType: DataLicenseSchema, downloadAllowed: z.boolean(), importAllowed: z.boolean(),
  Purchase: z.object({ Product: DataProductSchema.pick({ id: true, updatePolicy: true, Problem: true, slot: true, graphHash: true }) }).passthrough(),
}).passthrough()
export type DataEntitlement = z.infer<typeof DataEntitlementSchema>

export const DataPurchaseSchema = z.object({
  id: ResourceIdTextSchema,
  dataProductId: ResourceIdTextSchema,
  priceId: ResourceIdTextSchema,
  qualitySnapshotId: ResourceIdTextSchema,
  caritsTransactionId: ResourceIdTextSchema,
  licenseType: DataLicenseSchema,
  amountCarits: z.string().regex(/^\d+$/),
  purchasedGraphHash: z.string(),
  status: z.enum(['POSTED', 'REFUNDED']),
  createdAt: DateTimeWireSchema,
  Entitlement: DataEntitlementSchema.omit({ Purchase: true }).optional(),
}).passthrough()
export type DataPurchase = z.infer<typeof DataPurchaseSchema>

export const TestSetQualityIncidentSchema = z.object({
  id: z.string(), problemId: z.string(), slot: SlotSchema, affectedGraphHash: z.string(), severity: z.string(),
  type: z.string(), description: z.string(), status: z.string(),
}).passthrough()
export type TestSetQualityIncident = z.infer<typeof TestSetQualityIncidentSchema>

const DeliveryObjectSchema = z.object({
  id: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/), size: z.number().int().nonnegative().max(64 * 1024 * 1024), downloadHref: z.string(),
})
export const DataDeliveryManifestSchema = z.object({
  manifestVersion: z.literal(3), deliveryId: z.uuid(), expiresAt: DateTimeWireSchema, entitlementId: z.string(), licenseType: DataLicenseSchema,
  problem: z.object({ id: z.number().int().positive(), problemId: z.string(), title: z.string() }),
  testSet: z.object({ slot: SlotSchema, graphHash: z.string(), mode: z.string(), judgeConfigHash: z.string(), fencingToken: z.number().int() }),
  qualityCertificate: QualityCertificateSchema.optional(),
  includes: z.object({ testdata: z.boolean(), checker: z.boolean() }),
  judgeConfig: z.string().optional(),
  cases: z.array(z.object({
    orderIndex: z.number().int(), inputName: z.string(), outputName: z.string(),
    subtaskId: z.number().int().optional(), groupKey: z.string().optional(),
    input: DeliveryObjectSchema, output: DeliveryObjectSchema,
  })).max(10_000),
})

const EmptyBody = z.object({}).default({})
const IncidentBody = z.object({
  problemId: z.string().min(1), slot: SlotSchema.default('STABLE'), severity: z.enum(['INFO', 'MINOR', 'MAJOR', 'CRITICAL']),
  type: z.string().trim().min(1).max(100), description: z.string().trim().min(10).max(10_000),
  evidence: z.record(z.string(), z.unknown()).optional(),
})

export const DataMarketContracts = {
  products: defineApiEndpoint({ key: 'data-market.products', method: 'GET', scope: 'context', query: PaginationQuerySchema.extend({ problemId: ResourceIdTextSchema.optional() }), data: paginatedDataSchema(DataProductSchema) }),
  createProduct: defineApiEndpoint({ key: 'data-market.product.create', method: 'POST', scope: 'context', data: DataProductSchema, body: z.object({
    slot: SlotSchema.default('STABLE'), qualitySnapshotId: z.string().min(1),
    updatePolicy: z.literal('CURRENT_SLOT'),
    allowedLicenses: z.array(DataLicenseSchema).min(1),
    includes: z.object({ testdata: z.boolean().optional(), checker: z.boolean().optional() }).passthrough(),
  }).passthrough() }),
  purchase: defineApiEndpoint({ key: 'data-market.purchase', method: 'POST', scope: 'context', data: DataPurchaseSchema, body: z.object({
    license: DataLicenseSchema, organizationId: z.string().optional(), contestId: z.number().int().positive().optional(),
  }).passthrough() }),
  purchases: defineApiEndpoint({ key: 'data-market.purchases', method: 'GET', scope: 'context', query: PaginationQuerySchema, data: paginatedDataSchema(DataPurchaseSchema) }),
  entitlements: defineApiEndpoint({ key: 'data-market.entitlements', method: 'GET', scope: 'context', query: PaginationQuerySchema, data: paginatedDataSchema(DataEntitlementSchema) }),
  manifest: defineApiEndpoint({ key: 'data-market.manifest', method: 'GET', scope: 'context', data: DataDeliveryManifestSchema }),
  objectDownload: defineApiEndpoint({ key: 'data-market.object-download', method: 'GET', scope: 'context', query: z.object({ deliveryId: z.uuid() }), data: z.unknown() }),
  incidents: defineApiEndpoint({ key: 'data-market.incidents', method: 'GET', scope: 'context', data: z.array(TestSetQualityIncidentSchema) }),
  createIncident: defineApiEndpoint({ key: 'data-market.incident.create', method: 'POST', scope: 'context', data: TestSetQualityIncidentSchema, body: IncidentBody }),
  confirmIncident: defineApiEndpoint({ key: 'data-market.incident.confirm', method: 'POST', scope: 'context', data: TestSetQualityIncidentSchema, body: EmptyBody }),
  resolveIncident: defineApiEndpoint({ key: 'data-market.incident.resolve', method: 'POST', scope: 'context', data: TestSetQualityIncidentSchema, body: z.object({ fixedByGraphHash: z.string().min(1).optional() }) }),
} as const
