import { z } from 'zod'
import { defineApiEndpoint } from './http'

export const ProblemSelectionItemSchema = z.object({
  clientKey: z.string().trim().min(1).max(100),
  platform: z.string().trim().min(1).max(50),
  canonicalProblemId: z.string().regex(/^[1-9]\d{0,9}$/).refine(value => Number(value) <= 2147483647).optional(),
  // 来源题号与内部 ID 必须同时匹配。
  problemId: z.string().trim().min(1).max(128),
})

export const ProblemSelectionBodySchema = z.object({
  items: z.array(ProblemSelectionItemSchema).min(1).max(100),
}).superRefine((body, context) => {
  const seen = new Set<string>()
  body.items.forEach((item, index) => {
    if (seen.has(item.clientKey)) context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['items', index, 'clientKey'],
      message: 'Each selection row must have a unique clientKey',
    })
    seen.add(item.clientKey)
  })
})

const ProblemSelectionDataSlotSchema = z.object({
  graphHash: z.string(),
  fencingToken: z.number().int().nonnegative(),
  mode: z.enum(['acm', 'oi']),
})

export const ResolvedProblemSelectionSchema = z.object({
  clientKey: z.string(),
  platform: z.string(),
  problemId: z.string(),
  // Identity resolution and assessment readiness are independent.
  status: z.enum(['resolved', 'not_found', 'invalid_input', 'not_published', 'identity_conflict']),
  problem: z.object({
    id: z.string(),
    platform: z.string(),
    problemId: z.string(),
    title: z.string(),
    difficulty: z.string().nullable().optional(),
    stableData: ProblemSelectionDataSlotSchema.extend({ slot: z.literal('STABLE') }).optional(),
    evolvingData: ProblemSelectionDataSlotSchema.extend({ slot: z.literal('EVOLVING') }).optional(),
  }).optional(),
  message: z.string().optional(),
}).superRefine((item, context) => {
  const mayDisclose = item.status === 'resolved'
  if (mayDisclose !== Boolean(item.problem)) context.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['problem'],
    message: mayDisclose ? 'A resolved identity requires a problem' : 'This result must not disclose problem metadata',
  })
})

export const ProblemSelectionContracts = {
  resolve: defineApiEndpoint({
    key: 'problem-selection.resolve',
    method: 'POST',
    scope: 'context',
    body: ProblemSelectionBodySchema,
    data: z.object({ items: z.array(ResolvedProblemSelectionSchema) }),
  }),
  readiness: defineApiEndpoint({
    key: 'problem-selection.readiness',
    method: 'POST',
    scope: 'context',
    body: z.object({
      problemIds: z.array(z.number().int().positive()).min(1).max(100),
      // Legacy callers use teaching; new activity-aware callers can request
      // the same readiness decision for practice, training or contest.
      purpose: z.enum(['teaching', 'practice', 'assignment', 'training', 'contest']),
      activityId: z.number().int().positive().optional(),
    }).superRefine((value, context) => {
      if (!['teaching', 'practice'].includes(value.purpose) && value.activityId === undefined) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['activityId'], message: '活动选题检查必须携带 activityId' })
      }
    }),
    data: z.object({
      items: z.array(z.object({
        problemId: z.number().int().positive(),
        status: z.enum(['ready', 'pending', 'not_ready']),
        reasonCodes: z.array(z.string()),
        message: z.string(),
        checkedAt: z.string().datetime(),
      })),
    }),
  }),
} as const

export type ProblemSelectionItem = z.infer<typeof ProblemSelectionItemSchema>
export type ResolvedProblemSelection = z.infer<typeof ResolvedProblemSelectionSchema>
