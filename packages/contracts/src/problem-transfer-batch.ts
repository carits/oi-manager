import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'
import { TransferMode, TransferProfile, TransferScope, TransferStatus } from './problem-transfer'

const id = z.number().int().positive()
const pageQuery = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})
export const BatchSelection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('selected'), sourceIds: z.array(id).min(1).max(100) }).strict(),
  z.object({ kind: z.literal('library') }).strict(),
])
export const BatchInput = z
  .object({
    clientRequestId: z.uuid(),
    sourceScope: TransferScope,
    selection: BatchSelection,
    targetScope: TransferScope,
    targetOrganizationId: id.optional(),
    targetUserId: id.optional(),
    mode: TransferMode,
    profile: TransferProfile,
  })
  .strict()
const counts = z.record(z.string(), z.number().int().nonnegative())
const itemStatus = z.union([z.enum(['PENDING', 'READY', 'BLOCKED', 'FAILED', 'SCHEDULED']), TransferStatus])
const overview = z.object({
  id: z.uuid(),
  mode: TransferMode,
  profile: TransferProfile,
  targetScope: TransferScope,
  targetUserId: id.nullable(),
  targetOrganizationId: id.nullable(),
  revision: id,
  total: z.number().int().nonnegative(),
  counts,
  createdAt: DateTimeWireSchema,
  confirmed: z.boolean(),
  cancelled: z.boolean(),
  canConfirm: z.boolean(),
  canRetry: z.boolean(),
})
const detail = overview.extend({
  items: z.array(
    z.object({
      id: z.uuid(),
      sourceProblemId: id.nullable(),
      title: z.string().nullable(),
      status: itemStatus,
      issue: z.string().nullable(),
      transferId: z.uuid().nullable(),
    }),
  ),
  page: id,
  pageSize: id,
})
export const ProblemTransferBatchContracts = {
  grantInbox: defineApiEndpoint({
    key: 'problemTransfer.grantInbox',
    method: 'GET',
    scope: 'context',
    query: pageQuery,
    data: z.object({
      items: z.array(
        z.object({
          id: z.uuid(),
          problemId: id,
          grantedBy: id,
          actorUserId: id,
          mode: TransferMode,
          profile: TransferProfile,
          createdAt: DateTimeWireSchema,
        }),
      ),
      total: z.number().int().nonnegative(),
    }),
  }),
  create: defineApiEndpoint({
    key: 'transferBatch.create',
    method: 'POST',
    scope: 'context',
    body: BatchInput,
    data: overview,
  }),
  list: defineApiEndpoint({
    key: 'transferBatch.list',
    method: 'GET',
    scope: 'context',
    query: pageQuery,
    data: z.object({ items: z.array(overview), total: z.number().int().nonnegative() }),
  }),
  get: defineApiEndpoint({
    key: 'transferBatch.get',
    method: 'GET',
    scope: 'context',
    query: pageQuery,
    data: detail,
  }),
  act: defineApiEndpoint({
    key: 'transferBatch.act',
    method: 'POST',
    scope: 'context',
    body: z.object({ expectedRevision: id }).strict(),
    data: overview,
  }),
}
export type TransferBatchInput = z.infer<typeof BatchInput>
export type TransferBatchSummary = z.infer<typeof overview>
export type TransferBatchView = z.infer<typeof detail>
