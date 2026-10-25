import { z } from 'zod'
import { DateTimeWireSchema, PaginationQuerySchema, defineApiEndpoint } from './http'
import { ProblemTagDimensionSchema, ProblemTagSchema, ProblemTagStatusSchema, ProblemTagTaxonomySchema } from './problem-tags'

const id = z.number().int().positive().max(2147483647)
const text = z.string().trim().min(1).max(4000)
export const TagAdminCommandSchema = z.object({ reason: text, idempotencyKey: z.string().trim().min(8).max(160) })
const expected = TagAdminCommandSchema.extend({ expectedUpdatedAt: z.string().datetime() })
export const TagAdminDefinitionSchema = z.object({
  title: z.string().trim().min(1).max(120), description: text,
  dimensions: z.array(z.object({ dimension: ProblemTagDimensionSchema, name: z.string().trim().min(1).max(120), definition: text })).max(6),
}).strict().refine(value => new Set(value.dimensions.map(item => item.dimension)).size === value.dimensions.length, '维度不能重复')
export const TagAdminTaxonomyCreateSchema = TagAdminCommandSchema.extend({
  version: z.string().trim().min(1).max(80), definitionSnapshot: TagAdminDefinitionSchema,
}).strict()
export const TagAdminTaxonomyUpdateSchema = expected.extend({ definitionSnapshot: TagAdminDefinitionSchema }).strict()
export const TagAdminTagFieldsSchema = z.object({
  dimension: ProblemTagDimensionSchema, parentId: id.nullable(), name: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).nullable(), definition: z.string().trim().min(10).max(4000),
  inclusionCriteria: z.string().trim().min(10).max(4000), exclusionCriteria: z.string().trim().min(10).max(4000),
  confusableWith: z.array(z.string().trim().min(1).max(500)).max(30), examples: z.array(z.string().trim().min(1).max(1000)).max(30),
})
export const TagAdminTagCreateSchema = TagAdminTagFieldsSchema.extend({
  taxonomyId: id, code: z.string().trim().regex(/^[A-Z][A-Z0-9_.-]{1,80}$/), ...TagAdminCommandSchema.shape,
}).strict()
export const TagAdminTagUpdateSchema = TagAdminTagFieldsSchema.extend(expected.shape).strict()
export const TagAdminPrerequisiteSchema = z.object({
  prerequisiteTagId: id, relationType: z.enum(['REQUIRED', 'RECOMMENDED', 'RELATED']), evidence: text,
}).strict()
export const TagAdminPrerequisitesInputSchema = expected.extend({ items: z.array(TagAdminPrerequisiteSchema).max(100) }).strict()
const prerequisiteData = z.object({
  tag: ProblemTagSchema,
  items: z.array(z.object({ prerequisiteTagId: id, prerequisiteName: z.string(), relationType: z.enum(['REQUIRED', 'RECOMMENDED', 'RELATED']), evidence: z.unknown() })),
})
const taxonomyChange = z.object({
  objectType: z.literal('taxonomy'), action: z.string(), actorId: id, actorName: z.string(), createdAt: DateTimeWireSchema,
  reason: z.string(), idempotencyKey: z.string(), fingerprint: z.string(), before: z.unknown().nullable(), after: z.unknown(),
})
export const TagAdminTaxonomyHistorySchema = z.array(taxonomyChange)
const tagChange = z.object({
  id, tagId: id, tagName: z.string(), evaluatorName: z.string(), action: z.string(), decision: z.string(),
  reason: z.string().nullable(), createdAt: DateTimeWireSchema, beforeSnapshot: z.unknown().nullable(), afterSnapshot: z.unknown().nullable(),
})
const page = { page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative() }
export const TagAdminLegacyImportSchema = TagAdminCommandSchema.extend({
  solutionVersionId: id, rawTag: z.string().min(1).max(4000), mappedTagId: id.nullable(),
  mappingRuleVersion: z.string().trim().min(1).max(160),
}).strict()
export const TagAdminLegacyImportResultSchema = z.object({
  sourceId: id, mappingStatus: z.enum(['mapped', 'unmapped']), failureReason: z.string().nullable(),
  assignmentId: id.nullable(), assignmentCreated: z.boolean(), evaluationCreated: z.boolean(),
})
export type TagAdminLegacyImport = z.infer<typeof TagAdminLegacyImportSchema>
export type TagAdminLegacyImportResult = z.infer<typeof TagAdminLegacyImportResultSchema>
export const ProblemTagAdminContracts = {
  legacyAudit: defineApiEndpoint({ key: 'problem-tags-admin.legacy.audit', method: 'GET', scope: 'account', query: PaginationQuerySchema,
    data: z.object({ items: z.array(z.object({ solutionVersionId: id, problemId: id, title: z.string(), rawTags: z.array(z.string()) })), ...page,
      stats: z.object({ publishedSolutionVersions: z.number().int().nonnegative(), withLegacyTags: z.number().int().nonnegative(), withoutLegacyTags: z.number().int().nonnegative(), rawTagOccurrences: z.number().int().nonnegative() }) }),
  }),
  legacyImport: defineApiEndpoint({ key: 'problem-tags-admin.legacy.import', method: 'POST', scope: 'account', body: TagAdminLegacyImportSchema, data: TagAdminLegacyImportResultSchema }),
  listTaxonomies: defineApiEndpoint({ key: 'problem-tags-admin.taxonomies.list', method: 'GET', scope: 'account', data: z.array(ProblemTagTaxonomySchema) }),
  createTaxonomy: defineApiEndpoint({ key: 'problem-tags-admin.taxonomies.create', method: 'POST', scope: 'account', body: TagAdminTaxonomyCreateSchema, data: ProblemTagTaxonomySchema }),
  updateTaxonomy: defineApiEndpoint({ key: 'problem-tags-admin.taxonomies.update', method: 'PATCH', scope: 'account', body: TagAdminTaxonomyUpdateSchema, data: ProblemTagTaxonomySchema }),
  publishTaxonomy: defineApiEndpoint({ key: 'problem-tags-admin.taxonomies.publish', method: 'POST', scope: 'account', body: expected.strict(), data: ProblemTagTaxonomySchema }),
  archiveTaxonomy: defineApiEndpoint({ key: 'problem-tags-admin.taxonomies.archive', method: 'POST', scope: 'account', body: expected.strict(), data: ProblemTagTaxonomySchema }),
  listTags: defineApiEndpoint({ key: 'problem-tags-admin.tags.list', method: 'GET', scope: 'account',
    query: PaginationQuerySchema.extend({ taxonomyId: z.coerce.number().int().positive(), q: z.string().trim().max(100).default(''), dimension: ProblemTagDimensionSchema.optional(), status: ProblemTagStatusSchema.optional() }),
    data: z.object({ items: z.array(ProblemTagSchema), ...page }),
  }),
  getTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.get', method: 'GET', scope: 'account', data: ProblemTagSchema }),
  createTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.create', method: 'POST', scope: 'account', body: TagAdminTagCreateSchema, data: ProblemTagSchema }),
  updateTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.update', method: 'PATCH', scope: 'account', body: TagAdminTagUpdateSchema, data: ProblemTagSchema }),
  activateTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.activate', method: 'POST', scope: 'account', body: expected.strict(), data: ProblemTagSchema }),
  deprecateTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.deprecate', method: 'POST', scope: 'account', body: expected.strict(), data: ProblemTagSchema }),
  mergeTag: defineApiEndpoint({ key: 'problem-tags-admin.tags.merge', method: 'POST', scope: 'account', body: expected.extend({ targetTagId: id }).strict(), data: ProblemTagSchema }),
  getPrerequisites: defineApiEndpoint({ key: 'problem-tags-admin.prerequisites.get', method: 'GET', scope: 'account', data: prerequisiteData }),
  setPrerequisites: defineApiEndpoint({ key: 'problem-tags-admin.prerequisites.set', method: 'PUT', scope: 'account', body: TagAdminPrerequisitesInputSchema, data: prerequisiteData }),
  history: defineApiEndpoint({ key: 'problem-tags-admin.history', method: 'GET', scope: 'account',
    query: PaginationQuerySchema.extend({ taxonomyId: z.coerce.number().int().positive(), tagId: z.coerce.number().int().positive().optional() }),
    data: z.object({ items: z.array(tagChange), taxonomyChanges: TagAdminTaxonomyHistorySchema, ...page }),
  }),
}

export type TagAdminDefinition = z.infer<typeof TagAdminDefinitionSchema>
export type TagAdminTagFields = z.infer<typeof TagAdminTagFieldsSchema>
export type TagAdminTagCreate = z.infer<typeof TagAdminTagCreateSchema>
export type TagAdminTagUpdate = z.infer<typeof TagAdminTagUpdateSchema>
export type TagAdminTaxonomyCreate = z.infer<typeof TagAdminTaxonomyCreateSchema>
export type TagAdminTaxonomyUpdate = z.infer<typeof TagAdminTaxonomyUpdateSchema>
export type TagAdminCommand = z.infer<typeof expected>
export type TagAdminPrerequisitesInput = z.infer<typeof TagAdminPrerequisitesInputSchema>
export type TagAdminTag = z.infer<typeof ProblemTagSchema>
export type TagAdminTaxonomy = z.infer<typeof ProblemTagTaxonomySchema>

export const ProblemTagAdminPaths = {
  base: '/api/problem-tags-admin', taxonomies: '/taxonomies', tags: '/tags', history: '/history',
  legacyAudit: '/legacy-audit', legacyImport: '/legacy-import',
  taxonomy: (id: number) => `/taxonomies/${id}`,
  publish: (id: number) => `/taxonomies/${id}/publish`, archive: (id: number) => `/taxonomies/${id}/archive`,
  tag: (id: number) => `/tags/${id}`, activate: (id: number) => `/tags/${id}/activate`,
  deprecate: (id: number) => `/tags/${id}/deprecate`, merge: (id: number) => `/tags/${id}/merge`,
  prerequisites: (id: number) => `/tags/${id}/prerequisites`,
} as const
