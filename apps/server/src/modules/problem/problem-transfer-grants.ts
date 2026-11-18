import crypto from 'node:crypto'
import type { JwtPayload } from '@oi-manager/shared'
import type { TransferGrantInput } from '@oi-manager/contracts'
import type { z } from 'zod'
import { prisma } from '../../prisma'
import { captureTransferManifest, reject, scopeOf } from './problem-transfer-manifest'
import { controlsLibrary, destination, onwardPermit } from './problem-transfer-policy'
import { lockTransferProblems } from './problem-transfer-guards'

export async function listExportGrants(user: JwtPayload, problemId: number) {
  const p = await prisma.problem.findUnique({ where: { id: problemId } })
  if (!p) reject('EXPORT_GRANT_MISSING', '未找到授权', 404)
  const canReview = !user.organizationId && (await controlsLibrary(prisma, 'platform', user.userId, null, null, 'release'))
  const canRequest =
    (p.organizationId ?? null) === (user.organizationId ?? null) &&
    (await controlsLibrary(prisma, scopeOf(p), user.userId, p.organizationId, p.personalOwnerUserId, 'release'))
  if (!canReview && !canRequest) reject('EXPORT_GRANT_MISSING', '未找到授权', 404)
  const rows = await prisma.problemAssetExportGrant.findMany({
    where: { problemId },
    take: 100,
    orderBy: { createdAt: 'desc' },
  })
  if (!canRequest && !rows.length) reject('EXPORT_GRANT_MISSING', '未找到授权', 404)
  return {
    assetRevision: p.assetRevision,
    canRequest,
    canGrantOnward: canRequest && !p.sourceProblemId,
    canReview,
    items: rows.map(
      ({
        id,
        actorUserId,
        grantedBy,
        mode,
        profile,
        targetKey,
        assetRevision,
        revokedAt,
        rightsBasis,
        rightsEvidence,
        contentDigest,
        reviewedBy,
        expiresAt,
        parentGrantId,
        onwardActorUserId,
        onwardTargetKey,
        onwardProfile,
        onwardMode,
        onwardExpiresAt,
      }) => ({
        id,
        actorUserId,
        grantedBy,
        mode,
        profile,
        targetKey,
        assetRevision,
        rightsBasis,
        rightsEvidence,
        contentDigest,
        expiresAt,
        parentGrantId,
        onward:
          onwardActorUserId && onwardTargetKey && onwardProfile && onwardMode && onwardExpiresAt
            ? {
                actorUserId: onwardActorUserId,
                targetScope: onwardTargetKey.split(':')[0],
                ...(onwardTargetKey.startsWith('personal:') ? { targetUserId: Number(onwardTargetKey.slice(9)) } : {}),
                ...(onwardTargetKey.startsWith('organization:')
                  ? { targetOrganizationId: Number(onwardTargetKey.slice(13)) }
                  : {}),
                mode: onwardMode,
                profile: onwardProfile,
                expiresAt: onwardExpiresAt.toISOString(),
              }
            : null,
        status: revokedAt ? 'revoked' : expiresAt <= new Date() ? 'expired' : reviewedBy ? 'active' : 'pending_review',
      }),
    ),
  }
}

export async function requestExportGrant(user: JwtPayload, problemId: number, input: z.infer<typeof TransferGrantInput>) {
  if (input.mode !== 'COPY' && input.mode !== 'MOVE') reject('EXPORT_GRANT_MODE_INVALID', '请选择复制或迁移用途', 400)
  if (input.mode === 'MOVE' && input.profile !== 'AUTHORING_FULL') reject('EXPORT_GRANT_MODE_INVALID', '迁移许可必须覆盖完整资产', 400)
  const dest = destination({ ...input, sourceProblemId: problemId }, input.actorUserId)
  const p = await prisma.problem.findUnique({ where: { id: problemId } })
  if (
    !p ||
    p.status === 'archived' ||
    p.targetPendingTransferId ||
    p.migratedToProblemId ||
    p.transferWriteFence ||
    (p.organizationId ?? null) !== (user.organizationId ?? null) ||
    !(await controlsLibrary(prisma, scopeOf(p), user.userId, p.organizationId, p.personalOwnerUserId, 'release'))
  )
    reject('EXPORT_GRANT_FORBIDDEN', '当前身份不能为此题申请导出授权', 403)
  const expiresAt = new Date(input.expiresAt)
  if (expiresAt <= new Date()) reject('EXPORT_GRANT_EXPIRED', '有效期必须晚于当前时间', 400)
  const onward = input.onward
  let onwardKey: string | null = null
  if (onward) {
    if (p.sourceProblemId) reject('REEXPORT_NOT_GRANTED', '下游授权不能继续授予再分发权')
    const until = new Date(onward.expiresAt)
    if (until <= new Date() || until > expiresAt) reject('ONWARD_GRANT_EXPIRY', '再授权期限须在原授权有效期内', 400)
    if (
      (input.profile !== 'AUTHORING_FULL' && input.profile !== onward.profile && onward.profile !== 'CONTENT_ONLY') ||
      (onward.mode === 'MOVE' && onward.profile !== 'AUTHORING_FULL')
    )
      reject('ONWARD_GRANT_SCOPE', '再授权范围超过本次交付范围', 400)
    if (onward.targetScope === 'personal' && !onward.targetUserId)
      reject('ONWARD_GRANT_SCOPE', '请指定再授权的最终接收人', 400)
    onwardKey = destination({ ...onward, sourceProblemId: problemId }, onward.actorUserId).targetKey
    if (onwardKey === dest.targetKey) reject('ONWARD_GRANT_SCOPE', '再授权需指定不同的最终接收库', 400)
  }
  if (
    p.sourceProblemId &&
    !(await onwardPermit(prisma, p, input.actorUserId, input.profile, dest.targetKey, { mode: input.mode, expiresAt }))
  ) {
    reject('REEXPORT_NOT_GRANTED', '原交付未授予本次再导出，或已超出授权范围、有效期或冻结版本')
  }
  const capture = await captureTransferManifest(p, input.profile)
  if (capture.blockers.length) reject('EXPORT_INCOMPLETE_MANIFEST', capture.blockers[0])
  return prisma.$transaction(async (tx) => {
    await lockTransferProblems(tx, [problemId])
    const current = await tx.problem.findUniqueOrThrow({ where: { id: problemId } })
    if (
      input.expectedAssetRevision !== p.assetRevision ||
      current.assetRevision !== p.assetRevision ||
      current.permissionRevision !== p.permissionRevision
    )
      reject('TRANSFER_PREVIEW_STALE', '资产版本已更新')
    if (
      !(await controlsLibrary(
        tx,
        scopeOf(current),
        user.userId,
        current.organizationId,
        current.personalOwnerUserId,
        'release',
      ))
    )
      reject('EXPORT_GRANT_FORBIDDEN', '当前身份不能为此题申请导出授权', 403)
    if (!(await tx.user.count({ where: { id: input.actorUserId, status: 'active' } })))
      reject('EXPORT_GRANT_BENEFICIARY', '授权对象无效', 400)
    if (
      onward &&
      (!(await tx.user.count({ where: { id: onward.actorUserId, status: 'active' } })) ||
        (onward.targetUserId && !(await tx.user.count({ where: { id: onward.targetUserId, status: 'active' } }))) ||
        (onward.targetOrganizationId &&
          !(await tx.organization.count({ where: { id: onward.targetOrganizationId, status: 'active' } }))))
    ) {
      reject('EXPORT_GRANT_BENEFICIARY', '再授权执行人或最终接收库无效', 400)
    }
    const parent = current.sourceProblemId
      ? await onwardPermit(tx, current, input.actorUserId, input.profile, dest.targetKey, { mode: input.mode, expiresAt, lockParent: true })
      : null
    if (current.sourceProblemId && !parent)
      reject('REEXPORT_NOT_GRANTED', '原交付未授予本次再导出，或已超出授权范围、有效期或冻结版本')
    const grant = await tx.problemAssetExportGrant.create({
      data: {
        id: crypto.randomUUID(),
        problemId,
        actorUserId: input.actorUserId,
        grantedBy: user.userId,
        targetKey: dest.targetKey,
        mode: input.mode,
        profile: input.profile,
        assetRevision: p.assetRevision,
        contentDigest: capture.manifestHash,
        rightsEvidence: input.rightsEvidence,
        rightsBasis: input.rightsBasis,
        expiresAt,
        parentGrantId: parent?.id,
        onwardActorUserId: onward?.actorUserId,
        onwardTargetKey: onwardKey,
        onwardMode: onward?.mode,
        onwardProfile: onward?.profile,
        onwardExpiresAt: onward ? new Date(onward.expiresAt) : null,
      },
    })
    await tx.platformAuditLog.create({
      data: {
        action: 'problem_export_grant_requested',
        targetType: 'ProblemAssetExportGrant',
        targetId: grant.id,
        metadata: { actorUserId: user.userId, problemId, assetRevision: p.assetRevision, mode: input.mode, profile: input.profile },
      },
    })
    return { id: grant.id, status: 'pending_review' as const }
  })
}

export async function decideExportGrant(user: JwtPayload, problemId: number, id: string, decision: 'review' | 'revoke') {
  return prisma.$transaction(async (tx) => {
    await lockTransferProblems(tx, [problemId])
    const p = await tx.problem.findUniqueOrThrow({ where: { id: problemId } })
    const platform = !user.organizationId && (await controlsLibrary(tx, 'platform', user.userId, null, null, 'release'))
    const origin =
      (p.organizationId ?? null) === (user.organizationId ?? null) &&
      (await controlsLibrary(tx, scopeOf(p), user.userId, p.organizationId, p.personalOwnerUserId, 'release'))
    if (!platform && (decision === 'review' || !origin)) reject('EXPORT_GRANT_FORBIDDEN', '当前身份无权处理此授权', 403)
    const g = await tx.problemAssetExportGrant.findFirst({ where: { id, problemId } })
    if (!g) reject('EXPORT_GRANT_MISSING', '未找到导出授权', 404)
    if (decision === 'review') {
      if (
        g.grantedBy === user.userId ||
        g.actorUserId === user.userId ||
        g.revokedAt ||
        !g.rightsEvidence ||
        !g.contentDigest ||
        g.expiresAt <= new Date() ||
        g.assetRevision !== p.assetRevision
      )
        reject('EXPORT_GRANT_CANNOT_APPROVE', '需由独立审核人核实当前版本的原始授权材料')
      if (
        p.sourceProblemId &&
        (!g.parentGrantId ||
          !(await onwardPermit(tx, p, g.actorUserId, g.profile, g.targetKey, {
            mode: g.mode,
            expiresAt: g.expiresAt,
            parentId: g.parentGrantId,
            lockParent: true,
          })))
      )
        reject('REEXPORT_NOT_GRANTED', '上游再授权已失效或超出范围')
      await tx.problemAssetExportGrant.update({ where: { id }, data: { reviewedBy: user.userId } })
    } else await tx.problemAssetExportGrant.update({ where: { id }, data: { revokedAt: new Date() } })
    await tx.platformAuditLog.create({
      data: {
        action: 'problem_export_grant_' + decision,
        targetType: 'ProblemAssetExportGrant',
        targetId: id,
        metadata: { actorUserId: user.userId, problemId },
      },
    })
    return { id, status: decision === 'review' ? ('active' as const) : ('revoked' as const) }
  })
}
