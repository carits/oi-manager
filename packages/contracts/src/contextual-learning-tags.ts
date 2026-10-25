import { z } from 'zod'
import { defineApiEndpoint } from './http'
import { ProblemTagAssignmentRoleSchema, ProblemTagAssignmentSchema, ProblemTagEvaluationRecordSchema } from './problem-tags'

const id = z.number().int().positive().max(2147483647)
export const LearningTagFilterScopeSchema = z.object({
  problemListId: id.optional(), trainingRoundId: id.optional(),
}).strict().refine(value => Number(value.problemListId !== undefined) + Number(value.trainingRoundId !== undefined) === 1,
  '学习用途筛选必须指定唯一题单或训练阶段')
export type LearningTagFilterScope = z.infer<typeof LearningTagFilterScopeSchema>

export const ProblemTagScopeSchema = z.object({
  problemId: id, solutionVersionId: id.nullable().optional(),
  problemListEntryId: z.string().trim().min(1).max(200).nullable().optional(), trainingRoundId: id.nullable().optional(),
}).strict().refine(value => [value.solutionVersionId, value.problemListEntryId, value.trainingRoundId].filter(item => item !== undefined && item !== null).length === 1, '必须指定唯一教学上下文')
export const ContextTagEvidenceSchema = z.object({
  learningGoal: z.string().trim().min(1).max(4000).optional(),
  solution: z.string().trim().min(1).max(4000).optional(),
  triggerCondition: z.string().trim().min(1).max(4000).optional(),
  coreOperation: z.string().trim().min(1).max(4000).optional(),
  applicabilityBoundary: z.string().trim().min(1).max(4000).optional(),
  solutionEvidence: z.string().trim().min(1).max(4000).optional(),
  migrationExample: z.string().trim().min(1).max(4000).optional(),
}).strict()
export const ContextTagProposalSchema = z.object({
  scope: ProblemTagScopeSchema, tagId: id, role: ProblemTagAssignmentRoleSchema.default('PRIMARY'),
  evidence: ContextTagEvidenceSchema, idempotencyKey: z.string().trim().min(8).max(160),
  expectedUpdatedAt: z.string().datetime().optional(),
}).strict()
export const ContextTagReviewSchema = z.object({
  scope: ProblemTagScopeSchema, assignmentId: id, expectedUpdatedAt: z.string().datetime(), decision: z.enum(['APPROVED', 'REQUEST_CHANGES', 'REJECTED']),
  checklist: z.object({ dimensionCorrect: z.boolean(), definitionMatches: z.boolean(), evidenceSufficient: z.boolean(), noDuplicate: z.boolean(), noDifficultyLeak: z.boolean(), notAlternativeRequired: z.boolean(), patternComplete: z.boolean().optional(), learningGoalClear: z.boolean().optional() }).strict(),
  reason: z.string().trim().min(1).max(4000), idempotencyKey: z.string().trim().min(8).max(160),
}).strict()
export const TeachingTagSettingSchema = z.discriminatedUnion('action', [
  ContextTagProposalSchema.extend({ action: z.literal('set') }),
  z.object({ action: z.literal('remove'), scope: ProblemTagScopeSchema, assignmentId: id,
    expectedUpdatedAt: z.string().datetime(), idempotencyKey: z.string().trim().min(8).max(160) }).strict(),
])
export type TeachingTagSetting = z.infer<typeof TeachingTagSettingSchema>

const scopeBody = z.object({ scope: ProblemTagScopeSchema }).strict()
const publicTag = z.object({ id, tagId: id, name: z.string(), dimension: z.enum(['T', 'K', 'P', 'L']), learningGoal: z.string().optional(), teacherSet: z.boolean().optional() })
export const ContextualLearningTagContracts = {
  read: defineApiEndpoint({ key: 'contextual-learning-tags.read', method: 'POST', scope: 'context', body: scopeBody,
    data: z.object({ canManage: z.boolean(), canPropose: z.boolean(), tags: z.array(publicTag), candidates: z.array(ProblemTagAssignmentSchema) }) }),
  propose: defineApiEndpoint({ key: 'contextual-learning-tags.propose', method: 'POST', scope: 'context', body: ContextTagProposalSchema, data: ProblemTagAssignmentSchema }),
  review: defineApiEndpoint({ key: 'contextual-learning-tags.review', method: 'POST', scope: 'context', body: ContextTagReviewSchema, data: ProblemTagAssignmentSchema }),
  history: defineApiEndpoint({ key: 'contextual-learning-tags.history', method: 'POST', scope: 'context', body: scopeBody, data: z.array(ProblemTagEvaluationRecordSchema) }),
  teachingSetting: defineApiEndpoint({ key: 'contextual-learning-tags.teaching-setting', method: 'POST', scope: 'context',
    body: TeachingTagSettingSchema, data: ProblemTagAssignmentSchema }),
} as const
export type ContextTagScope = z.infer<typeof ProblemTagScopeSchema>
export type ContextTagProposal = z.infer<typeof ContextTagProposalSchema>
export type ContextTagReview = z.infer<typeof ContextTagReviewSchema>
