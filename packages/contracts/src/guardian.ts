import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

export const GuardianLinkStatusSchema = z.enum(['pending', 'active', 'revoked', 'expired'])
export type GuardianLinkStatus = z.infer<typeof GuardianLinkStatusSchema>

const Id = z.number().int().positive()
const GuardianLinkSchema = z.object({
  id: Id, organizationId: Id, organizationName: z.string().min(1),
  learner: z.object({ id: Id, username: z.string().min(1), displayName: z.string().min(1) }),
  status: GuardianLinkStatusSchema, verificationMethod: z.string().nullable(),
  verifiedAt: DateTimeWireSchema.nullable(), expiresAt: DateTimeWireSchema.nullable(),
  createdAt: DateTimeWireSchema, updatedAt: DateTimeWireSchema,
})
export type GuardianLink = z.infer<typeof GuardianLinkSchema>

const GuardianManagerLinkSchema = GuardianLinkSchema.extend({
  guardian: z.object({ id: Id, username: z.string().min(1) }),
})
export type GuardianManagerLink = z.infer<typeof GuardianManagerLinkSchema>

const ChildOverviewSchema = z.object({
  link: GuardianLinkSchema,
  assignments: z.array(z.object({
    id: Id, title: z.string().min(1), status: z.string().min(1),
    dueAt: DateTimeWireSchema, closeAt: DateTimeWireSchema,
    completedRequired: z.number().int().nonnegative(), requiredCount: z.number().int().nonnegative(),
    completionPercent: z.number().int().min(0).max(100), isComplete: z.boolean(),
  })),
  training: z.object({ activeSessions: z.number().int().nonnegative(), completedStages: z.number().int().nonnegative() }),
  recentFeedback: z.array(z.object({
    id: Id, assignmentId: Id, assignmentTitle: z.string().min(1),
    content: z.string().min(1), createdAt: DateTimeWireSchema,
  })),
  checkedAt: DateTimeWireSchema,
})
export type GuardianChildOverview = z.infer<typeof ChildOverviewSchema>

const GuardianRequestBodySchema = z.object({
  organizationId: Id, learnerUsername: z.string().trim().min(1).max(80),
  verificationMethod: z.enum(['organization_invite', 'teacher_verified', 'guardian_request']).default('guardian_request'),
}).strict()
const GuardianDecisionBodySchema = z.object({
  status: z.enum(['active', 'revoked']), reason: z.string().trim().max(500).optional(),
  expectedUpdatedAt: DateTimeWireSchema.optional(),
}).strict()

export const GuardianContracts = {
  links: defineApiEndpoint({ key: 'guardian.links', method: 'GET', scope: 'account', query: z.object({}).strict(), data: z.object({ items: z.array(GuardianLinkSchema), checkedAt: DateTimeWireSchema }) }),
  managerLinks: defineApiEndpoint({ key: 'guardian.managerLinks', method: 'GET', scope: 'organization', query: z.object({ organizationId: z.coerce.number().int().positive() }).strict(), data: z.object({ items: z.array(GuardianManagerLinkSchema), checkedAt: DateTimeWireSchema }) }),
  request: defineApiEndpoint({ key: 'guardian.request', method: 'POST', scope: 'account', body: GuardianRequestBodySchema, data: GuardianLinkSchema }),
  decide: defineApiEndpoint({ key: 'guardian.decide', method: 'PATCH', scope: 'account', body: GuardianDecisionBodySchema, data: GuardianLinkSchema }),
  overview: defineApiEndpoint({ key: 'guardian.overview', method: 'GET', scope: 'account', query: z.object({}).strict(), data: ChildOverviewSchema }),
} as const
