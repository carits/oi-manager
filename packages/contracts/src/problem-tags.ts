import { z } from 'zod'
export const AutomaticTagRepairPreviewSchema = z.object({
  problemId: z.number().int().positive(), ruleVersion: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/),
  changes: z.array(z.object({ code: z.string(), action: z.enum(['keep', 'withdraw', 'add', 'skip']), reason: z.string() })),
}).strict()
export const AutomaticTagRepairReceiptSchema = z.object({
  problemId: z.number().int().positive(), digest: z.string().regex(/^[a-f0-9]{64}$/),
  changes: AutomaticTagRepairPreviewSchema.shape.changes, appliedAt: z.string().datetime(),
}).strict()
import { DateTimeWireSchema, PaginationQuerySchema, defineApiEndpoint } from './http'

export const ProblemTagDimensionSchema = z.enum(['K', 'S', 'T', 'P', 'Q', 'L'])
export const ProblemTagTaxonomyStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED'])
export const ProblemTagStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'DEPRECATED', 'MERGED'])
export const ProblemTagAssignmentStatusSchema = z.enum(['PROPOSED', 'APPROVED', 'REJECTED'])
export const ProblemTagAssignmentSourceSchema = z.enum(['MANUAL', 'IMPORTED', 'AI_SUGGESTED', 'REVIEWED', 'TEACHER_SET'])
export const ProblemTagAssignmentRoleSchema = z.enum(['PRIMARY', 'SECONDARY', 'REQUIRED', 'ALTERNATIVE', 'OPTIONAL'])
export const ProblemTagEvaluationDecisionSchema = z.enum(['APPROVED', 'REQUEST_CHANGES', 'REJECTED', 'MERGED', 'DEPRECATED', 'RESUBMITTED', 'SET', 'REMOVED'])

const JsonObjectSchema = z.record(z.string(), z.unknown())

export const ProblemTagSchema = z.object({
  id: z.number().int().positive(), code: z.string(), dimension: ProblemTagDimensionSchema,
  parentId: z.number().int().positive().nullable(), name: z.string(), nameEn: z.string().nullable(),
  definition: z.string(), inclusionCriteria: z.string(), exclusionCriteria: z.string(),
  confusableWith: z.unknown().nullable(), examples: z.unknown().nullable(), status: ProblemTagStatusSchema,
  mergedIntoId: z.number().int().positive().nullable(), taxonomyId: z.number().int().positive(),
  createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
})
export const ProblemTagTaxonomySchema = z.object({
  id: z.number().int().positive(), version: z.string(), status: ProblemTagTaxonomyStatusSchema,
  definitionSnapshot: z.unknown(), publishedAt: DateTimeWireSchema.nullable(),
  createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
})
export const ProblemTagAssignmentSchema = z.object({
  id: z.number().int().positive(), problemId: z.number().int().positive(), tagId: z.number().int().positive(),
  solutionVersionId: z.number().int().positive().nullable(), problemListEntryId: z.string().nullable(),
  trainingRoundId: z.number().int().positive().nullable(), scopeKey: z.string(), role: ProblemTagAssignmentRoleSchema,
  source: ProblemTagAssignmentSourceSchema, confidence: z.number().min(0).max(1).nullable(), evidence: JsonObjectSchema,
  status: ProblemTagAssignmentStatusSchema, taxonomyId: z.number().int().positive(),
  proposedBy: z.number().int().positive(), reviewedBy: z.number().int().positive().nullable(),
  reviewedAt: DateTimeWireSchema.nullable(), createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
  Tag: ProblemTagSchema.optional(),
})
export const ProblemTagEvaluationRecordSchema = z.object({
  id: z.number().int().positive(), assignmentId: z.number().int().positive().nullable(), problemId: z.number().int().positive().nullable(),
  tagId: z.number().int().positive(), taxonomyId: z.number().int().positive(),
  evaluatorUserId: z.number().int().positive(), evaluatorRole: z.string(),
  decision: ProblemTagEvaluationDecisionSchema, checklist: JsonObjectSchema, evidenceSnapshot: JsonObjectSchema,
  beforeSnapshot: z.unknown().nullable(), afterSnapshot: z.unknown().nullable(),
  comment: z.string().nullable(), reason: z.string().nullable(), idempotencyKey: z.string(), createdAt: DateTimeWireSchema,
  evaluator: z.object({ username: z.string() }).optional(),
  tag: z.object({ name: z.string(), dimension: ProblemTagDimensionSchema }).optional(),
  taxonomyVersion: z.string().optional(),
})
export const ProblemTagSourceSchema = z.object({
  id: z.number().int().positive(), problemId: z.number().int().positive(), sourcePlatform: z.string(),
  sourceTagName: z.string(), sourceTagId: z.string().nullable(), importedAt: DateTimeWireSchema,
  mappedTagId: z.number().int().positive().nullable(), mappingStatus: z.string(), mappingRuleVersion: z.string().nullable(),
})
export const ProblemTagProposalInputSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  tagId: z.number().int().positive(), solutionVersionId: z.number().int().positive().nullable().optional(),
  problemListEntryId: z.string().min(1).nullable().optional(), trainingRoundId: z.number().int().positive().nullable().optional(),
  role: ProblemTagAssignmentRoleSchema, source: z.enum(['MANUAL', 'IMPORTED', 'AI_SUGGESTED']).default('MANUAL'),
  confidence: z.number().min(0).max(1).nullable().optional(), evidence: JsonObjectSchema, idempotencyKey: z.string().trim().min(8).max(160).optional(),
})
export const ProblemTagEvaluationInputSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
  decision: z.enum(['APPROVED', 'REQUEST_CHANGES', 'REJECTED']), checklist: JsonObjectSchema,
  comment: z.string().trim().max(4000).nullable().optional(), reason: z.string().trim().max(4000).nullable().optional(),
  idempotencyKey: z.string().trim().min(8).max(160),
})
const ProblemTagReviewQueueItemSchema = z.object({
  id: z.number().int().positive(), problemId: z.number().int().positive(), tagId: z.number().int().positive(),
  status: ProblemTagAssignmentStatusSchema, role: ProblemTagAssignmentRoleSchema, source: ProblemTagAssignmentSourceSchema,
  evidence: JsonObjectSchema, createdAt: DateTimeWireSchema, Tag: ProblemTagSchema.optional(),
  Problem: z.object({ id: z.number().int().positive(), title: z.string(), platform: z.string(), problemId: z.string() }).optional(),
})

export const ProblemTagContracts = {
  listTaxonomies: defineApiEndpoint({ key: 'problem-tags.taxonomies.list', method: 'GET', scope: 'context', data: z.array(ProblemTagTaxonomySchema) }),
  reviewQueue: defineApiEndpoint({
    key: 'problem-tags.review-queue.list', method: 'GET', scope: 'context',
    query: PaginationQuerySchema, data: z.object({ items: z.array(ProblemTagReviewQueueItemSchema), page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative() }),
  }),
  listTags: defineApiEndpoint({
    key: 'problem-tags.list', method: 'GET', scope: 'context',
    query: PaginationQuerySchema.extend({ dimension: ProblemTagDimensionSchema.optional(), status: ProblemTagStatusSchema.optional(), q: z.string().trim().max(100).default('') }),
    data: z.object({ items: z.array(ProblemTagSchema), page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative() }),
  }),
  createTag: defineApiEndpoint({
    key: 'problem-tags.create', method: 'POST', scope: 'context',
    body: z.object({
      taxonomyId: z.number().int().positive(), code: z.string().trim().regex(/^[A-Z][A-Z0-9_.-]{1,80}$/), dimension: ProblemTagDimensionSchema,
      parentId: z.number().int().positive().nullable().optional(), name: z.string().trim().min(1).max(120),
      nameEn: z.string().trim().max(120).nullable().optional(), definition: z.string().trim().min(10).max(4000),
      inclusionCriteria: z.string().trim().min(10).max(4000), exclusionCriteria: z.string().trim().min(10).max(4000),
      confusableWith: z.array(z.string()).max(30).optional(), examples: z.array(z.string()).max(30).optional(),
    }),
    data: ProblemTagSchema,
  }),
  deprecateTag: defineApiEndpoint({
    key: 'problem-tags.deprecate', method: 'POST', scope: 'context',
    body: z.object({ reason: z.string().trim().min(1).max(4000), idempotencyKey: z.string().trim().min(8).max(160) }),
    data: ProblemTagSchema,
  }),
  mergeTag: defineApiEndpoint({
    key: 'problem-tags.merge', method: 'POST', scope: 'context',
    body: z.object({ targetTagId: z.number().int().positive(), reason: z.string().trim().min(1).max(4000), idempotencyKey: z.string().trim().min(8).max(160) }),
    data: ProblemTagSchema,
  }),
  updateTag: defineApiEndpoint({
    key: 'problem-tags.update', method: 'PATCH', scope: 'context',
    body: z.object({
      name: z.string().trim().min(1).max(120).optional(), nameEn: z.string().trim().max(120).nullable().optional(),
      definition: z.string().trim().min(10).max(4000).optional(), inclusionCriteria: z.string().trim().min(10).max(4000).optional(),
      exclusionCriteria: z.string().trim().min(10).max(4000).optional(), confusableWith: z.array(z.string()).max(30).optional(),
      examples: z.array(z.string()).max(30).optional(),
    }),
    data: ProblemTagSchema,
  }),
  listProblemTags: defineApiEndpoint({ key: 'problem-tags.problem.list', method: 'GET', scope: 'context', data: z.object({ assignments: z.array(ProblemTagAssignmentSchema), sources: z.array(ProblemTagSourceSchema), canPropose: z.boolean().optional(), canAutoGenerate: z.boolean().optional(), myProposals: z.array(ProblemTagAssignmentSchema).optional() }) }),
  autoGenerate: defineApiEndpoint({
    key: 'problem-tags.problem.auto-generate', method: 'POST', scope: 'context', body: z.object({}).strict(),
    data: z.object({ ruleVersion: z.string(), generated: z.array(z.string()), unchanged: z.array(z.string()), skipped: z.array(z.object({ code: z.string(), reason: z.string() })) }),
  }),
  propose: defineApiEndpoint({ key: 'problem-tags.problem.propose', method: 'POST', scope: 'context', body: ProblemTagProposalInputSchema, data: ProblemTagAssignmentSchema }),
  updateAssignment: defineApiEndpoint({ key: 'problem-tags.problem.assignment.update', method: 'PATCH', scope: 'context', body: ProblemTagProposalInputSchema.partial(), data: ProblemTagAssignmentSchema }),
  evaluate: defineApiEndpoint({ key: 'problem-tags.problem.assignment.evaluate', method: 'POST', scope: 'context', body: ProblemTagEvaluationInputSchema, data: ProblemTagAssignmentSchema }),
  listEvaluations: defineApiEndpoint({ key: 'problem-tags.problem.evaluations.list', method: 'GET', scope: 'context', data: z.array(ProblemTagEvaluationRecordSchema) }),
} as const
