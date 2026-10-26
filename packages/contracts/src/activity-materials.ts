import { z } from 'zod'
import { defineApiEndpoint } from './http'

export const ActivityMaterialSchema = z.object({
  id: z.number().int().positive(),
  fileName: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  mimeType: z.string(),
  description: z.string().nullable(),
  uploadedAt: z.string().datetime(),
  downloadUrl: z.string().startsWith('/api/'),
})
export const ActivityMaterialDescriptionSchema = z.object({
  description: z.string().trim().max(1000).nullable(),
}).strict()
export const ActivityMaterialUploadSchema = z.object({
  description: z.string().trim().max(1000).optional(),
  requestKey: z.string().uuid(),
}).strict()
export const ActivityMaterialContracts = {
  list: defineApiEndpoint({
    key: 'activity.materials.list', method: 'GET', scope: 'context',
    data: z.object({ items: z.array(ActivityMaterialSchema), canManage: z.boolean(), available: z.boolean() }),
  }),
  upload: defineApiEndpoint({
    key: 'activity.materials.upload', method: 'POST', scope: 'context',
    body: ActivityMaterialUploadSchema, data: ActivityMaterialSchema,
  }),
  update: defineApiEndpoint({
    key: 'activity.materials.update', method: 'PATCH', scope: 'context',
    body: ActivityMaterialDescriptionSchema, data: ActivityMaterialSchema,
  }),
  withdraw: defineApiEndpoint({
    key: 'activity.materials.withdraw', method: 'DELETE', scope: 'context',
    data: z.object({ id: z.number().int().positive() }),
  }),
} as const
export type ActivityMaterial = z.infer<typeof ActivityMaterialSchema>
export type ActivityMaterialList = z.infer<typeof ActivityMaterialContracts.list.data>
