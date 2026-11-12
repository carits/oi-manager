import { z } from 'zod'
import { DateTimeWireSchema, PaginationQuerySchema, defineApiEndpoint, paginatedDataSchema } from './http'

const NullableDateSchema = DateTimeWireSchema.nullable()

export const ContributionRewardDeliverySchema = z.object({
  status: z.string(),
  userCarits: z.string().regex(/^\d+$/),
  organizationCarits: z.string().regex(/^\d+$/).optional(),
  attemptCount: z.number().int().nonnegative().optional(),
  errorMessage: z.string().nullable().optional(),
  updatedAt: DateTimeWireSchema.optional(),
}).passthrough()

export const ContributionEventSchema = z.object({
  id: z.number().int().positive(), type: z.string(), sourceType: z.string(), sourceId: z.string().optional(),
  score: z.number().int().nonnegative(), status: z.string(),
  occurredAt: DateTimeWireSchema.optional(), createdAt: DateTimeWireSchema.optional(),
  displayAt: DateTimeWireSchema.optional(), acceptedAt: NullableDateSchema.optional(),
  revokedAt: NullableDateSchema.optional(), revokeReason: z.string().nullable().optional(),
  ruleCode: z.string().optional(), ruleVersion: z.number().int().optional(),
  evidence: z.object({
    problemId: z.number().int().positive().max(2_147_483_647).optional(),
    candidateId: z.string().optional(),
    promotedGraphHash: z.string().optional(),
    candidateSource: z.string().optional(),
    selectionMode: z.string().optional(),
    rewardCarits: z.string().optional(),
    organizationRewardCarits: z.string().optional(),
  }).passthrough().nullable().optional(),
  Actor: z.object({ username: z.string() }).optional(),
  Attribution: z.object({
    organizationId: z.number().int().positive(), Organization: z.object({ name: z.string() }).nullable().optional(),
  }).nullable().optional(),
  RewardDelivery: ContributionRewardDeliverySchema.nullable().optional(),
}).passthrough()
export type ContributionEvent = z.infer<typeof ContributionEventSchema>

export const ContributionSummarySchema = z.object({
  eventCount: z.number().int().nonnegative(), contributionScore: z.number().int().nonnegative(), level: z.string(),
})
export type ContributionSummary = z.infer<typeof ContributionSummarySchema>

export const ContributionRankingRowSchema = z.object({
  id: z.number().int().positive(), userId: z.number().int().positive(), username: z.string(), avatar: z.string().nullable(), contributionScore: z.number().int().nonnegative(),
})

const EventPageSchema = paginatedDataSchema(ContributionEventSchema)
const RankingQuerySchema = PaginationQuerySchema.extend({ q: z.string().trim().max(100).optional() })
const RankingSchema = paginatedDataSchema(ContributionRankingRowSchema)
const OrganizationEventsSchema = z.object({ items: z.array(ContributionEventSchema) })
export const AuditContributionEventSchema = ContributionEventSchema.extend({
  problem: z.object({ id: z.number().int().positive(), title: z.string(), platform: z.string(), problemId: z.string() }).nullable().optional(),
  reviewReason: z.enum(['manual_promotion', 'reward_failed', 'reward_deferred', 'reward_missing', 'none']).optional(),
  createdAt: DateTimeWireSchema,
  Actor: z.object({ username: z.string() }),
})
export type AuditContributionEvent = z.infer<typeof AuditContributionEventSchema>
const AuditPageSchema = paginatedDataSchema(AuditContributionEventSchema).extend({ pending: z.number().int().nonnegative() })
export type ContributionAuditPage = z.infer<typeof AuditPageSchema>
const EmptyBodySchema = z.object({}).default({})
const ReasonBodySchema = z.object({ reason: z.string().trim().min(10).max(2000) })
const AuditQuerySchema = PaginationQuerySchema.extend({ status: z.enum(['attention', 'reward_attention', 'pending', 'accepted', 'rejected', 'revoked']).optional() })
const EvidenceQuerySchema = z.object({ kind: z.enum(['candidate', 'evolving']) })
const EvidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('candidate'), problemId: z.number().int().positive().max(2_147_483_647), candidate: z.object({ id: z.string() }).passthrough() }),
  z.object({ kind: z.literal('evolving'), problemId: z.number().int().positive().max(2_147_483_647), graphHash: z.string(), isCurrent: z.boolean(), current: z.object({ graphHash: z.string(), fencingToken: z.number().int(), updatedAt: DateTimeWireSchema }).nullable() }),
])
export type ContributionEvidence = z.infer<typeof EvidenceSchema>

export const ContributionTaskSchema = z.object({
  id: z.string(), kind: z.enum(['generation', 'hack', 'program']), createdAt: DateTimeWireSchema, finishedAt: NullableDateSchema,
  technicalStatus: z.string(), organizationName: z.string().nullable(),
  problem: z.object({ id: z.string(), title: z.string(), platform: z.string(), problemId: z.string() }).nullable(),
  program: z.object({
    name: z.string(), kind: z.string(), compileStatus: z.string(), validationStatus: z.string(),
    reviewStatus: z.enum(['not_submitted', 'pending', 'approved', 'rejected', 'withdrawn']),
    currentlyActive: z.boolean(), everActivated: z.boolean(),
  }).optional(),
  checks: z.array(z.object({ name: z.string(), status: z.string(), failureStage: z.string().nullable() })),
  data: z.array(z.object({ status: z.string(), adoptedAt: NullableDateSchema, usage: z.enum(['formal', 'evolving', 'retired', 'not_adopted', 'unknown']).optional() })),
  recognition: z.array(z.object({ status: z.string(), score: z.number().nullable() })),
  rewards: z.array(z.object({ status: z.string(), amount: z.string().nullable(), postedAt: NullableDateSchema })),
})
export type ContributionTask = z.infer<typeof ContributionTaskSchema>
export const ContributionTaskDetailSchema = z.object({
  task: ContributionTaskSchema, inputData: z.string().nullable(), generatorSource: z.string().nullable(), generatorLanguage: z.string().nullable(),
  hackSource: z.string().nullable(), hackLanguage: z.string().nullable(),
  programSource: z.string().nullable().optional(), programLanguage: z.string().nullable().optional(),
  cases: z.array(z.object({ name: z.string(), input: z.string().nullable(), output: z.string().nullable(), status: z.string() })),
})
export type ContributionTaskDetail = z.infer<typeof ContributionTaskDetailSchema>

const DataContributionSourceSchema = z.enum(['UPLOAD', 'GENERATOR', 'CANDIDATE', 'HACK', 'ADMIN_IMPORT'])
const DataContributionValueSchema = z.enum(['BASE', 'ENHANCED', 'HACK'])
const DataUploadSourceSchema = z.enum(['OWN', 'LICENSED', 'EXTERNAL_IMPORT', 'UNKNOWN'])
const DataUploadBatchSchema = z.object({
  id: z.string().min(1), problemId: z.number().int().positive(), uploaderUserId: z.number().int().positive(),
  organizationSnapshotId: z.number().int().positive().nullable().optional(), sourceDeclaration: DataUploadSourceSchema,
  resaleRightsVerified: z.boolean(), status: z.string(), manifestHash: z.string().regex(/^[a-f0-9]{64}$/i),
  inputOutputPairs: z.array(z.unknown()), appliedWriterId: z.string().nullable().optional(),
  createdAt: DateTimeWireSchema, appliedAt: NullableDateSchema,
}).passthrough()
const DataContributionWorkSchema = z.object({
  id: z.string().min(1), problemId: z.number().int().positive(), inputSha256: z.string().regex(/^[a-f0-9]{64}$/i), outputSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  sourceKind: DataContributionSourceSchema, sourceRef: z.string().min(1), status: z.string(), valueClass: DataContributionValueSchema.nullable().optional(),
  contributorUserId: z.number().int().positive().nullable().optional(), acceptedAt: NullableDateSchema.optional(), creditedContributionId: z.number().int().positive().nullable().optional(),
}).passthrough()
export const DataContributionWorkCreateBodySchema = z.object({
  problemId: z.number().int().positive(), inputSha256: z.string().regex(/^[a-f0-9]{64}$/i), outputSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  sourceKind: DataContributionSourceSchema, sourceRef: z.string().trim().min(1).max(500), submissionIntentId: z.string().trim().max(200).nullable().optional(),
  attributionOrganizationId: z.number().int().positive().nullable().optional(), baseScopeKey: z.string().trim().max(100).optional(),
})
export const DataContributionWorkAcceptBodySchema = z.object({
  graphHash: z.string().regex(/^[a-f0-9]{64}$/i), fencingToken: z.number().int().nonnegative(), writerId: z.string().trim().max(200).nullable().optional(),
  valueClass: DataContributionValueSchema.nullable().optional(), valueEvidence: z.unknown().optional(), judgeReady: z.boolean().optional(),
})
const DataContributionEvaluationBodySchema = z.object({
  beforeStableGraphHash: z.string().regex(/^[a-f0-9]{64}$/i), newStableGraphHash: z.string().regex(/^[a-f0-9]{64}$/i),
  valueType: z.enum(['NONE', 'ENHANCED', 'HACK']), reasonCode: z.string().trim().min(1).max(100),
  verificationVerdict: z.enum(['PASSED', 'FAILED', 'INCOMPLETE']), ruleVersion: z.string().trim().max(100).optional(),
  corpusRevisionId: z.string().trim().max(200).optional(), featureDefinitionHash: z.string().trim().max(200).optional(),
  oldRunEvidenceHash: z.string().trim().max(200).optional(), newCaseRunEvidenceHash: z.string().trim().max(200).optional(),
})
const DataContributionEvaluationSchema = z.object({
  id: z.string().min(1), workId: z.string().min(1), problemId: z.number().int().positive(), beforeStableGraphHash: z.string(),
  newStableGraphHash: z.string(), valueType: z.string(), reasonCode: z.string(), verificationVerdict: z.string(),
  ruleVersion: z.string(), createdAt: DateTimeWireSchema, completedAt: NullableDateSchema,
}).passthrough()
const DataContributionSummarySchema = z.object({ works: z.array(DataContributionWorkSchema), states: z.array(z.object({ problemId: z.number(), scopeKey: z.string(), fullCapacity: z.number(), firstJudgeReadyAt: NullableDateSchema, firstFullAt: NullableDateSchema }).passthrough()) })

export const ContributionContracts = {
  taskDetail: defineApiEndpoint({ key: 'contribution.task-detail', method: 'GET', scope: 'account', data: ContributionTaskDetailSchema }),
  tasks: defineApiEndpoint({ key: 'contribution.tasks', method: 'GET', scope: 'account', query: PaginationQuerySchema.extend({ problemId: z.string().trim().min(1).max(200).optional() }), data: paginatedDataSchema(ContributionTaskSchema) }),
  summary: defineApiEndpoint({ key: 'contribution.summary', method: 'GET', scope: 'account', data: ContributionSummarySchema }),
  mine: defineApiEndpoint({ key: 'contribution.mine', method: 'GET', scope: 'account', query: PaginationQuerySchema, data: EventPageSchema }),
  userRanking: defineApiEndpoint({ key: 'contribution.user-ranking', method: 'GET', scope: 'account', query: RankingQuerySchema, data: RankingSchema }),
  organizationRanking: defineApiEndpoint({ key: 'contribution.organization-ranking', method: 'GET', scope: 'organization', query: RankingQuerySchema, data: RankingSchema }),
  organizationEvents: defineApiEndpoint({ key: 'contribution.organization-events', method: 'GET', scope: 'organization', data: OrganizationEventsSchema }),
  audit: defineApiEndpoint({ key: 'contribution.audit', method: 'GET', scope: 'platform', query: AuditQuerySchema, data: AuditPageSchema }),
  auditDetail: defineApiEndpoint({ key: 'contribution.audit-detail', method: 'GET', scope: 'platform', data: AuditContributionEventSchema }),
  evidence: defineApiEndpoint({ key: 'contribution.evidence', method: 'GET', scope: 'platform', query: EvidenceQuerySchema, data: EvidenceSchema }),
  accept: defineApiEndpoint({ key: 'contribution.accept', method: 'POST', scope: 'platform', body: EmptyBodySchema, data: z.object({ accepted: z.literal(true) }) }),
  reject: defineApiEndpoint({ key: 'contribution.reject', method: 'POST', scope: 'platform', body: ReasonBodySchema, data: z.object({ rejected: z.literal(true) }) }),
  revoke: defineApiEndpoint({ key: 'contribution.revoke', method: 'POST', scope: 'platform', body: ReasonBodySchema, data: z.object({ revoked: z.literal(true), reversalTransactionId: z.string().nullable() }) }),
  retryReward: defineApiEndpoint({ key: 'contribution.retry-reward', method: 'POST', scope: 'platform', body: EmptyBodySchema, data: z.object({ retried: z.literal(true) }) }),
  dataWorkCreate: defineApiEndpoint({ key: 'contribution.data-work.create', method: 'POST', scope: 'account', body: DataContributionWorkCreateBodySchema, data: DataContributionWorkSchema }),
  dataUploadBatchCreate: defineApiEndpoint({ key: 'contribution.data-upload-batch.create', method: 'POST', scope: 'account', body: z.object({
    problemId: z.number().int().positive(), organizationSnapshotId: z.number().int().positive().nullable().optional(),
    sourceDeclaration: DataUploadSourceSchema, resaleRightsVerified: z.boolean(), manifestHash: z.string().regex(/^[a-f0-9]{64}$/i),
    inputOutputPairs: z.array(z.unknown()).min(1),
  }), data: DataUploadBatchSchema }),
  dataWorkAccept: defineApiEndpoint({ key: 'contribution.data-work.accept', method: 'POST', scope: 'account', body: DataContributionWorkAcceptBodySchema, data: DataContributionWorkSchema }),
  dataWorkEvaluation: defineApiEndpoint({ key: 'contribution.data-work.evaluation', method: 'POST', scope: 'account', body: DataContributionEvaluationBodySchema, data: DataContributionEvaluationSchema }),
  dataWorkSummary: defineApiEndpoint({ key: 'contribution.data-work.summary', method: 'GET', scope: 'account', data: DataContributionSummarySchema }),
} as const
