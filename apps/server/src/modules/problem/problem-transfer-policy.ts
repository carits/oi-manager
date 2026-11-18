import type { Prisma, Problem, ProblemTransfer } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import type { ProblemTransferIntent, ProblemTransferAction } from '@oi-manager/contracts'
import { resolveOrganizationAuthorization } from '../authorization/capabilities'
import { isPlatformManager, canViewProblem } from './problem.access'
import { reject, scopeOf } from './problem-transfer-manifest'

export type TransferDB = Prisma.TransactionClient
export async function lockExportGrantChain(tx: TransferDB, grantId: string) {
  await tx.$queryRaw`SELECT g.id FROM "ProblemAssetExportGrant" g
    WHERE g.id = ${grantId} OR g.id = (SELECT "parentGrantId" FROM "ProblemAssetExportGrant" WHERE id = ${grantId})
    ORDER BY g.id FOR SHARE`
}
export function transferRolloutBlock(mode: string, sourceScope: string, targetScope: string) {
  if (process.env.OI_PROBLEM_TRANSFERS_ENABLED !== '1') return '题库转移尚未开放'
  if (mode === 'MOVE' && process.env.OI_PROBLEM_MOVES_ENABLED !== '1') return '题库迁移尚未开放'
  if (mode === 'MOVE' && targetScope === 'platform' && process.env.OI_PLATFORM_INBOUND_MOVES_ENABLED !== '1')
    return '迁入平台题库尚未开放'
  if (mode === 'MOVE' && sourceScope === 'platform' && process.env.OI_PLATFORM_OUTBOUND_MOVES_ENABLED !== '1')
    return '迁出平台题库尚未开放'
  if ([sourceScope, targetScope].includes('personal') && process.env.OI_PERSONAL_LIBRARY_ENABLED !== '1')
    return '个人题库尚未开放'
  return null
}
export function destination(i: ProblemTransferIntent, userId: number) {
  if (i.targetScope === 'organization' && i.targetOrganizationId && !i.targetUserId)
    return {
      targetKey: 'organization:' + i.targetOrganizationId,
      targetOrganizationId: i.targetOrganizationId,
      targetUserId: null,
    }
  if (i.targetScope === 'personal' && !i.targetOrganizationId)
    return {
      targetKey: 'personal:' + (i.targetUserId ?? userId),
      targetUserId: i.targetUserId ?? userId,
      targetOrganizationId: null,
    }
  if (i.targetScope === 'platform' && !i.targetUserId && !i.targetOrganizationId)
    return { targetKey: 'platform', targetUserId: null, targetOrganizationId: null }
  return reject('TRANSFER_DESTINATION_INVALID', '请选择一个有效的目标题库', 400)
}
async function activeRole(tx: TransferDB, id: number) {
  return (await tx.user.findFirst({ where: { id, status: 'active' }, select: { role: true } }))?.role
}
async function organizationControl(tx: TransferDB, userId: number, orgId: number, action: 'receive' | 'release') {
  const auth = await resolveOrganizationAuthorization(userId, orgId, tx)
  return Boolean(auth?.capabilities.has(action === 'receive' ? 'problem.transfer.receive' : 'problem.transfer.move.out'))
}
export async function controlsLibrary(
  tx: TransferDB,
  scope: string,
  id: number,
  org: number | null,
  owner: number | null,
  action: 'receive' | 'release',
) {
  const role = await activeRole(tx, id)
  if (!role) return false
  if (scope === 'platform') return isPlatformManager(role)
  if (scope === 'personal') return id === owner
  return scope === 'organization' && !!org && organizationControl(tx, id, org, action)
}
/** Original grants can explicitly allow one further destination. The receipt pins both the grant and the delivered asset revision. */
export async function onwardPermit(tx: TransferDB, p: Problem, actorId: number, profile: string, targetKey: string,
  options: { mode: string; expiresAt?: Date; parentId?: string | null; lockParent?: boolean }) {
  if (!p.sourceProblemId) return null
  const receipt = await tx.problemTransfer.findUnique({ where: { targetProblemId: p.id } })
  if (!receipt || receipt.status !== 'COMPLETED' || receipt.sourceProblemId !== p.sourceProblemId || receipt.targetKey !== p.libraryKey
      || receipt.deliveredAssetRevision !== p.assetRevision || !receipt.exportGrantId
      || (options.parentId !== undefined && options.parentId !== receipt.exportGrantId)) return null
  if (options.lockParent) await lockExportGrantChain(tx, receipt.exportGrantId)
  const parent = await tx.problemAssetExportGrant.findUnique({ where: { id: receipt.exportGrantId } })
  const now = new Date()
  if (!parent || parent.parentGrantId || !parent.reviewedBy || parent.revokedAt || parent.expiresAt <= now || !parent.onwardExpiresAt
      || parent.onwardExpiresAt <= now || (options.expiresAt && options.expiresAt > parent.onwardExpiresAt)
      || parent.problemId !== receipt.sourceProblemId || parent.targetKey !== receipt.targetKey || parent.actorUserId !== receipt.actorUserId
      || parent.profile !== receipt.profile || parent.mode !== receipt.mode || parent.assetRevision !== receipt.sourceAssetRevision
      || parent.contentDigest !== (receipt.manifest as {rightsDigest?: string} | null)?.rightsDigest
      || parent.onwardActorUserId !== actorId || parent.onwardTargetKey !== targetKey
      || parent.onwardProfile !== profile || parent.onwardMode !== options.mode) return null
  const origin = await tx.problem.findUnique({ where: { id: parent.problemId } })
  if (!origin || !await controlsLibrary(tx, 'platform', parent.reviewedBy, null, null, 'release')
      || !await controlsLibrary(tx, scopeOf(origin), parent.grantedBy, origin.organizationId, origin.personalOwnerUserId, 'release')) return null
  return parent
}

export async function sourceAuthorized(
  tx: TransferDB,
  p: Problem,
  actorId: number,
  profile: string,
  targetKey: string,
  mode: string,
  contentDigest?: string,
  grantId?: string,
): Promise<string | false> {
  if (!(await activeRole(tx, actorId)) || p.status === 'archived' || p.targetPendingTransferId || p.migratedToProblemId)
    return false
  const control = await controlsLibrary(tx, scopeOf(p), actorId, p.organizationId, p.personalOwnerUserId, 'release')
  if (mode === 'MOVE' && !control) return false
  // 题库管理权与内容、数据、程序的再分发权分开校验。
  const grants = await tx.problemAssetExportGrant.findMany({
    where: {
      ...(grantId ? { id: grantId } : {}),
      problemId: p.id,
      actorUserId: actorId,
      targetKey,
      profile,
      mode,
      assetRevision: p.assetRevision,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      contentDigest: contentDigest ?? { not: null },
      rightsBasis: { not: null },
      rightsEvidence: { not: null },
    },
    select: { id: true, grantedBy: true, reviewedBy: true, parentGrantId: true, expiresAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  for (const g of grants) {
    if (p.sourceProblemId && (!g.parentGrantId || !await onwardPermit(tx,p,actorId,profile,targetKey,{mode,expiresAt:g.expiresAt,parentId:g.parentGrantId}))) continue
    if (!p.sourceProblemId && g.parentGrantId) continue
    if (!g.reviewedBy || !(await controlsLibrary(tx, 'platform', g.reviewedBy, null, null, 'release'))) continue
    if (await controlsLibrary(tx, scopeOf(p), g.grantedBy, p.organizationId, p.personalOwnerUserId, 'release')) return g.id
  }
  return false
}
export async function assertDiscovery(
  tx: TransferDB,
  user: JwtPayload,
  p: Problem | null,
  targetKey: string,
  mode: string,
  profile: string,
) {
  if (!p || p.targetPendingTransferId || p.migratedToProblemId || p.status === 'archived')
    return reject('TRANSFER_SOURCE_NOT_FOUND', '未找到可用的来源题', 404)
  if (
    p.organizationId &&
    user.organizationId !== p.organizationId &&
    !(await sourceAuthorized(tx, p, user.userId, profile, targetKey, mode))
  )
    return reject('TRANSFER_SOURCE_NOT_FOUND', '未找到可用的来源题', 404)
  if (!canViewProblem(user, p) && !(await sourceAuthorized(tx, p, user.userId, profile, targetKey, mode)))
    return reject('TRANSFER_SOURCE_NOT_FOUND', '未找到可用的来源题', 404)
  if (p.transferWriteFence) reject('TRANSFER_SOURCE_BUSY', '来源题正在办理迁移')
  return p
}
export async function recipientAllowed(
  tx: TransferDB,
  t: Pick<ProblemTransfer, 'targetScope' | 'targetOrganizationId' | 'targetUserId'>,
  id: number,
) {
  return controlsLibrary(tx, t.targetScope, id, t.targetOrganizationId, t.targetUserId, 'receive')
}
export async function platformApprovalNeeded(t: Pick<ProblemTransfer, 'sourceScope' | 'mode'>) {
  return t.mode === 'MOVE' && t.sourceScope === 'platform'
}
export async function actionsFor(tx: TransferDB, user: JwtPayload, t: ProblemTransfer): Promise<ProblemTransferAction[]> {
  if (['COMPLETED', 'CANCELLED'].includes(t.status)) return []
  const result: ProblemTransferAction[] = []
  const own = t.actorUserId === user.userId
  const target =
    (t.targetOrganizationId ?? null) === (user.organizationId ?? null) && (await recipientAllowed(tx, t, user.userId))
  const platform = !user.organizationId && isPlatformManager((await activeRole(tx, user.userId)) ?? '')
  if (own) result.push('cancel')
  if (t.status === 'AWAITING_APPROVAL') {
    if (target && !t.acceptedBy) result.push('accept')
    if (platform && user.userId !== t.actorUserId && !t.approvedBy && (await platformApprovalNeeded(t))) result.push('approve')
  }
  if (
    (t.status === 'RETRYABLE_FAILED' && (own || target)) ||
    (t.status === 'WAITING_TARGET_ACTION' && t.stage === 'PROGRAM_REVIEW' && target)
  )
    result.push('retry')
  const commitStage = t.status === 'AWAITING_COMMIT' || (t.status === 'WAITING_TARGET_ACTION' && t.stage === 'VERIFY')
  if (commitStage && t.targetScope === 'platform' && platform && t.platformAdmissionId && t.targetProblemId) {
    const admission = await tx.platformProblemAdmission.findFirst({
      where: { id: t.platformAdmissionId, status: 'APPROVED', approvedProblemId: t.targetProblemId },
      select: { id: true },
    })
    if (admission) result.push('commit')
  } else if (commitStage && t.targetScope !== 'platform' && (own || target)) result.push('commit')
  return result
}
