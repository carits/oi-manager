import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint, FieldIssueSchema, PaginationMetaSchema, PaginationQuerySchema } from './http'

/** 免做满足完成条件，但不计入实际完成题数。 */
export function isAssignmentRequirementSatisfied(status: string | null | undefined) {
  return status === 'COMPLETED' || status === 'EXEMPT'
}

export const AssignmentProblemContractSchema = z.looseObject({
  id: z.coerce.number().int().positive(),
  orderIndex: z.number(),
  alias: z.string().nullable().optional(),
  category: z.string(),
  maxScore: z.number(),
  targetScore: z.number(),
  weight: z.number(),
  completionPolicy: z.string(),
  problem: z.looseObject({
    id: z.coerce.number().int().positive(),
    platform: z.string(),
    problemId: z.string(),
    title: z.string(),
  }),
})

export const AssignmentProgressCellSchema = z.looseObject({
  id: z.string().nullable().optional(),
  assignmentProblemId: z.coerce.number().int().positive(),
  learningStatus: z.string(),
  timelinessStatus: z.string(),
  correctionStatus: z.string(),
  attemptCount: z.number().optional(),
  bestScore: z.number().nullable().optional(),
  bestVerdict: z.string().nullable().optional(),
  finalScore: z.number().nullable().optional(),
  firstSubmissionId: z.number().nullable().optional(),
  bestSubmissionId: z.number().nullable().optional(),
  latestSubmissionId: z.number().nullable().optional(),
  firstSubmittedAt: DateTimeWireSchema.nullable().optional(),
  lastSubmittedAt: DateTimeWireSchema.nullable().optional(),
  hasSubmitted: z.boolean().optional(),
  submissionStatus: z.enum(['submitted', 'judging', 'syncing']).nullable().optional(),
  manualCompletionVersion: z.number().int().min(0).default(0),
  manualCompletedAt: DateTimeWireSchema.nullable().optional(),
  manualCompletionReason: z.string().nullable().optional(),
  manualCompletedBy: z.looseObject({ id: z.coerce.number().int().positive(), username: z.string() }).nullable().optional(),
  states: z.array(z.string()).optional(),
})

export const AssignmentProgressRecipientSchema = z.looseObject({
  id: z.coerce.number().int().positive(),
  user: z.looseObject({ id: z.coerce.number().int().positive(), username: z.string(), displayName: z.string(), avatar: z.string().nullable() }),
  score: z.number(),
  rawScore: z.number(),
  adjustment: z.number(),
  completedProblems: z.number(),
  lateProblems: z.number(),
  correctionProblems: z.number(),
  progress: z.array(AssignmentProgressCellSchema),
  cells: z.array(AssignmentProgressCellSchema).optional(),
})

export const AssignmentProgressDataSchema = z.object({
  recipients: z.array(AssignmentProgressRecipientSchema),
  problems: z.array(AssignmentProblemContractSchema),
  statusCounts: z.record(z.string(), z.number()).optional(),
  participationCounts: z.object({
    total: z.number().int().nonnegative(),
    submitted: z.number().int().nonnegative(),
    unsubmitted: z.number().int().nonnegative(),
  }),
  pagination: PaginationMetaSchema.optional(),
})

export const AssignmentProgressQuerySchema = PaginationQuerySchema.extend({
  participation: z.enum(['all', 'submitted', 'unsubmitted']).optional(),
  q: z.string().trim().max(100).optional(),
  problemId: z.string().optional(),
  state: z.string().max(300).optional(),
})

export const AssignmentEditorBodySchema = z.looseObject({
  expectedRevision: z.coerce.number().int().nonnegative(),
  basic: z.looseObject({}).optional(),
  schedule: z.looseObject({}).optional(),
  rules: z.looseObject({}).optional(),
  roster: z.looseObject({ userIds: z.array(z.coerce.number().int().positive()).max(5000) }).optional(),
  problems: z.array(z.looseObject({ problemId: z.coerce.number().int().positive() })).max(100).optional(),
})

export const ManualCompletionBodySchema = z.object({
  completed: z.boolean(),
  reason: z.string().trim().min(1).max(1000),
  expectedVersion: z.number().int().min(0),
})

export const AssignmentValidationDataSchema = z.object({
  valid: z.boolean(),
  issues: z.array(FieldIssueSchema.extend({ problemId: z.number().int().positive().optional(), problemIndex: z.number().int().nonnegative().optional() })),
})

export const AssignmentDateTimeInputSchema = z.iso.datetime({ offset: true })

export const CreateAssignmentBodySchema = z.object({
  organizationId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).optional().default(''),
  learningObjectives: z.string().max(10_000).optional(),
  rosterMode: z.enum(['SNAPSHOT', 'DYNAMIC']).optional(),
  gradingPolicy: z.enum(['BEST_BEFORE_DUE', 'BEST', 'LATEST', 'FIRST_TARGET_MET', 'MANUAL']).optional(),
  publishAt: AssignmentDateTimeInputSchema.nullable().optional(),
  openAt: AssignmentDateTimeInputSchema,
  dueAt: AssignmentDateTimeInputSchema,
  closeAt: AssignmentDateTimeInputSchema,
  correctionDueAt: AssignmentDateTimeInputSchema.nullable().optional(),
  latePolicy: z.enum(['DISALLOW', 'ALLOW_MARK_LATE', 'ALLOW_NO_PENALTY', 'ALLOW_WITH_PENALTY']).default('DISALLOW'),
  latePenaltyPercent: z.number().int().min(0).max(100).nullable().optional(),
  correctionPolicy: z.enum(['NONE', 'BELOW_TARGET', 'NON_AC', 'TEACHER_ASSIGNED', 'ALL_INCOMPLETE']).optional(),
  solutionReleasePolicy: z.enum(['NEVER', 'AFTER_DUE', 'AFTER_CLOSE', 'AFTER_RELEASE']).optional(),
  baseScoreMax: z.number().int().min(1).max(1000).optional(),
  optionalScoringPolicy: z.enum(['NONE', 'BONUS', 'BEST_N']).optional(),
  optionalBestCount: z.number().int().min(1).max(1000).nullable().optional(),
  optionalBonusMax: z.number().int().min(1).max(1000).optional(),
  challengeScoringPolicy: z.enum(['NONE', 'EXTRA_CREDIT']).optional(),
  challengeBonusMax: z.number().int().min(1).max(1000).optional(),
})
export type CreateAssignmentBody = z.infer<typeof CreateAssignmentBodySchema>

const AssignmentRemediationSelectionSchema = z.object({
  recipientIds: z.array(z.number().int().positive()).min(1).max(100).refine(ids => new Set(ids).size === ids.length, '不能重复选择学生'),
  expectedRevision: z.number().int().nonnegative(),
  requestKey: z.uuid(),
})
export const AssignmentBatchCorrectionBodySchema = AssignmentRemediationSelectionSchema.extend({
  assignmentProblemId: z.number().int().positive(),
  requiredScore: z.number().int().min(0).max(1000),
  reason: z.string().trim().min(1).max(2000),
  dueAt: z.iso.datetime().nullable().optional(),
}).strict()
export const AssignmentConsolidationBodySchema = AssignmentRemediationSelectionSchema.extend({
  title: z.string().trim().min(1).max(200),
  openAt: z.iso.datetime(),
  dueAt: z.iso.datetime(),
  closeAt: z.iso.datetime(),
}).strict()
export type AssignmentBatchCorrectionBody = z.infer<typeof AssignmentBatchCorrectionBodySchema>
export type AssignmentConsolidationBody = z.infer<typeof AssignmentConsolidationBodySchema>

export const AssignmentSubmissionActivitySchema = z.object({
  pending: z.number().int().nonnegative(),
  awaitingProjection: z.number().int().nonnegative(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
})
export type AssignmentSubmissionActivity = z.infer<typeof AssignmentSubmissionActivitySchema>

export const AssignmentSubmissionListItemSchema = z.object({
  id: z.number().int().positive(),
  assignmentProblemId: z.number().int().positive(),
  orderIndex: z.number().int().nonnegative(),
  problemTitle: z.string(),
  problemId: z.string(),
  user: z.object({
    id: z.number().int().positive(),
    displayName: z.string(),
    username: z.string(),
    avatar: z.string().nullable(),
  }).nullable(),
  result: z.string().nullable(),
  score: z.number().nullable(),
  timeUsed: z.number().nullable(),
  memoryUsed: z.number().nullable(),
  codeLength: z.number().int().nonnegative(),
  language: z.string(),
  createdAt: DateTimeWireSchema,
})

export const AssignmentSubmissionListQuerySchema = PaginationQuerySchema.extend({
  problemId: z.string().optional(),
  username: z.string().trim().max(100).optional(),
  result: z.string().trim().max(100).optional(),
  language: z.string().trim().max(100).optional(),
})

export const AssignmentSubmissionListSchema = z.object({
  submissions: z.array(AssignmentSubmissionListItemSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
})

export type AssignmentSubmissionListItem = z.infer<typeof AssignmentSubmissionListItemSchema>
export type AssignmentSubmissionList = z.infer<typeof AssignmentSubmissionListSchema>

export const AssignmentLanguagesSchema = z.object({
  languages: z.array(z.string().min(1).max(30)).max(100),
  defaultLanguage: z.string().nullable(),
  reason: z.enum(['configuration_invalid', 'no_common_language', 'judge_unavailable']).nullable(),
}).refine(value => value.defaultLanguage === null ? value.languages.length === 0 : value.languages.includes(value.defaultLanguage), '默认语言必须可用')

export const AssignmentContracts = {
  editor: defineApiEndpoint({
    key: 'assignment.editor', method: 'PATCH', scope: 'organization',
    body: AssignmentEditorBodySchema,
    data: z.looseObject({ id: z.coerce.number().int().positive() }),
  }),
  languages: defineApiEndpoint({
    key: 'assignment.languages', method: 'GET', scope: 'organization', data: AssignmentLanguagesSchema,
  }),
  submissionActivity: defineApiEndpoint({
    key: 'assignment.submission-activity', method: 'GET', scope: 'organization',
    data: AssignmentSubmissionActivitySchema,
  }),
  submissions: defineApiEndpoint({
    key: 'assignment.submissions', method: 'GET', scope: 'organization',
    query: AssignmentSubmissionListQuerySchema, data: AssignmentSubmissionListSchema,
  }),
  batchCorrection: defineApiEndpoint({
    key: 'assignment.batch-correction', method: 'POST', scope: 'organization',
    body: AssignmentBatchCorrectionBodySchema,
    data: z.object({ items: z.array(z.object({ recipientId: z.number().int().positive(), status: z.enum(['created', 'already_exists']) })) }),
  }),
  consolidation: defineApiEndpoint({
    key: 'assignment.consolidation', method: 'POST', scope: 'organization',
    body: AssignmentConsolidationBodySchema,
    data: z.object({ assignmentId: z.number().int().positive(), status: z.literal('DRAFT'), recipientCount: z.number().int().positive() }),
  }),
  create: defineApiEndpoint({
    key: 'assignment.create',
    method: 'POST',
    scope: 'organization',
    body: CreateAssignmentBodySchema,
    data: z.looseObject({ id: z.number().int().positive() }),
  }),
  progress: defineApiEndpoint({
    key: 'assignment.progress',
    method: 'GET',
    scope: 'organization',
    query: AssignmentProgressQuerySchema,
    data: AssignmentProgressDataSchema,
  }),
  manualCompletion: defineApiEndpoint({
    key: 'assignment.manual-completion',
    method: 'POST',
    scope: 'organization',
    body: ManualCompletionBodySchema,
    data: AssignmentProgressCellSchema,
  }),
  validate: defineApiEndpoint({
    key: 'assignment.validate',
    method: 'POST',
    scope: 'organization',
    data: AssignmentValidationDataSchema,
  }),
} as const

export type AssignmentProgressData = z.infer<typeof AssignmentProgressDataSchema>
export type AssignmentProgressCell = z.infer<typeof AssignmentProgressCellSchema>
export type AssignmentProgressRecipient = z.infer<typeof AssignmentProgressRecipientSchema>
export type ManualCompletionBody = z.infer<typeof ManualCompletionBodySchema>
