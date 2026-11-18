import crypto from 'node:crypto'
import { Prisma, type ProblemTransfer } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import type { ProblemTransferCreate, ProblemTransferIntent, ProblemTransferAction } from '@oi-manager/contracts'
import { transferSpaceEstimate } from './problem-transfer-manifest'
import { prisma } from '../../prisma'
import { hashQualityEvidence } from './problem.quality-hash'
import {
  captureTransferManifest,
  hashBytes,
  jsonValue,
  readSource,
  reject,
  scopeOf,
  type FrozenEntry,
  type TransferManifest,
} from './problem-transfer-manifest'
import {
  actionsFor,
  assertDiscovery,
  lockExportGrantChain,
  controlsLibrary,
  destination,
  recipientAllowed,
  sourceAuthorized,
  platformApprovalNeeded,
  transferRolloutBlock,
  type TransferDB,
} from './problem-transfer-policy'
import { transferCapacity } from './problem-library-quota'
import {
  assertTransferCommitSafe,
  assertTransferSourceUnused,
  TransferDependencyError,
  lockTransferProblems,
} from './problem-transfer-guards'
import { assertPlatformPublication } from './problem-platform-qualification.service'
import { transferProofHome } from './problem-platform-data-policy.service'
import { getSlotJudgeReadiness } from './problem.judge-readiness.service'
import { putReferencedBlob, releaseBlobReferences } from '../storage/content-blob.service'
import { getTestdataBlobStore } from '../storage/blob-store'

export async function lockTransfer(tx: TransferDB, id: string) {
  await tx.$queryRaw`SELECT id FROM "ProblemTransfer" WHERE id=${id} FOR UPDATE`
  const row = await tx.problemTransfer.findUnique({ where: { id } })
  if (!row) reject('TRANSFER_NOT_FOUND', '未找到该转移任务', 404)
  return row
}
export async function advance(
  tx: TransferDB,
  t: ProblemTransfer,
  action: string,
  actor: number | null,
  data: Prisma.ProblemTransferUncheckedUpdateInput,
) {
  const next = await tx.problemTransfer.update({
    where: { id: t.id, revision: t.revision },
    data: { ...data, revision: { increment: 1 } },
  })
  await tx.problemTransferEvent.create({ data: { transferId: t.id, revision: next.revision, action, actorUserId: actor } })
  return next
}
async function accessWhere(user: JwtPayload): Promise<Prisma.ProblemTransferWhereInput> {
  const org = user.organizationId ?? null
  const or: Prisma.ProblemTransferWhereInput[] = [
    {
      actorUserId: user.userId,
      ...(org
        ? { OR: [{ sourceKey: 'organization:' + org }, { targetOrganizationId: org }] }
        : { sourceScope: { not: 'organization' } }),
    },
  ]
  if (!org) or.push({ targetUserId: user.userId })
  if (org && (await controlsLibrary(prisma, 'organization', user.userId, org, null, 'receive')))
    or.push({ targetOrganizationId: org })
  if (!org && (await controlsLibrary(prisma, 'platform', user.userId, null, null, 'release')))
    or.push({ targetScope: 'platform' }, { sourceScope: 'platform', mode: 'MOVE' })
  return { OR: or }
}
async function view(user: JwtPayload, t: ProblemTransfer) {
  const { id, sourceProblemId, sourceTitle, targetScope, mode, profile, status, revision, issue, createdAt, updatedAt } = t
  const maySeeTarget =
    (t.status === 'COMPLETED' && (t.targetScope === 'platform' || (await recipientAllowed(prisma, t, user.userId)))) ||
    (t.status === 'WAITING_TARGET_ACTION' &&
      (t.targetOrganizationId ?? null) === (user.organizationId ?? null) &&
      (await recipientAllowed(prisma, t, user.userId)))
  return {
    id,
    sourceProblemId,
    sourceTitle,
    exportGrantId: t.exportGrantId,
    targetProblemId: maySeeTarget ? t.targetProblemId : null,
    targetOrganizationId: maySeeTarget ? t.targetOrganizationId : null,
    targetScope,
    mode,
    profile,
    status,
    revision,
    allowedActions: await actionsFor(prisma, user, t),
    issue,
    platformAdmissionId: t.platformAdmissionId,
    createdAt,
    updatedAt,
  }
}
export async function transferDetail(user: JwtPayload, id: string, byRequest = false) {
  const row = await prisma.problemTransfer.findFirst({
    where: { AND: [await accessWhere(user), byRequest ? { clientRequestId: id, actorUserId: user.userId } : { id }] },
  })
  if (!row) reject('TRANSFER_NOT_FOUND', '未找到该转移任务', 404)
  return view(user, row)
}
export async function listTransfers(
  user: JwtPayload,
  page: number,
  pageSize: number,
  queue?: 'accept' | 'approve' | 'failed',
) {
  const where: Prisma.ProblemTransferWhereInput = { AND: [await accessWhere(user)] }
  if (queue === 'failed') where.status = 'RETRYABLE_FAILED'
  if (queue === 'accept') {
    where.status = 'AWAITING_APPROVAL'
    where.acceptedBy = null
    if (user.organizationId)
      where.targetOrganizationId = (await controlsLibrary(
        prisma,
        'organization',
        user.userId,
        user.organizationId,
        null,
        'receive',
      ))
        ? user.organizationId
        : -1
    else
      where.OR = [
        { targetUserId: user.userId },
        ...((await controlsLibrary(prisma, 'platform', user.userId, null, null, 'receive'))
          ? [{ targetScope: 'platform' }]
          : []),
      ]
  }
  if (queue === 'approve') {
    if (user.organizationId || !(await controlsLibrary(prisma, 'platform', user.userId, null, null, 'release')))
      return { items: [], total: 0, page, pageSize }
    Object.assign(where, {
      status: 'AWAITING_APPROVAL',
      sourceScope: 'platform',
      mode: 'MOVE',
      approvedBy: null,
      actorUserId: { not: user.userId },
    })
  }
  const [rows, total] = await prisma.$transaction([
    prisma.problemTransfer.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.problemTransfer.count({ where }),
  ])
  return { items: await Promise.all(rows.map((t) => view(user, t))), total, page, pageSize }
}
async function plan(user: JwtPayload, i: ProblemTransferIntent) {
  const dest = destination(i, user.userId)
  const p = await assertDiscovery(
    prisma,
    user,
    await prisma.problem.findUnique({ where: { id: i.sourceProblemId } }),
    dest.targetKey,
    i.mode,
    i.profile,
  )
  const blockers: string[] = []
  const rollout = transferRolloutBlock(i.mode, scopeOf(p), i.targetScope)
  if (rollout) blockers.push(rollout)
  if (i.mode === 'MOVE' && i.profile !== 'AUTHORING_FULL') blockers.push('迁移需要完整创作资产')
  const ownCopy =
    i.mode === 'COPY' && i.targetScope === 'personal' && dest.targetUserId === user.userId && p.libraryKey === dest.targetKey
  if (dest.targetKey === p.libraryKey && !ownCopy) blockers.push('请选择与来源不同的题库')
  if (!(await sourceAuthorized(prisma, p, user.userId, i.profile, dest.targetKey, i.mode, undefined, i.exportGrantId)))
    blockers.push('来源题缺少当前范围的导出授权')
  if (
    !ownCopy &&
    !blockers.length &&
    (user.organizationId ?? null) === dest.targetOrganizationId &&
    (await recipientAllowed(prisma, { ...dest, targetScope: i.targetScope }, user.userId))
  ) {
    const collision = await prisma.problem.findFirst({
      where: {
        libraryKey: dest.targetKey,
        platform: { equals: p.platform, mode: 'insensitive' },
        problemId: { equals: p.problemId, mode: 'insensitive' },
      },
      select: { id: true },
    })
    if (collision) blockers.push('目标题库已占用该题号')
  }
  if (!blockers.length && i.mode === 'MOVE') {
    try {
      await assertTransferSourceUnused(prisma, p)
    } catch (error) {
      if (!(error instanceof TransferDependencyError)) throw error
      blockers.push(error.message)
    }
  }
  const frozen = blockers.length ? null : await captureTransferManifest(p, i.profile)
  const grantId =
    frozen &&
    (await sourceAuthorized(prisma, p, user.userId, i.profile, dest.targetKey, i.mode, frozen.manifestHash, i.exportGrantId))
  if (frozen && !grantId) blockers.push('授权对应的资产清单已变化')
  const digest = hashQualityEvidence({
    intent: { ...dest, mode: i.mode, profile: i.profile, sourceProblemId: p.id },
    hash: frozen?.manifestHash ?? null,
    grantId,
  })
  return { dest, p, frozen, digest, grantId, blockers: [...blockers, ...(frozen?.blockers || [])] }
}
export async function previewTransfer(user: JwtPayload, i: ProblemTransferIntent) {
  const p = await plan(user, i)
  const space = p.frozen ? transferSpaceEstimate(p.frozen) : null
  if (space && p.dest.targetUserId === user.userId) {
    const [usage, count] = await Promise.all([
      prisma.personalLibraryUsage.findUnique({ where: { userId: user.userId } }),
      prisma.problem.count({ where: { personalOwnerUserId: user.userId } }),
    ])
    if (
      count >= 20 ||
      Number((usage?.usedBytes ?? 0n) + (usage?.reservedBytes ?? 0n)) + space.targetBytes > 256 * 1024 * 1024
    ) {
      p.blockers.push('个人题库剩余题数或存储额度不足')
    }
  }
  return { allowed: !p.blockers.length, blockers: p.blockers, manifestHash: p.digest, sourceTitle: p.p.title, space }
}
/** 接收前的冻结数据计入申请人的暂存额度。 */
async function reserveStaging(tx: TransferDB, actorUserId: number, bytes: number) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('problem-transfer-staging',0)) IS NULL AS locked`
  const [actor, total] = await Promise.all([
    tx.problemTransfer.aggregate({ where: { actorUserId, stagingBytes: { gt: 0 } }, _sum: { stagingBytes: true } }),
    tx.problemTransfer.aggregate({ where: { stagingBytes: { gt: 0 } }, _sum: { stagingBytes: true } }),
  ])
  const requested = BigInt(bytes)
  if (
    (actor._sum.stagingBytes ?? 0n) + requested >
    BigInt(transferCapacity('OI_TRANSFER_ACCOUNT_STAGING_MIB', 520)) * 1024n * 1024n
  )
    reject('TRANSFER_STAGING_QUOTA', '当前账号的转移暂存空间不足，请先完成或取消其他任务')
  if (
    (total._sum.stagingBytes ?? 0n) + requested >
    BigInt(transferCapacity('OI_TRANSFER_TOTAL_STAGING_MIB', 8192)) * 1024n * 1024n
  )
    reject('TRANSFER_STAGING_FULL', '转移暂存空间已满，请稍后重试')
  return requested
}

export async function createTransfer(user: JwtPayload, i: ProblemTransferCreate) {
  const fingerprint = hashQualityEvidence(i)
  const duplicate = await prisma.problemTransfer.findUnique({
    where: { actorUserId_clientRequestId: { actorUserId: user.userId, clientRequestId: i.clientRequestId } },
  })
  if (duplicate) {
    if (duplicate.requestFingerprint !== fingerprint) reject('TRANSFER_REQUEST_CONFLICT', '本次请求编号已用于另一项操作')
    return transferDetail(user, duplicate.id)
  }
  const { dest, p, frozen, digest, blockers, grantId } = await plan(user, i)
  if (blockers.length || !frozen || !grantId) reject('TRANSFER_BLOCKED', blockers[0] || '尚不能转移此题')
  if (i.manifestHash !== digest) reject('TRANSFER_PREVIEW_STALE', '预检内容已变化，请重新确认')
  const id = crypto.randomUUID()
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'transfer-request:' + user.userId + ':' + i.clientRequestId},0)) IS NULL AS locked`
    const old = await tx.problemTransfer.findUnique({
      where: { actorUserId_clientRequestId: { actorUserId: user.userId, clientRequestId: i.clientRequestId } },
    })
    if (old) {
      if (old.requestFingerprint !== fingerprint) reject('TRANSFER_REQUEST_CONFLICT', '请求编号冲突')
      return old
    }
    await lockTransferProblems(tx, [p.id])
    await lockExportGrantChain(tx, grantId)
    const source = await tx.problem.findUniqueOrThrow({ where: { id: p.id } })
    if (
      source.assetRevision !== p.assetRevision ||
      source.permissionRevision !== p.permissionRevision ||
      source.transferWriteFence ||
      !(await sourceAuthorized(tx, source, user.userId, i.profile, dest.targetKey, i.mode, frozen.manifestHash, grantId))
    )
      reject('TRANSFER_PREVIEW_STALE', '来源题或授权已变化，请重新预检')
    const needsIncoming =
      i.targetScope === 'platform' || !(await recipientAllowed(tx, { ...dest, targetScope: i.targetScope }, user.userId))
    if (
      (dest.targetUserId && !(await tx.user.count({ where: { id: dest.targetUserId, status: 'active' } }))) ||
      (dest.targetOrganizationId &&
        !(await tx.organization.count({ where: { id: dest.targetOrganizationId, status: 'active' } })))
    )
      reject('TRANSFER_DESTINATION_INVALID', '接收方无效', 400)
    const stagingBytes = await reserveStaging(tx, user.userId, transferSpaceEstimate(frozen).stagingBytes)
    const t = await tx.problemTransfer.create({
      data: {
        id,
        exportGrantId: grantId,
        stagingBytes,
        actorUserId: user.userId,
        clientRequestId: i.clientRequestId,
        requestFingerprint: fingerprint,
        sourceProblemId: p.id,
        sourceTitle: p.title,
        sourceScope: scopeOf(p),
        sourceKey: p.libraryKey,
        sourceAssetRevision: p.assetRevision,
        sourcePermissionRevision: p.permissionRevision,
        ...dest,
        targetScope: i.targetScope,
        mode: i.mode,
        profile: i.profile,
        status: 'QUEUED',
        stage: 'FREEZE',
        manifestHash: digest,
        manifest: jsonValue({ ...frozen.manifest, rightsDigest: frozen.manifestHash }),
        acceptedBy: needsIncoming ? null : user.userId,
      },
    })
    if (frozen.entries.length)
      await tx.problemTransferAsset.createMany({
        data: frozen.entries.map((e) => ({
          transferId: id,
          logicalKey: e.key,
          digest: e.digest,
          size: e.size,
          locator: jsonValue(e.locator),
        })),
      })
    await tx.problemTransferEvent.create({
      data: { transferId: id, revision: 1, action: 'create', actorUserId: user.userId },
    })
    return t
  })
  return view(user, row)
}
export async function executionPermission(tx: TransferDB, t: ProblemTransfer) {
  const rollout = transferRolloutBlock(t.mode, t.sourceScope, t.targetScope)
  if (rollout) reject('TRANSFER_PAUSED', rollout)
  const p = await tx.problem.findUniqueOrThrow({ where: { id: t.sourceProblemId } })
  const digest = (t.manifest as { rightsDigest?: string })?.rightsDigest
  if (
    !digest ||
    !t.exportGrantId ||
    p.permissionRevision !== t.sourcePermissionRevision ||
    !(await sourceAuthorized(
      tx,
      { ...p, assetRevision: t.sourceAssetRevision },
      t.actorUserId,
      t.profile,
      t.targetKey,
      t.mode,
      digest,
      t.exportGrantId,
    ))
  )
    reject('TRANSFER_PERMISSION_CHANGED', '来源授权已失效')
  if (t.mode === 'MOVE' && p.assetRevision !== t.sourceAssetRevision)
    reject('TRANSFER_SOURCE_CHANGED', '来源资产已变化，请重新预检并确认迁移')
  if (t.acceptedBy && !(await recipientAllowed(tx, t, t.acceptedBy))) reject('TRANSFER_RECEIVER_CHANGED', '接收方权限已变化')
  if (
    t.approvedBy &&
    (!(await controlsLibrary(tx, 'platform', t.approvedBy, null, null, 'release')) || t.approvedBy === t.actorUserId)
  )
    reject('TRANSFER_APPROVAL_INVALID', '平台迁出审批已失效')
  return p
}
export async function freezeTransferAssets(t: ProblemTransfer, check: () => Promise<void>) {
  const rows = await prisma.problemTransferAsset.findMany({ where: { transferId: t.id }, orderBy: { id: 'asc' } })
  for (const r of rows) {
    await check()
    const existing = await prisma.blobReference.findUnique({
      where: { ownerType_ownerId_role: { ownerType: 'problem_transfer', ownerId: t.id, role: r.logicalKey } },
      include: { Blob: true },
    })
    if (existing?.Blob.sha256 === r.digest) continue
    const entry: FrozenEntry = {
      key: r.logicalKey,
      digest: r.digest,
      size: Number(r.size),
      locator: r.locator as unknown as FrozenEntry['locator'],
    }
    const bytes = await readSource(entry)
    await check()
    await putReferencedBlob({ content: bytes, ownerType: 'problem_transfer', ownerId: t.id, role: r.logicalKey })
  }
}
export async function frozenBytes(id: string, key: string, digest: string, size: number) {
  const ref = await prisma.blobReference.findUnique({
    where: { ownerType_ownerId_role: { ownerType: 'problem_transfer', ownerId: id, role: key } },
    include: { Blob: true },
  })
  if (!ref || ref.Blob.sha256 !== digest || Number(ref.Blob.size) !== size)
    reject('TRANSFER_SNAPSHOT_MISSING', '冻结快照缺少已确认的资产')
  const bytes = await getTestdataBlobStore().get(ref.Blob.storageKey, {
    maxBytes: size,
    signal: AbortSignal.timeout(60_000),
  })
  if (bytes.length !== size || hashBytes(bytes) !== digest) reject('TRANSFER_SNAPSHOT_CORRUPT', '冻结资产校验失败')
  return bytes
}
export async function actOnTransfer(user: JwtPayload, id: string, action: ProblemTransferAction, expectedRevision: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyTransferAction(user, id, action, expectedRevision)
    } catch (error) {
      // 序列化竞争后从头核验版本、执行凭证、许可和接收资格。
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034' || attempt >= 3) throw error
    }
  }
}

export async function cancelUncommittedTransfer(
  tx: TransferDB,
  t: ProblemTransfer,
  reason: 'cancel' | 'grant_expired',
  actor: number | null,
) {
  if (t.status === 'COMPLETED' || t.status === 'CANCELLED') reject('TRANSFER_TERMINAL', '任务已经结束')
  await tx.problem.updateMany({
    where: { id: t.sourceProblemId, transferWriteFence: t.id },
    data: { transferWriteFence: null },
  })
  if (t.platformAdmissionId)
    await tx.platformProblemAdmission.updateMany({
      where: { id: t.platformAdmissionId, status: { notIn: ['REJECTED', 'WITHDRAWN', 'APPROVED'] } },
      data: { status: 'WITHDRAWN', revision: { increment: 1 } },
    })
  if (t.targetProblemId)
    await tx.problem.updateMany({
      where: { id: t.targetProblemId, targetPendingTransferId: t.id },
      data: { status: 'archived', transferReservedBytes: 0, problemId: 'withdrawn-' + t.id },
    })
  return advance(tx, t, reason, actor, {
    status: 'CANCELLED',
    stage: 'CLEANUP',
    leaseExpiresAt: null,
    issue: null,
  })
}

async function applyTransferAction(user: JwtPayload, id: string, action: ProblemTransferAction, expectedRevision: number) {
  const row = await prisma.problemTransfer.findFirst({ where: { AND: [{ id }, await accessWhere(user)] } })
  if (!row) reject('TRANSFER_NOT_FOUND', '未找到该转移任务', 404)
  if (action === 'commit' && row.status === 'COMPLETED') return view(user, row)
  if (!(await actionsFor(prisma, user, row)).includes(action))
    reject('TRANSFER_ACTION_FORBIDDEN', '当前身份或任务状态不允许此操作', 403)
  // 先读取物理结果，再由最终事务比较版本；耗时读取不占事务连接。
  const manifest = row.manifest as unknown as TransferManifest
  let targetRevision: number | undefined
  let verifiedHome: Awaited<ReturnType<typeof transferProofHome>> = null
  if (action === 'commit' && row.targetProblemId) {
    await executionPermission(prisma, row)
    const target = await prisma.problem.findUniqueOrThrow({ where: { id: row.targetProblemId } })
    targetRevision = target.assetRevision
    const { verifyTransferTarget } = await import('./problem-transfer-delivery')
    await verifyTransferTarget(row, manifest)
    const { transferTargetExecution } = await import('./problem-platform-data-policy.service')
    if (manifest.slots.length) verifiedHome = await transferProofHome(target.id)
    for (const slot of manifest.slots)
      if ((await transferTargetExecution(target.id, slot.slot, row.id, true)) !== 'passed')
        reject('TRANSFER_TARGET_PROOF_REQUIRED', '目标环境运行凭证已变化，请重新验证')
    if (row.targetScope === 'platform' && !(await getSlotJudgeReadiness(target.id)).ready)
      reject('TRANSFER_PLATFORM_NOT_READY', '候选题尚未完成平台评测验证')
  }
  const next = await prisma.$transaction(
    async (tx) => {
      const [lease] = await tx.$queryRaw<
        Array<{ available: boolean }>
      >`SELECT pg_try_advisory_xact_lock(hashtextextended(${'problem-transfer-worker:' + id},0)) AS available`
      if (!lease.available) reject('TRANSFER_BUSY', '当前步骤正在收尾，请稍后再试')
      const t = await lockTransfer(tx, id)
      if (t.status === 'COMPLETED' && action === 'commit') return t
      if (t.revision !== expectedRevision) reject('TRANSFER_STALE', '任务已更新，请刷新')
      if (!(await actionsFor(tx, user, t)).includes(action))
        reject('TRANSFER_ACTION_FORBIDDEN', '当前身份无权执行此操作', 403)
      if (action === 'cancel') {
        if (t.status === 'RUNNING' && t.leaseExpiresAt && t.leaseExpiresAt > new Date())
          reject('TRANSFER_BUSY', '当前步骤正在收尾，请稍后取消')
        return cancelUncommittedTransfer(tx, t, 'cancel', user.userId)
      }
      await executionPermission(tx, t)
      if (action === 'approve' || action === 'accept') {
        const acceptedBy = action === 'accept' ? user.userId : t.acceptedBy
        const approvedBy = action === 'approve' ? user.userId : t.approvedBy
        const queued = acceptedBy && (!(await platformApprovalNeeded(t)) || approvedBy)
        return advance(tx, t, action, user.userId, {
          acceptedBy,
          approvedBy,
          status: queued ? 'QUEUED' : 'AWAITING_APPROVAL',
          issue: null,
        })
      }
      if (action === 'retry')
        return advance(tx, t, action, user.userId, { status: 'QUEUED', issue: null, leaseExpiresAt: null })
      if (!t.acceptedBy || ((await platformApprovalNeeded(t)) && !t.approvedBy) || !t.targetProblemId)
        reject('TRANSFER_NOT_ACCEPTED', '尚未完成接收或审批')
      await lockTransferProblems(tx, [t.sourceProblemId, t.targetProblemId])
      if (t.exportGrantId) await lockExportGrantChain(tx, t.exportGrantId)
      await executionPermission(tx, t)
      const target = await tx.problem.findUniqueOrThrow({ where: { id: t.targetProblemId } })
      if (verifiedHome && hashQualityEvidence(await transferProofHome(target.id, tx, true)) !== hashQualityEvidence(verifiedHome))
        reject('TRANSFER_TARGET_PROOF_REQUIRED', '目标固定评测节点或数据卷已变化，请重新验证')
      if (target.targetPendingTransferId !== t.id || target.assetRevision !== targetRevision)
        reject('TRANSFER_TARGET_CHANGED', '目标资产已发生变化，请重新验证')
      if (t.targetScope === 'platform') {
        const adm =
          t.platformAdmissionId && (await tx.platformProblemAdmission.findUnique({ where: { id: t.platformAdmissionId } }))
        if (!adm || adm.status !== 'APPROVED' || adm.approvedProblemId !== target.id)
          reject('TRANSFER_PLATFORM_PENDING', '平台收录尚未批准')
        await assertPlatformPublication(tx, target.id)
      }
      if (t.mode === 'MOVE') {
        await tx.problem.update({ where: { id: t.sourceProblemId }, data: { transferWriteFence: t.id } })
        await assertTransferCommitSafe(tx, t.sourceProblemId, target.id, t.id)
        await tx.problem.update({
          where: { id: t.sourceProblemId },
          data: { status: 'archived', migratedToProblemId: target.id, transferWriteFence: null },
        })
      }
      const active =
        t.targetScope === 'platform' ||
        (t.profile !== 'CONTENT_ONLY' &&
          manifest.slots.length > 0 &&
          ['active', 'published'].includes(manifest.sourceStatus))
      await tx.problem.update({
        where: { id: target.id },
        data: {
          targetPendingTransferId: null,
          transferReservedBytes: 0,
          status: active ? (t.targetScope === 'personal' ? 'active' : 'published') : 'draft',
          publishedAt: active ? new Date() : null,
          ...(t.targetScope === 'platform' ? { visibility: 'public' } : {}),
        },
      })
      return advance(tx, t, 'commit', user.userId, {
        status: 'COMPLETED',
        stage: 'RELEASE_SNAPSHOT',
        issue: null,
        committedAt: new Date(),
      })
    },
    { isolationLevel: 'Serializable', timeout: 20000 },
  )
  return view(user, next)
}
export { releaseBlobReferences }
