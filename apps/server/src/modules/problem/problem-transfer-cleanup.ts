import { prisma } from '../../prisma'
import { cleanupTestdataStaging, prepareTestdataUpload } from '../testdata/testdata-storage'
import { deleteTestdata } from '../testdata/application/testdata.service'
import { dropUnreferencedTransferObject } from '../testdata/application/testdata-domain.service'
import { removeAbandonedChecker } from './infrastructure/problem-checker-storage'
import { fileService } from '../../lib/storage'
import { tryAcquireExecutorTaskLease } from '../../lib/executor-task-lease'
import { releaseBlobReferences } from '../storage/content-blob.service'
import { lockTransfer, advance, cancelUncommittedTransfer } from './problem-transfer.service'
import { lockTransferProblems } from './problem-transfer-guards'

/** 对已提交任务释放冻结对象。取消任务只有在目标独占且不再承担执行或历史引用时才回收。 */
export async function finishProblemTransfer(id: string, expectedRevision?: number) {
  const lease = await tryAcquireExecutorTaskLease('problem-transfer-worker', id)
  if (!lease) return
  try {
    const task = await prisma.problemTransfer.findUnique({ where: { id } })
    if (expectedRevision !== undefined && task?.revision !== expectedRevision) return
    if (!task || !['RELEASE_SNAPSHOT', 'CLEANUP'].includes(task.stage) || !['CANCELLED', 'COMPLETED'].includes(task.status))
      return
    // 终态任务不再交付，目标题已有独立的资产引用。
    await releaseBlobReferences('problem_transfer', id)
    await prisma.problemTransfer.updateMany({
      where: { id, status: task.status, stagingBytes: { gt: 0 } },
      data: { stagingBytes: 0 },
    })
    const targetId = task.targetProblemId
    if (task.status === 'CANCELLED' && targetId !== null) {
      const target = await prisma.problem.findFirst({
        where: { id: targetId, targetPendingTransferId: id, status: 'archived' },
      })
      if (!target) throw new Error('CLEANUP_TARGET_CHANGED')
      const readers = await prisma.problemTestSetReader.count({ where: { problemId: targetId, status: 'ACTIVE' } })
      const writers = await prisma.problemTestSetWriter.count({
        where: { problemId: targetId, status: { in: ['QUEUED', 'APPLYING', 'REPLICATING', 'DRAINING'] } },
      })
      if (readers || writers) throw new Error('CLEANUP_TARGET_BUSY')
      // 已分配 Judge 存储或已有执行证据的目标需由对应域确认解除物理引用，不能级联删除。
      const retained = await Promise.all([
        prisma.problemTestSetSlot.count({ where: { problemId: targetId } }),
        prisma.problemJudgeHome.count({ where: { problemId: targetId } }),
        prisma.problemJudgeProgram.count({ where: { problemId: targetId } }),
        prisma.problemSemanticVerification.count({ where: { problemId: targetId } }),
      ])
      if (retained.some(Boolean)) throw new Error('CLEANUP_REQUIRES_STORAGE_CONFIRMATION')
      // 没有评测机归属和执行图的隔离题可回收其独立本地副本。
      const dataFiles = await prisma.testdataFile.findMany({
        where: { problemId: targetId },
        select: { id: true },
        take: 32,
      })
      for (const file of dataFiles) {
        const { uploadPath } = prepareTestdataUpload(String(targetId))
        try {
          await deleteTestdata(String(targetId), String(file.id), uploadPath)
        } finally {
          cleanupTestdataStaging(uploadPath)
        }
      }
      if (await prisma.testdataFile.count({ where: { problemId: targetId } })) throw new Error('CLEANUP_BATCH_PENDING')
      const objects = await prisma.testdataObject.findMany({
        where: { problemId: targetId },
        select: { id: true },
        take: 32,
      })
      for (const object of objects)
        await prisma.$transaction(async (tx) => {
          await lockTransferProblems(tx, [targetId])
          await dropUnreferencedTransferObject(tx, targetId, id, object.id)
        })
      if (await prisma.testdataObject.count({ where: { problemId: targetId } })) throw new Error('CLEANUP_BATCH_PENDING')
      const checkers = await prisma.problemChecker.findMany({ where: { problemId: targetId } })
      for (const checker of checkers) {
        await removeAbandonedChecker(targetId, checker.fileName)
        await prisma.problemChecker.deleteMany({ where: { id: checker.id, problemId: targetId } })
      }
      const files = await prisma.file.findMany({
        where: { ownerType: 'problem', ownerId: String(targetId) },
        select: { id: true },
      })
      for (const file of files) await fileService.hardDelete(file.id)
      await prisma.$transaction(async (tx) => {
        const t = await lockTransfer(tx, id)
        if (t.status !== 'CANCELLED' || t.targetProblemId !== targetId) throw new Error('CLEANUP_TARGET_CHANGED')
        await lockTransferProblems(tx, [targetId])
        if (t.platformAdmissionId)
          await tx.platformAdmissionCandidate.updateMany({
            where: { admissionId: t.platformAdmissionId, targetProblemId: targetId },
            data: { targetProblemId: null },
          })
        await tx.problemTransfer.update({ where: { id }, data: { targetProblemId: null } })
        const removed = await tx.problem.deleteMany({
          where: { id: targetId, targetPendingTransferId: id, status: 'archived' },
        })
        if (removed.count !== 1) throw new Error('CLEANUP_TARGET_CHANGED')
      })
    }
    await prisma.$transaction(async (tx) => {
      const current = await lockTransfer(tx, id)
      await advance(tx, current, 'cleanup_finished', null, { stage: 'FINISHED', leaseExpiresAt: null, issue: null })
    })
  } catch {
    await prisma.problemTransfer.updateMany({
      where: { id, stage: { in: ['CLEANUP', 'RELEASE_SNAPSHOT'] } },
      data: {
        leaseExpiresAt: new Date(Date.now() + 60_000),
        issue: '目标仍有存储或执行引用，已保留隔离副本，等待清理确认',
      },
    })
  } finally {
    await lease.release()
  }
}

// Only an expired export licence ends an unattended task. A worker heartbeat timeout permits recovery.
export async function expireUnlicensedTransfers() {
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT t.id FROM "ProblemTransfer" t JOIN "ProblemAssetExportGrant" g ON g.id = t."exportGrantId"
    WHERE t.status IN ('AWAITING_APPROVAL','WAITING_TARGET_ACTION','AWAITING_COMMIT','RETRYABLE_FAILED')
      AND g."expiresAt" <= CURRENT_TIMESTAMP
    ORDER BY g."expiresAt", t.id LIMIT 8`
  for (const { id } of candidates) {
    await prisma.$transaction(async (tx) => {
      const [lease] = await tx.$queryRaw<Array<{ available: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${'problem-transfer-worker:' + id}, 0)) AS available`
      if (!lease.available) return
      const task = await lockTransfer(tx, id)
      if (
        !['AWAITING_APPROVAL', 'WAITING_TARGET_ACTION', 'AWAITING_COMMIT', 'RETRYABLE_FAILED'].includes(task.status) ||
        !task.exportGrantId
      )
        return
      const [grant] = await tx.$queryRaw<Array<{ expired: boolean }>>`
        SELECT "expiresAt" <= CURRENT_TIMESTAMP AS expired FROM "ProblemAssetExportGrant" WHERE id = ${task.exportGrantId} FOR UPDATE`
      if (grant?.expired) await cancelUncommittedTransfer(tx, task, 'grant_expired', null)
    })
  }
}

export async function finishTerminalTransfers() {
  const due = await prisma.problemTransfer.findMany({
    where: {
      status: { in: ['COMPLETED', 'CANCELLED'] },
      stage: { in: ['CLEANUP', 'RELEASE_SNAPSHOT'] },
      OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }],
    },
    orderBy: { updatedAt: 'asc' },
    take: 8,
    select: { id: true },
  })
  for (const row of due) await finishProblemTransfer(row.id)
}
