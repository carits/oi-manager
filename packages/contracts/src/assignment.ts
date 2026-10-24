import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint, FieldIssueSchema, PaginationMetaSchema, PaginationQuerySchema } from './http'

export const AssignmentProblemContractSchema = z.looseObject({
  id: z.coerce.number().int().positive(),
  orderIndex: z.number(),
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
  manualCompletionVersion: z.number().int().min(0).default(0),
  manualCompletedAt: DateTimeWireSchema.nullable().optional(),
  manualCompletionReason: z.string().nullable().optional(),
  manualCompletedBy: z.looseObject({ id: z.coerce.number().int().positive(), username: z.string() }).nullable().optional(),
  states: z.array(z.string()).optional(),
})

export const AssignmentProgressRecipientSchema = z.looseObject({
  id: z.coerce.number().int().positive(),
  user: z.looseObject({ id: z.coerce.number().int().positive(), username: z.string() }),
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
  pagination: PaginationMetaSchema.optional(),
})

export const AssignmentProgressQuerySchema = PaginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  problemId: z.string().optional(),
  state: z.string().max(300).optional(),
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

export const CreateAssignmentBodySchema = z.object({
  organizationId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).optional().default(''),
  learningObjectives: z.string().max(10_000).optional(),
  rosterMode: z.enum(['SNAPSHOT', 'DYNAMIC']).optional(),
  gradingPolicy: z.enum(['BEST_BEFORE_DUE', 'BEST', 'LATEST', 'FIRST_TARGET_MET', 'MANUAL']).optional(),
  publishAt: z.string().trim().min(1).max(64).nullable().optional(),
  openAt: z.string().trim().min(1).max(64),
  dueAt: z.string().trim().min(1).max(64),
  closeAt: z.string().trim().min(1).max(64),
  correctionDueAt: z.string().trim().min(1).max(64).nullable().optional(),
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

export const AssignmentContracts = {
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
