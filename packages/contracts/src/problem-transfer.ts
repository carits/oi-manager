import { z } from 'zod'
import { defineApiEndpoint, DateTimeWireSchema } from './http'

const id = z.number().int().positive()
const digest = z.string().regex(/^[\da-f]{64}$/)
export const TransferScope = z.enum(['personal', 'organization', 'platform'])
export const TransferMode = z.enum(['COPY', 'MOVE'])
export const TransferProfile = z.enum(['CONTENT_ONLY', 'EVALUATABLE', 'AUTHORING_FULL'])
export const TransferAction = z.enum(['accept', 'approve', 'retry', 'cancel', 'commit'])
export const TransferStatus = z.enum([
  'AWAITING_APPROVAL',
  'QUEUED',
  'RUNNING',
  'WAITING_TARGET_ACTION',
  'AWAITING_COMMIT',
  'RETRYABLE_FAILED',
  'COMPLETED',
  'CANCELLED',
])
const fields = {
  sourceProblemId: id,
  targetScope: TransferScope,
  targetOrganizationId: id.optional(),
  targetUserId: id.optional(),
  mode: TransferMode,
  profile: TransferProfile,
  exportGrantId: z.uuid().optional(),
}
export const TransferPreviewInput = z.object(fields).strict()
export const TransferCreateInput = z.object({ ...fields, clientRequestId: z.uuid(), manifestHash: digest }).strict()
export const TransferRevisionInput = z.object({ expectedRevision: id }).strict()
export const TransferPreview = z.object({
  allowed: z.boolean(),
  blockers: z.array(z.string()),
  manifestHash: digest,
  sourceTitle: z.string(),
  space: z.object({ targetBytes: z.number().int().nonnegative(), stagingBytes: z.number().int().nonnegative() }).nullable(),
})
export const TransferTask = z.object({
  id: z.uuid(),
  sourceProblemId: id,
  sourceTitle: z.string(),
  targetProblemId: id.nullable(),
  targetOrganizationId: id.nullable(),
  targetScope: TransferScope,
  mode: TransferMode,
  profile: TransferProfile,
  status: TransferStatus,
  revision: id,
  allowedActions: z.array(TransferAction),
  issue: z.string().nullable(),
  platformAdmissionId: z.string().nullable(),
  exportGrantId: z.uuid().nullable(),
  createdAt: DateTimeWireSchema,
  updatedAt: DateTimeWireSchema,
})
const OnwardGrant = z.object({
  actorUserId: id, targetScope: TransferScope, targetUserId: id.optional(), targetOrganizationId: id.optional(),
  profile: TransferProfile, mode: TransferMode, expiresAt: z.iso.datetime(),
}).strict()
export const TransferGrantInput = z
  .object({
    actorUserId: id,
    mode: TransferMode,
    targetScope: TransferScope,
    targetUserId: id.optional(),
    targetOrganizationId: id.optional(),
    profile: TransferProfile,
    expectedAssetRevision: id,
    expiresAt: z.iso.datetime(),
    rightsBasis: z.enum(['original', 'licensed']),
    rightsEvidence: z.string().trim().min(12).max(1500),
    onward: OnwardGrant.optional(),
  })
  .strict()
const transferGrantReceipt = z.object({ id: z.uuid(), status: z.enum(['pending_review', 'active', 'revoked']) })
export const ProblemTransferContracts = {
  grants: defineApiEndpoint({
    key: 'problemTransfers.grants',
    method: 'GET',
    scope: 'context',
    data: z.object({
      assetRevision: id,
      canRequest: z.boolean(),
      canGrantOnward: z.boolean(),
      canReview: z.boolean(),
      items: z.array(
        z.object({
          id: z.uuid(),
          actorUserId: id,
          grantedBy: id,
          mode: TransferMode,
          profile: TransferProfile,
          targetKey: z.string(),
          assetRevision: id,
          status: z.enum(['pending_review', 'active', 'revoked', 'expired']),
          rightsBasis: z.string().nullable(),
          rightsEvidence: z.string().nullable(),
          contentDigest: z.string().nullable(),
          expiresAt: DateTimeWireSchema,
          onward: OnwardGrant.nullable(),
          parentGrantId: z.uuid().nullable(),
        }),
      ),
    }),
  }),
  grant: defineApiEndpoint({
    key: 'problemTransfers.grant',
    method: 'POST',
    scope: 'context',
    body: TransferGrantInput,
    data: transferGrantReceipt,
  }),
  reviewGrant: defineApiEndpoint({
    key: 'problemTransfers.reviewGrant',
    method: 'POST',
    scope: 'context',
    data: transferGrantReceipt,
  }),
  revokeGrant: defineApiEndpoint({
    key: 'problemTransfers.revokeGrant',
    method: 'POST',
    scope: 'context',
    data: transferGrantReceipt,
  }),
  preview: defineApiEndpoint({
    key: 'problemTransfers.preview',
    method: 'POST',
    scope: 'context',
    body: TransferPreviewInput,
    data: TransferPreview,
  }),
  create: defineApiEndpoint({
    key: 'problemTransfers.create',
    method: 'POST',
    scope: 'context',
    body: TransferCreateInput,
    data: TransferTask,
  }),
  get: defineApiEndpoint({ key: 'problemTransfers.get', method: 'GET', scope: 'context', data: TransferTask }),
  list: defineApiEndpoint({
    key: 'problemTransfers.list',
    method: 'GET',
    scope: 'context',
    query: z.object({
      page: z.coerce.number().int().positive().default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      queue: z.enum(['accept', 'approve', 'failed']).optional(),
    }),
    data: z.object({ items: z.array(TransferTask), page: id, pageSize: id, total: z.number().int().nonnegative() }),
  }),
  act: defineApiEndpoint({
    key: 'problemTransfers.act',
    method: 'POST',
    scope: 'context',
    body: TransferRevisionInput,
    data: TransferTask,
  }),
}
export type ProblemTransferIntent = z.infer<typeof TransferPreviewInput>
export type ProblemTransferCreate = z.infer<typeof TransferCreateInput>
export type ProblemTransferAction = z.infer<typeof TransferAction>
export type ProblemTransferView = z.infer<typeof TransferTask>
