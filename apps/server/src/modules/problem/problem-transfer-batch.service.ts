import { randomUUID } from 'node:crypto'
import { Prisma, type ProblemTransferBatch } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import type { TransferBatchInput } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import { hashQualityEvidence } from './problem.quality-hash'
import {
  listProblemLibraries,
  problemLibraryKey,
  problemViewWhere,
  personalLibraryWriteEnabled,
} from './problem.authorization'
import { reject } from './problem-transfer-manifest'
import { controlsLibrary, destination, transferRolloutBlock } from './problem-transfer-policy'

const configuredLimit = Number(process.env.OI_PROBLEM_TRANSFER_LIBRARY_LIMIT ?? 10000)
const libraryLimit = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 10000
const batchContext = (user: JwtPayload) => ({
  actorUserId: user.userId,
  contextOrganizationId: user.organizationId ?? null,
})

export async function getOwnedBatch(user: JwtPayload, id: string) {
  const batch = await prisma.problemTransferBatch.findFirst({ where: { id, ...batchContext(user) } })
  if (!batch) reject('BATCH_NOT_FOUND', '未找到批量操作', 404)
  return batch
}

async function countsFor(ids: string[]) {
  const result = new Map<string, Record<string, number>>()
  if (!ids.length) return result
  const groups = await prisma.$queryRaw<Array<{ batchId: string; status: string; n: number }>>`
    SELECT i."batchId", coalesce(t.status, CASE WHEN i.status='QUEUED' THEN 'SCHEDULED' ELSE i.status END) AS status, COUNT(*)::int AS n
      FROM "ProblemTransferBatchItem" i LEFT JOIN "ProblemTransfer" t ON t.id=i."transferId"
     WHERE i."batchId" IN (${Prisma.join(ids)}) GROUP BY 1, 2`
  for (const group of groups) {
    const counts = result.get(group.batchId) ?? {}
    counts[group.status] = group.n
    result.set(group.batchId, counts)
  }
  return result
}

function summarize(b: ProblemTransferBatch, counts: Record<string, number> = {}) {
  return {
    id: b.id,
    mode: b.mode,
    profile: b.profile,
    targetScope: b.targetScope,
    targetUserId: b.targetUserId,
    targetOrganizationId: b.targetOrganizationId,
    revision: b.revision,
    counts,
    total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    createdAt: b.createdAt,
    confirmed: !!b.confirmedAt,
    cancelled: !!b.cancelledAt,
    canConfirm: !b.cancelledAt && !b.confirmedAt && !counts.PENDING && !!counts.READY,
    canRetry: !b.cancelledAt && (b.confirmedAt ? !!counts.FAILED : !!counts.BLOCKED),
  }
}

export async function createBatch(user: JwtPayload, input: TransferBatchInput) {
  const rollout = transferRolloutBlock(input.mode, input.sourceScope, input.targetScope)
  if (rollout) reject('BATCH_DISABLED', rollout, 403)
  const source = listProblemLibraries(user).items.find((candidate) => candidate.scope === input.sourceScope)
  if (!source || (input.targetScope === 'personal' && !personalLibraryWriteEnabled()))
    reject('BATCH_LIBRARY_UNAVAILABLE', '当前题库不可用于转移', 403)
  if (input.mode === 'MOVE' && input.profile !== 'AUTHORING_FULL')
    reject('BATCH_PROFILE_INVALID', '迁移需要完整创作资产', 400)
  const sourceKey = problemLibraryKey(
    input.sourceScope,
    input.sourceScope === 'personal' ? user.userId : source.organizationId,
  )
  const dest = destination({ ...input, sourceProblemId: 1 }, user.userId)
  if (dest.targetKey === sourceKey) reject('BATCH_DESTINATION_INVALID', '请指定其他目标题库', 400)
  const sourceIds =
    input.selection.kind === 'selected' ? [...new Set(input.selection.sourceIds)].sort((a, b) => a - b) : undefined
  const fingerprint = hashQualityEvidence({
    ...input,
    selection: sourceIds ?? 'library',
    contextOrganizationId: user.organizationId ?? null,
  })
  const batch = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'problem-batch-actor:' + user.userId},0)) IS NULL AS locked`
      const old = await tx.problemTransferBatch.findUnique({
        where: {
          actorUserId_clientRequestId: { actorUserId: user.userId, clientRequestId: input.clientRequestId },
        },
      })
      if (old) {
        if (old.fingerprint !== fingerprint) reject('BATCH_REQUEST_CONFLICT', '请求编号已用于其他批量操作')
        return old
      }
      if (
        (await tx.problemTransferBatch.count({
          where: {
            actorUserId: user.userId,
            cancelledAt: null,
            OR: [{ confirmedAt: null }, { items: { some: { status: { in: ['PENDING', 'QUEUED'] } } } }],
          },
        })) >= 2
      )
        reject('BATCH_QUOTA_EXCEEDED', '当前已有两个批量操作待处理，请先处理或取消其中一个', 429)
      // 一次 SELECT 决定成员和版本。在此之后后台不会按变化的题库筛选条件翻页。
      const rows = await tx.problem.findMany({
        where: {
          AND: [
            problemViewWhere(user),
            {
              libraryKey: sourceKey,
              status: { not: 'archived' },
              ...(sourceIds ? { id: { in: sourceIds } } : {}),
            },
          ],
        },
        select: { id: true, assetRevision: true, permissionRevision: true },
        take: libraryLimit + 1,
        orderBy: { id: 'asc' },
      })
      if (!rows.length || (sourceIds && rows.length !== sourceIds.length))
        reject('BATCH_SOURCE_CHANGED', '所选题目为空或部分题目已不可用')
      if (rows.length > libraryLimit) reject('BATCH_SIZE_LIMIT', '当前题库超过整库处理额度，请缩小选择范围', 413)
      const id = randomUUID()
      if (dest.targetUserId && !(await tx.user.count({ where: { id: dest.targetUserId, status: 'active' } })))
        reject('BATCH_DESTINATION_INVALID', '接收方不可用', 400)
      if (
        dest.targetOrganizationId &&
        !(await tx.organization.count({ where: { id: dest.targetOrganizationId, status: 'active' } }))
      )
        reject('BATCH_DESTINATION_INVALID', '接收方不可用', 400)
      const row = await tx.problemTransferBatch.create({
        data: {
          id,
          ...batchContext(user),
          clientRequestId: input.clientRequestId,
          sourceKey,
          fingerprint,
          targetScope: input.targetScope,
          targetOrganizationId: dest.targetOrganizationId,
          targetUserId: dest.targetUserId,
          mode: input.mode,
          profile: input.profile,
        },
      })
      for (let start = 0; start < rows.length; start += 100) {
        await tx.problemTransferBatchItem.createMany({
          data: rows.slice(start, start + 100).map((p) => ({
            id: randomUUID(),
            batchId: id,
            sourceProblemId: p.id,
            sourceRevision: p.assetRevision,
            permissionRevision: p.permissionRevision,
            status: 'PENDING',
          })),
        })
      }
      return row
    },
    { timeout: 60000 },
  )
  return summarize(batch, (await countsFor([batch.id])).get(batch.id))
}

export async function listBatches(user: JwtPayload, page: number, pageSize: number) {
  const where = batchContext(user)
  const [rows, total] = await prisma.$transaction([
    prisma.problemTransferBatch.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.problemTransferBatch.count({ where }),
  ])
  const counts = await countsFor(rows.map((b) => b.id))
  return { items: rows.map((b) => summarize(b, counts.get(b.id))), total }
}

export async function batchDetail(user: JwtPayload, id: string, page: number, pageSize: number) {
  const batch = await getOwnedBatch(user, id)
  const rows = await prisma.problemTransferBatchItem.findMany({
    where: { batchId: id },
    orderBy: { sourceProblemId: 'asc' },
    skip: (page - 1) * pageSize,
    take: pageSize,
  })
  const [counts, visible, children] = await Promise.all([
    countsFor([id]),
    prisma.problem.findMany({
      where: { AND: [problemViewWhere(user), { id: { in: rows.map((i) => i.sourceProblemId) } }] },
      select: { id: true, title: true },
    }),
    prisma.problemTransfer.findMany({
      where: { id: { in: rows.flatMap((i) => (i.transferId ? [i.transferId] : [])) }, actorUserId: user.userId },
      select: { id: true, status: true, issue: true },
    }),
  ])
  const byId = new Map(visible.map((p) => [p.id, p.title]))
  const tasks = new Map(children.map((t) => [t.id, t]))
  return {
    ...summarize(batch, counts.get(id)),
    page,
    pageSize,
    items: rows.map((i) => {
      const visible = byId.has(i.sourceProblemId)
      const task = i.transferId ? tasks.get(i.transferId) : null
      return {
        id: i.id,
        sourceProblemId: visible ? i.sourceProblemId : null,
        title: byId.get(i.sourceProblemId) ?? null,
        status: task?.status ?? (i.status === 'QUEUED' ? 'SCHEDULED' : i.status),
        issue: visible ? (task?.issue ?? i.issue) : null,
        transferId: visible ? (task?.id ?? null) : null,
      }
    }),
  }
}

export async function updateBatch(
  user: JwtPayload,
  id: string,
  action: 'confirm' | 'retry' | 'cancel',
  expectedRevision: number,
) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ProblemTransferBatch" WHERE id=${id} AND "actorUserId"=${user.userId} FOR UPDATE`
    const b = await tx.problemTransferBatch.findFirst({ where: { id, ...batchContext(user) } })
    if (!b) reject('BATCH_NOT_FOUND', '未找到批量操作', 404)
    if (b.revision !== expectedRevision || b.cancelledAt) reject('BATCH_CHANGED', '批量操作已更新，请刷新确认')
    if (action === 'confirm') {
      if (b.confirmedAt || (await tx.problemTransferBatchItem.count({ where: { batchId: id, status: 'PENDING' } })))
        reject('BATCH_NOT_READY', '请等待预检完成')
      const ready = await tx.problemTransferBatchItem.updateMany({
        where: { batchId: id, status: 'READY' },
        data: { status: 'QUEUED' },
      })
      if (!ready.count) reject('BATCH_NOT_READY', '当前没有可交付的题目')
    } else if (action === 'retry') {
      const retried = await tx.problemTransferBatchItem.updateMany({
        where: { batchId: id, status: b.confirmedAt ? 'FAILED' : 'BLOCKED' },
        data: { status: b.confirmedAt ? 'QUEUED' : 'PENDING', issue: null, claimToken: null, claimUntil: null },
      })
      if (!retried.count) reject('BATCH_NO_RETRIES', '没有可重试的项目')
    } else if (b.confirmedAt) reject('BATCH_CONFIRMED', '已确认的子任务请在转移记录中分别处理')
    await tx.problemTransferBatch.update({
      where: { id },
      data: {
        revision: { increment: 1 },
        ...(action === 'confirm' ? { confirmedAt: new Date() } : action === 'cancel' ? { cancelledAt: new Date() } : {}),
      },
    })
  })
  const b = await getOwnedBatch(user, id)
  return summarize(b, (await countsFor([id])).get(id))
}

export async function listGrantInbox(user: JwtPayload, page: number, pageSize: number) {
  if (user.organizationId || !(await controlsLibrary(prisma, 'platform', user.userId, null, null, 'release')))
    reject('GRANT_INBOX_FORBIDDEN', '无权查看授权审核队列', 403)
  const where = {
    reviewedBy: null,
    revokedAt: null,
    expiresAt: { gt: new Date() },
    actorUserId: { not: user.userId },
    grantedBy: { not: user.userId },
  }
  const [items, total] = await prisma.$transaction([
    prisma.problemAssetExportGrant.findMany({
      where,
      select: { id: true, problemId: true, actorUserId: true, grantedBy: true, mode: true, profile: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.problemAssetExportGrant.count({ where }),
  ])
  return { items, total }
}
