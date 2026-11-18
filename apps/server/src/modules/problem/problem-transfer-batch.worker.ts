import { randomUUID } from 'node:crypto'
import type { ProblemTransferBatch, ProblemTransferBatchItem } from '@prisma/client'
import { AccountRoleSchema, TransferPreviewInput } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'
import logger from '../../lib/logger'
import { prisma } from '../../prisma'
import { organizationRoleFromRoleKeys, resolveOrganizationAuthorization } from '../authorization/capabilities'
import { TransferError, reject } from './problem-transfer-manifest'
import { createTransfer, previewTransfer } from './problem-transfer.service'

const leaseMs = 5 * 60 * 1000
type Row = ProblemTransferBatchItem & { batch: ProblemTransferBatch }
async function loadActor(b: ProblemTransferBatch): Promise<JwtPayload> {
  const actor = await prisma.user.findFirst({
    where: { id: b.actorUserId, status: 'active' },
    select: { id: true, username: true, role: true },
  })
  const role = AccountRoleSchema.safeParse(actor?.role)
  if (!actor || !role.success) reject('BATCH_ACTOR_UNAVAILABLE', '操作者账户已不可用', 403)
  const user: JwtPayload = { userId: actor.id, username: actor.username, accountRole: role.data }
  if (b.contextOrganizationId !== null) {
    const auth = await resolveOrganizationAuthorization(actor.id, b.contextOrganizationId)
    const orgRole = auth && organizationRoleFromRoleKeys(auth.roleKeys)
    if (!auth || !orgRole) reject('BATCH_CONTEXT_REVOKED', '已失去当前组织工作区权限', 403)
    Object.assign(user, {
      organizationId: b.contextOrganizationId,
      organizationRole: orgRole,
      organizationMembershipId: auth.membershipId,
      organizationCapabilities: [...auth.capabilities],
    })
  }
  return user
}

async function runItem(row: Row) {
  const { batch } = row
  const now = new Date()
  const token = randomUUID()
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'problem-batch-executor:' + batch.actorUserId},0)) IS NULL AS locked`
    // Across executors and parent batches, only two live preparations per actor.
    if (
      (await tx.problemTransferBatchItem.count({
        where: { batch: { actorUserId: batch.actorUserId }, claimUntil: { gt: now }, claimToken: { not: null } },
      })) >= 2
    )
      return false
    const result = await tx.problemTransferBatchItem.updateMany({
      where: {
        id: row.id,
        status: row.status,
        batch: { cancelledAt: null },
        OR: [{ claimUntil: null }, { claimUntil: { lte: now } }],
      },
      data: { claimToken: token, claimUntil: new Date(Date.now() + leaseMs) },
    })
    return result.count === 1
  })
  if (!claimed) return
  const claim = { id: row.id, claimToken: token, status: row.status }
  const release = { claimToken: null, claimUntil: null }
  try {
    // Crash recovery after creating a child but before storing its ID.
    if (row.status === 'QUEUED') {
      const previous = await prisma.problemTransfer.findUnique({
        where: { actorUserId_clientRequestId: { actorUserId: batch.actorUserId, clientRequestId: row.id } },
        select: { id: true },
      })
      if (previous) {
        await prisma.problemTransferBatchItem.updateMany({
          where: claim,
          data: { ...release, status: 'LINKED', transferId: previous.id, issue: null },
        })
        return
      }
    }
    const user = await loadActor(batch)
    const source = await prisma.problem.findUnique({
      where: { id: row.sourceProblemId },
      select: { assetRevision: true, permissionRevision: true, libraryKey: true },
    })
    if (
      !source ||
      source.assetRevision !== row.sourceRevision ||
      source.permissionRevision !== row.permissionRevision ||
      source.libraryKey !== batch.sourceKey
    )
      reject('BATCH_SOURCE_CHANGED', '来源或授权版本已变化，请重新选择题目')
    const intent = TransferPreviewInput.parse({
      sourceProblemId: row.sourceProblemId,
      targetScope: batch.targetScope,
      ...(batch.targetUserId ? { targetUserId: batch.targetUserId } : {}),
      ...(batch.targetOrganizationId ? { targetOrganizationId: batch.targetOrganizationId } : {}),
      mode: batch.mode,
      profile: batch.profile,
    })
    if (row.status === 'PENDING') {
      const preview = await previewTransfer(user, intent)
      await prisma.problemTransferBatchItem.updateMany({
        where: claim,
        data: {
          ...release,
          status: preview.allowed ? 'READY' : 'BLOCKED',
          manifestHash: preview.allowed ? preview.manifestHash : null,
          issue: preview.blockers[0] ?? null,
        },
      })
    } else {
      if (!row.manifestHash) reject('BATCH_MANIFEST_MISSING', '预检清单已失效')
      const child = await createTransfer(user, {
        ...intent,
        manifestHash: row.manifestHash,
        clientRequestId: row.id,
      })
      await prisma.problemTransferBatchItem.updateMany({
        where: claim,
        data: { ...release, status: 'LINKED', transferId: child.id, issue: null },
      })
    }
  } catch (error) {
    const issue = error instanceof TransferError ? error.message : '暂时无法处理此项，请重试'
    await prisma.problemTransferBatchItem.updateMany({
      where: claim,
      data: { ...release, status: row.status === 'PENDING' ? 'BLOCKED' : 'FAILED', issue },
    })
  }
}

export async function runTransferBatchTick() {
  if (process.env.OI_PROBLEM_TRANSFERS_ENABLED !== '1') return
  const now = new Date()
  const rows = await prisma.problemTransferBatchItem.findMany({
    where: {
      batch: { cancelledAt: null },
      status: { in: ['PENDING', 'QUEUED'] },
      OR: [{ claimUntil: null }, { claimUntil: { lte: now } }],
    },
    orderBy: [{ batch: { createdAt: 'asc' } }, { sourceProblemId: 'asc' }],
    take: 100,
    include: { batch: true },
  })
  // One worker window has at most 100 frozen members. Limit active promises as well as leases.
  for (let i = 0; i < rows.length; i += 2) await Promise.all(rows.slice(i, i + 2).map(runItem))
}

export function startProblemTransferBatchWorker() {
  let active: Promise<void> | undefined
  function schedule() {
    if (!active)
      active = runTransferBatchTick()
        .catch(() => {
          logger.error('problem_transfer_batch_tick_failed')
        })
        .finally(() => {
          active = undefined
        })
  }
  const timer = setInterval(schedule, 3000)
  timer.unref()
  schedule()
  return async () => {
    clearInterval(timer)
    await active
  }
}
