import crypto from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { prisma } from '../../prisma'
import { decryptOpsReportingToken, encryptOpsReportingToken } from '../../lib/opsReportingCrypto'
import { OpsReportingApplyStatusSchema, OpsReportingInternalSchemas, OpsReportingEndpointSchema, OpsReportingTokenSchema, type OpsReportingTarget } from '@oi-manager/contracts'

export class OpsReportingError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message)
    this.name = 'OpsReportingError'
  }
}

function mapTarget(row: Prisma.OpsReportingTargetGetPayload<{}>): OpsReportingTarget {
  return {
    environment: row.environment,
    nodeId: row.nodeId,
    endpoint: row.endpoint,
    tokenConfigured: Boolean(row.tokenCiphertext && row.tokenIv && row.tokenAuthTag),
    revision: row.revision,
    appliedRevision: row.appliedRevision,
    applyStatus: OpsReportingApplyStatusSchema.parse(row.applyStatus),
    lastApplyError: row.lastApplyError,
    lastAppliedAt: row.lastAppliedAt?.toISOString() ?? null,
    lastAgentObservedAt: row.lastAgentObservedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  }
}

function validateEndpoint(endpoint: string): string {
  const parsed = OpsReportingEndpointSchema.safeParse(endpoint)
  if (!parsed.success) throw new OpsReportingError(422, 'OPS_REPORTING_ENDPOINT_INVALID', parsed.error.issues[0]?.message || '上报地址无效')
  return parsed.data
}

function validateToken(token: string): string {
  const parsed = OpsReportingTokenSchema.safeParse(token)
  if (!parsed.success) throw new OpsReportingError(422, 'OPS_REPORTING_TOKEN_INVALID', parsed.error.issues[0]?.message || 'Token 无效')
  return parsed.data
}

function validateIdentity(input: unknown) {
  const parsed = OpsReportingInternalSchemas.identity.safeParse(input)
  if (!parsed.success) throw new OpsReportingError(422, 'OPS_REPORTING_TARGET_INVALID', '环境或节点标识无效')
  return parsed.data
}

function auditMetadata(input: { environment: string; nodeId: string; revision: number; endpoint?: string; tokenChanged?: boolean }) {
  return {
    environment: input.environment,
    nodeId: input.nodeId,
    revision: input.revision,
    ...(input.endpoint ? { endpoint: input.endpoint } : {}),
    ...(input.tokenChanged ? { tokenChanged: true } : {}),
  }
}

async function configTransaction<T>(database: PrismaClient, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await database.$transaction(callback, { isolationLevel: 'Serializable' })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
      throw new OpsReportingError(409, 'OPS_REPORTING_CONFIG_STALE', '运维上报配置已被其他管理员修改，请刷新后重试')
    }
    throw error
  }
}

export async function listOpsReportingTargets(database: PrismaClient = prisma): Promise<OpsReportingTarget[]> {
  const rows = await database.opsReportingTarget.findMany({ orderBy: [{ environment: 'asc' }, { nodeId: 'asc' }] })
  return rows.map(mapTarget)
}

export async function updateOpsReportingEndpoint(input: {
  environment: string
  nodeId: string
  endpoint: string
  expectedRevision: number
  actorUserId: number
}, database: PrismaClient = prisma): Promise<OpsReportingTarget> {
  const identity = validateIdentity(input)
  const endpoint = validateEndpoint(input.endpoint)
  return configTransaction(database, async tx => {
    const target = await tx.opsReportingTarget.findUnique({ where: { environment_nodeId: { environment: identity.environment, nodeId: identity.nodeId } } })
    if (!target) throw new OpsReportingError(404, 'OPS_REPORTING_TARGET_NOT_FOUND', '运维上报目标尚未注册')
    if (target.revision !== input.expectedRevision) throw new OpsReportingError(409, 'OPS_REPORTING_CONFIG_STALE', '运维上报配置已被其他管理员修改，请刷新后重试')
    const updated = await tx.opsReportingTarget.update({
      where: { environment_nodeId: { environment: identity.environment, nodeId: identity.nodeId } },
      data: { endpoint, revision: { increment: 1 }, applyStatus: 'pending', lastApplyError: null, updatedByUserId: input.actorUserId },
    })
    await tx.platformAuditLog.create({ data: {
      actorUserId: input.actorUserId, action: 'ops_reporting_endpoint_updated',
      targetType: 'OpsReportingTarget', targetId: `${identity.environment}:${identity.nodeId}`,
      metadata: auditMetadata({ environment: identity.environment, nodeId: identity.nodeId, revision: updated.revision, endpoint }),
    } })
    return mapTarget(updated)
  })
}

export async function rotateOpsReportingToken(input: {
  environment: string
  nodeId: string
  token: string
  expectedRevision: number
  actorUserId: number
}, database: PrismaClient = prisma): Promise<OpsReportingTarget> {
  const identity = validateIdentity(input)
  const token = validateToken(input.token)
  const encrypted = encryptOpsReportingToken(token)
  return configTransaction(database, async tx => {
    const target = await tx.opsReportingTarget.findUnique({ where: { environment_nodeId: { environment: identity.environment, nodeId: identity.nodeId } } })
    if (!target) throw new OpsReportingError(404, 'OPS_REPORTING_TARGET_NOT_FOUND', '运维上报目标尚未注册')
    if (target.revision !== input.expectedRevision) throw new OpsReportingError(409, 'OPS_REPORTING_CONFIG_STALE', '运维上报配置已被其他管理员修改，请刷新后重试')
    const updated = await tx.opsReportingTarget.update({
      where: { environment_nodeId: { environment: identity.environment, nodeId: identity.nodeId } },
      data: {
        tokenCiphertext: encrypted.ciphertext, tokenIv: encrypted.iv, tokenAuthTag: encrypted.authTag, tokenKeyVersion: encrypted.keyVersion,
        revision: { increment: 1 }, applyStatus: 'pending', lastApplyError: null, updatedByUserId: input.actorUserId,
      },
    })
    await tx.platformAuditLog.create({ data: {
      actorUserId: input.actorUserId, action: 'ops_reporting_token_rotated',
      targetType: 'OpsReportingTarget', targetId: `${identity.environment}:${identity.nodeId}`,
      metadata: auditMetadata({ environment: identity.environment, nodeId: identity.nodeId, revision: updated.revision, tokenChanged: true }),
    } })
    return mapTarget(updated)
  })
}

export async function getOpsReportingDesired(input: unknown, database: PrismaClient = prisma) {
  const identity = validateIdentity(input)
  const target = await database.opsReportingTarget.findUnique({ where: { environment_nodeId: { environment: identity.environment, nodeId: identity.nodeId } } })
  if (!target) throw new OpsReportingError(404, 'OPS_REPORTING_TARGET_NOT_FOUND', '运维上报目标尚未注册')
  return OpsReportingInternalSchemas.desired.parse({
    environment: target.environment,
    nodeId: target.nodeId,
    endpoint: target.endpoint,
    token: decryptOpsReportingToken({ ciphertext: target.tokenCiphertext, iv: target.tokenIv, authTag: target.tokenAuthTag, keyVersion: target.tokenKeyVersion }),
    revision: target.revision,
  })
}

export async function acknowledgeOpsReporting(input: unknown, database: PrismaClient = prisma) {
  const parsed = OpsReportingInternalSchemas.ack.safeParse(input)
  if (!parsed.success) throw new OpsReportingError(422, 'OPS_REPORTING_ACK_INVALID', '同步结果无效')
  return configTransaction(database, async tx => {
    const now = new Date()
    const result = await tx.opsReportingTarget.updateMany({
      where: {
        environment: parsed.data.environment,
        nodeId: parsed.data.nodeId,
        revision: parsed.data.revision,
      },
      data: {
        applyStatus: parsed.data.status,
        lastApplyError: parsed.data.error || null,
        lastAgentObservedAt: now,
        ...(parsed.data.status === 'applied' ? { appliedRevision: parsed.data.revision, lastAppliedAt: now } : {}),
      },
    })
    if (result.count === 0) {
      const current = await tx.opsReportingTarget.findUnique({ where: { environment_nodeId: { environment: parsed.data.environment, nodeId: parsed.data.nodeId } } })
      if (!current) throw new OpsReportingError(404, 'OPS_REPORTING_TARGET_NOT_FOUND', '运维上报目标尚未注册')
      throw new OpsReportingError(409, 'OPS_REPORTING_CONFIG_STALE', '同步结果对应的配置已经过期')
    }
    const updated = await tx.opsReportingTarget.findUniqueOrThrow({ where: { environment_nodeId: { environment: parsed.data.environment, nodeId: parsed.data.nodeId } } })
    return mapTarget(updated)
  })
}

export async function bootstrapOpsReporting(input: unknown, database: PrismaClient = prisma) {
  const parsed = OpsReportingInternalSchemas.bootstrap.safeParse(input)
  if (!parsed.success) throw new OpsReportingError(422, 'OPS_REPORTING_BOOTSTRAP_INVALID', '初始运维配置无效')
  const encrypted = encryptOpsReportingToken(parsed.data.token)
  return database.$transaction(async tx => {
    const existing = await tx.opsReportingTarget.findUnique({ where: { environment_nodeId: { environment: parsed.data.environment, nodeId: parsed.data.nodeId } } })
    if (existing) return mapTarget(existing)
    const created = await tx.opsReportingTarget.create({ data: {
      environment: parsed.data.environment, nodeId: parsed.data.nodeId, endpoint: parsed.data.endpoint,
      tokenCiphertext: encrypted.ciphertext, tokenIv: encrypted.iv, tokenAuthTag: encrypted.authTag, tokenKeyVersion: encrypted.keyVersion,
    } })
    await tx.platformAuditLog.create({ data: {
      action: 'ops_reporting_bootstrap', targetType: 'OpsReportingTarget', targetId: `${parsed.data.environment}:${parsed.data.nodeId}`,
      metadata: auditMetadata({ environment: parsed.data.environment, nodeId: parsed.data.nodeId, revision: created.revision, endpoint: parsed.data.endpoint }),
    } })
    return mapTarget(created)
  })
}

export function secureCompareMachineToken(provided: string | undefined): boolean {
  const expected = process.env.OPS_REPORTING_SYNC_TOKEN
  if (!expected || !provided) return false
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  return left.length === right.length && crypto.timingSafeEqual(left, right)
}
