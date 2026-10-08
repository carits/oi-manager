import { z } from 'zod'

export const HEALTH_CONTRACT_VERSION = 1 as const

export const ProcessComponentSchema = z.enum(['api', 'web', 'scheduler', 'executor'])
export const LoadedReleaseIdentitySchema = z.strictObject({
  schemaVersion: z.literal(1),
  component: ProcessComponentSchema,
  releaseId: z.string().regex(/^[a-f0-9]{64}$/),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
})
export type LoadedReleaseIdentity = z.infer<typeof LoadedReleaseIdentitySchema>
export const RuntimeProcessIdentitySchema = z.strictObject({
  schemaVersion: z.literal(1),
  component: ProcessComponentSchema,
  instance: z.number().int().min(0).max(15),
  identityStatus: z.enum(['loaded', 'missing', 'invalid', 'uninitialized']),
  releaseId: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  commit: z.string().regex(/^[a-f0-9]{40}$/).nullable(),
  processBootId: z.uuid().nullable(),
  kernelBootId: z.uuid().nullable(),
  processStartTicks: z.string().regex(/^[1-9][0-9]{0,19}$/).nullable(),
  pid: z.number().int().positive().nullable(),
  startedAt: z.iso.datetime().nullable(),
  observedAt: z.iso.datetime(),
  state: z.enum(['running', 'draining', 'drained']),
}).superRefine((value, context) => {
  if ((value.identityStatus === 'loaded') !== !!(value.releaseId && value.commit) ||
      ((value.releaseId === null) !== (value.commit === null)) ||
      value.identityStatus === 'uninitialized' && (value.processBootId !== null || value.startedAt !== null || value.pid !== null) ||
      value.identityStatus !== 'uninitialized' && (!value.processBootId || !value.startedAt || !value.pid) ||
      ((value.kernelBootId === null) !== (value.processStartTicks === null)) ||
      value.identityStatus === 'uninitialized' && value.kernelBootId !== null ||
      value.component !== 'executor' && value.instance !== 0)
    context.addIssue({ code: 'custom', message: '运行进程身份与加载状态不一致' })
})
export type RuntimeProcessIdentity = z.infer<typeof RuntimeProcessIdentitySchema>

export const HealthResponseSchema = z.object({
  schemaVersion: z.literal(HEALTH_CONTRACT_VERSION),
  status: z.literal('ok'),
  service: z.literal('api'),
  timestamp: z.iso.datetime(),
  success: z.literal(true),
  message: z.literal('OK'),
})
export type HealthResponse = z.infer<typeof HealthResponseSchema>

const DependencyReadinessSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  latencyMs: z.number().nonnegative(),
})

export const ReadinessResponseSchema = z.object({
  schemaVersion: z.literal(HEALTH_CONTRACT_VERSION),
  status: z.enum(['ready', 'not_ready']),
  service: z.literal('api'),
  timestamp: z.iso.datetime(),
  dependencies: z.object({ database: DependencyReadinessSchema }),
  release: LoadedReleaseIdentitySchema.nullable().optional(),
  runtime: RuntimeProcessIdentitySchema.optional(),
})
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>
