import { z } from 'zod'
import { DateTimeWireSchema, PaginationQuerySchema, defineApiEndpoint } from './http'

export const ProblemListSummarySchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string().nullable(),
  ownerId: z.string(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
  _count: z.object({ Entries: z.number().int().nonnegative() }),
  _permission: z.enum(['admin', 'edit', 'view']),
})

export const ProblemListQuerySchema = PaginationQuerySchema.extend({
  tab: z.enum(['all', 'mine', 'shared']).default('all'),
  keyword: z.string().max(200).optional(),
  teamId: z.string().optional(),
})

export const ProblemListCollectionSchema = z.object({
  lists: z.array(ProblemListSummarySchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
})

export const ProblemListCreateInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional(),
  visibility: z.enum(['private', 'shared']).optional(),
})

export const ProblemListAssignmentPreflightSchema = z.object({
  valid: z.boolean(),
  total: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  blocked: z.number().int().nonnegative(),
  items: z.array(z.object({
    problemId: z.number().int().positive(),
    problemCode: z.string(),
    title: z.string(),
    status: z.enum(['ready', 'pending', 'not_ready']),
    message: z.string(),
    reasonCodes: z.array(z.string()),
  })),
})

export const ProblemListCreatedSchema = z.object({ id: z.number().int().positive() }).passthrough()

export const ProblemListAssignmentSelectionSchema = z.object({
  sectionIds: z.array(z.number().int().positive()).min(1).max(100).optional(),
  entryCategories: z.array(z.object({
    entryId: z.string().uuid(), category: z.enum(['REQUIRED', 'OPTIONAL', 'CHALLENGE']),
  }).strict()).max(500).optional(),
}).strict()
export type ProblemListAssignmentSelection = z.infer<typeof ProblemListAssignmentSelectionSchema>
export const ProblemListAssignmentCreateInputSchema = ProblemListAssignmentSelectionSchema.extend({
  teamId: z.coerce.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  startTime: z.string().min(1).max(64), endTime: z.string().min(1).max(64),
})
export const ProblemListAssignmentCreatedSchema = z.object({
  assignmentId: z.number().int().positive(), problemCount: z.number().int().positive(),
  status: z.literal('DRAFT'), title: z.string(),
})

export const ProblemListContracts = {
  assignmentPreflight: defineApiEndpoint({
    key: 'problem-list.assignment-preflight', method: 'POST', scope: 'organization',
    body: ProblemListAssignmentSelectionSchema, data: ProblemListAssignmentPreflightSchema,
  }),
  createAssignment: defineApiEndpoint({
    key: 'problem-list.create-assignment', method: 'POST', scope: 'organization',
    body: ProblemListAssignmentCreateInputSchema, data: ProblemListAssignmentCreatedSchema,
  }),
  list: defineApiEndpoint({
    key: 'problem-list.list', method: 'GET', scope: 'context',
    query: ProblemListQuerySchema, data: ProblemListCollectionSchema,
  }),
  create: defineApiEndpoint({
    key: 'problem-list.create', method: 'POST', scope: 'context',
    body: ProblemListCreateInputSchema, data: ProblemListCreatedSchema,
  }),
  delete: defineApiEndpoint({
    key: 'problem-list.delete', method: 'DELETE', scope: 'context',
    body: z.object({}), data: z.object({}),
  }),
} as const

export type ProblemListSummary = z.infer<typeof ProblemListSummarySchema>
export type ProblemListQuery = z.infer<typeof ProblemListQuerySchema>
export type ProblemListCreateInput = z.infer<typeof ProblemListCreateInputSchema>
export type ProblemListCollection = z.infer<typeof ProblemListCollectionSchema>
