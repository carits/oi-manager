import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

export const ProblemContributorPresetSchema = z.enum(['data_contributor', 'asset_contributor'])
export const ProblemContributorGrantSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  userId: z.number().int().positive(),
  preset: ProblemContributorPresetSchema,
  status: z.enum(['active', 'revoked', 'expired']),
  attributionOrganizationId: z.number().int().positive().nullable(),
  grantedBy: z.number().int().positive(),
  grantedAt: DateTimeWireSchema,
  expiresAt: DateTimeWireSchema.nullable(),
  revision: z.number().int().positive(),
  note: z.string().nullable().optional(),
})
export const ProblemContributorGrantInputSchema = z.object({
  targetUserId: z.number().int().positive(),
  preset: ProblemContributorPresetSchema,
  attributionOrganizationId: z.number().int().positive().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
})
export const ProblemContributorGrantUpdateSchema = z.object({
  revision: z.number().int().positive(),
  preset: ProblemContributorPresetSchema.optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
})
export const ProblemContributorGrantRevokeSchema = z.object({
  revision: z.number().int().positive(),
  reason: z.string().min(2).max(1000),
})
export const ProblemJudgeProgramCapabilitiesSchema = z.object({
  canReadPrograms: z.boolean(),
  canCreatePrograms: z.boolean(),
  canSubmitReview: z.boolean(),
  canManageReview: z.boolean(),
  canActivate: z.boolean(),
})

export const ProblemJudgeProgramReviewSchema = z.object({
  id: z.number().int().positive(),
  problemId: z.number().int().positive(),
  programId: z.number().int().positive(),
  versionId: z.number().int().positive(),
  requestedBy: z.number().int().positive(),
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
  reviewerId: z.number().int().positive().nullable(),
  reviewNote: z.string().nullable(),
  createdAt: DateTimeWireSchema,
  reviewedAt: DateTimeWireSchema.nullable(),
})

export type ProblemJudgeProgramReview = z.infer<typeof ProblemJudgeProgramReviewSchema>

export const ProblemContributorContracts = {
  listMine: defineApiEndpoint({ key: 'problem.contributor-grants.mine', method: 'GET', scope: 'context', data: z.array(ProblemContributorGrantSchema.extend({
    problem: z.object({ id: z.number().int().positive(), platform: z.string(), problemId: z.string(), title: z.string(), status: z.enum(['draft', 'published']) }),
    attributionOrganization: z.object({ id: z.number().int().positive(), name: z.string() }).nullable(),
  })) }),
  target: defineApiEndpoint({ key: 'problem.contributor-grants.target', method: 'GET', scope: 'context',
    query: z.object({ username: z.string().trim().min(1).max(100) }).strict(),
    data: z.object({ id: z.number().int().positive(), username: z.string(), avatar: z.string().nullable() }).nullable() }),
  list: defineApiEndpoint({ key: 'problem.contributor-grants.list', method: 'GET', scope: 'context', data: z.array(ProblemContributorGrantSchema.extend({ User: z.object({ id: z.number().int().positive(), username: z.string(), avatar: z.string().nullable(), status: z.string() }) })) }),
  create: defineApiEndpoint({ key: 'problem.contributor-grants.create', method: 'POST', scope: 'context', body: ProblemContributorGrantInputSchema, data: ProblemContributorGrantSchema }),
  update: defineApiEndpoint({ key: 'problem.contributor-grants.update', method: 'PATCH', scope: 'context', body: ProblemContributorGrantUpdateSchema, data: ProblemContributorGrantSchema }),
  revoke: defineApiEndpoint({ key: 'problem.contributor-grants.revoke', method: 'POST', scope: 'context', body: ProblemContributorGrantRevokeSchema, data: ProblemContributorGrantSchema }),
  capabilities: defineApiEndpoint({ key: 'problem.judge-program.capabilities', method: 'GET', scope: 'context', data: ProblemJudgeProgramCapabilitiesSchema }),
  listReviews: defineApiEndpoint({ key: 'problem.judge-program-reviews.list', method: 'GET', scope: 'context', data: z.array(ProblemJudgeProgramReviewSchema) }),
  submitReview: defineApiEndpoint({ key: 'problem.judge-program-reviews.submit', method: 'POST', scope: 'context', body: z.object({}), data: ProblemJudgeProgramReviewSchema }),
  decideReview: defineApiEndpoint({ key: 'problem.judge-program-reviews.decide', method: 'POST', scope: 'context', body: z.object({ note: z.string().min(2).max(4000) }), data: ProblemJudgeProgramReviewSchema }),
}
