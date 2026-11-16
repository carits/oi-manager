import { z } from 'zod'
import { DateTimeWireSchema, defineApiEndpoint } from './http'

export const OpsReportingEnvironmentSchema = z.string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, '运行环境标识无效')

export const OpsReportingNodeIdSchema = z.string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/, '节点标识无效')

export const OpsReportingEndpointSchema = z.string()
  .trim()
  .min(1)
  .max(2048)
  .url()
  .superRefine((value, context) => {
    let parsed: URL
    try { parsed = new URL(value) } catch {
      context.addIssue({ code: 'custom', message: '上报地址格式无效' })
      return
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      context.addIssue({ code: 'custom', message: '上报地址不能包含凭据、查询参数或 hash' })
    }
    const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
      context.addIssue({ code: 'custom', message: '远端地址必须使用 HTTPS，本机隧道只能使用回环 HTTP' })
    }
  })
  .transform(value => new URL(value).href)

export const OpsReportingTokenSchema = z.string()
  .min(1)
  .max(4096)
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), 'Token 不能包含控制字符')

export const OpsReportingApplyStatusSchema = z.enum(['pending', 'applied', 'apply_failed', 'agent_offline'])

export const OpsReportingTargetSchema = z.object({
  environment: OpsReportingEnvironmentSchema,
  nodeId: OpsReportingNodeIdSchema,
  endpoint: OpsReportingEndpointSchema,
  tokenConfigured: z.boolean(),
  revision: z.number().int().nonnegative(),
  appliedRevision: z.number().int().nonnegative().nullable(),
  applyStatus: OpsReportingApplyStatusSchema,
  lastApplyError: z.string().max(1000).nullable(),
  lastAppliedAt: DateTimeWireSchema.nullable(),
  lastAgentObservedAt: DateTimeWireSchema.nullable(),
  updatedAt: DateTimeWireSchema,
}).strict()

export const OpsReportingContracts = {
  listTargets: defineApiEndpoint({
    key: 'opsReporting.listTargets', method: 'GET', scope: 'platform',
    data: z.array(OpsReportingTargetSchema),
  }),
  updateEndpoint: defineApiEndpoint({
    key: 'opsReporting.updateEndpoint', method: 'PUT', scope: 'platform',
    body: z.object({ endpoint: OpsReportingEndpointSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
    data: OpsReportingTargetSchema,
  }),
  rotateToken: defineApiEndpoint({
    key: 'opsReporting.rotateToken', method: 'POST', scope: 'platform',
    body: z.object({ token: OpsReportingTokenSchema, expectedRevision: z.number().int().nonnegative() }).strict(),
    data: OpsReportingTargetSchema,
  }),
} as const

export const OpsReportingInternalSchemas = {
  identity: z.object({ environment: OpsReportingEnvironmentSchema, nodeId: OpsReportingNodeIdSchema }).strict(),
  desired: z.object({
    environment: OpsReportingEnvironmentSchema,
    nodeId: OpsReportingNodeIdSchema,
    endpoint: OpsReportingEndpointSchema,
    token: OpsReportingTokenSchema,
    revision: z.number().int().nonnegative(),
  }).strict(),
  ack: z.object({
    environment: OpsReportingEnvironmentSchema,
    nodeId: OpsReportingNodeIdSchema,
    revision: z.number().int().nonnegative(),
    status: z.enum(['applied', 'apply_failed', 'agent_offline']),
    error: z.string().max(1000).nullable().optional(),
  }).strict(),
  bootstrap: z.object({
    environment: OpsReportingEnvironmentSchema,
    nodeId: OpsReportingNodeIdSchema,
    endpoint: OpsReportingEndpointSchema,
    token: OpsReportingTokenSchema,
  }).strict(),
} as const

export type OpsReportingTarget = z.infer<typeof OpsReportingTargetSchema>
