import { transferCapacity } from './problem-library-quota'
import { expireUnlicensedTransfers, finishTerminalTransfers } from './problem-transfer-cleanup'
import { prisma } from '../../prisma'
import { tryAcquireExecutorTaskLease } from '../../lib/executor-task-lease'
import logger from '../../lib/logger'
import { advance, executionPermission, freezeTransferAssets, lockTransfer } from './problem-transfer.service'
import { platformApprovalNeeded } from './problem-transfer-policy'
import { deliverTransfer, verifyTransferTarget } from './problem-transfer-delivery'
import { withTransferClaim } from './problem-transfer-candidate'
import { transferTargetExecution } from './problem-platform-data-policy.service'
import { TransferError, reject, type TransferManifest } from './problem-transfer-manifest'

const leaseMs = 120_000
export async function runProblemTransfer(id: string, expectedRevision?: number) {
  const lease = await tryAcquireExecutorTaskLease('problem-transfer-worker', id)
  if (!lease) return
  try {
    const task = await prisma.$transaction(async (tx) => {
      const row = await lockTransfer(tx, id)
      if (expectedRevision !== undefined && row.revision !== expectedRevision)
        reject('TRANSFER_STALE', '任务已变更，请重新检查')
      if (!['QUEUED', 'RUNNING'].includes(row.status) || (row.leaseExpiresAt && row.leaseExpiresAt > new Date())) return null
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${row.actorUserId}::int,8372) IS NULL AS locked`
      const active = await tx.problemTransfer.count({
        where: { id: { not: id }, actorUserId: row.actorUserId, status: 'RUNNING', leaseExpiresAt: { gt: new Date() } },
      })
      if (active >= transferCapacity('OI_TRANSFER_ACCOUNT_CONCURRENCY', 2)) return null
      return advance(tx, row, 'claim', null, {
        status: 'RUNNING',
        leaseGeneration: { increment: 1 },
        leaseExpiresAt: new Date(Date.now() + leaseMs),
      })
    })
    if (!task) return
    async function heartbeat() {
      const renewed = await prisma.problemTransfer.updateMany({
        where: { id, status: 'RUNNING', leaseGeneration: task!.leaseGeneration },
        data: { leaseExpiresAt: new Date(Date.now() + leaseMs) },
      })
      if (renewed.count !== 1) reject('TRANSFER_LEASE_EXPIRED', '转移任务的执行权已变更')
      await executionPermission(prisma, task!)
    }
    try {
      await heartbeat()
      const frozen = task.stage === 'FREEZE'
      const manifest = task.manifest as unknown as TransferManifest
      let delivered = false
      let proofPending = false
      if (frozen) await freezeTransferAssets(task, heartbeat)
      else {
        if (!task.acceptedBy || ((await platformApprovalNeeded(task)) && !task.approvedBy))
          reject('TRANSFER_NOT_ACCEPTED', '该任务尚未完成接收或审批')
        delivered =
          task.stage === 'EXECUTION_PROOF' ||
          (await withTransferClaim(id, task.leaseGeneration, () => deliverTransfer(task, manifest, heartbeat)))
        if (delivered) {
          const target = await prisma.problemTransfer.findUniqueOrThrow({ where: { id } })
          await verifyTransferTarget(target, manifest, true)
          for (const slot of manifest.slots) {
            const proof = await transferTargetExecution(target.targetProblemId!, slot.slot, id, true)
            if (proof === 'failed_samples')
              reject('TRANSFER_PROGRAM_REVIEW_REQUIRED', '目标题的样例试跑失败，请核对样例的输入、预期输出与标准程序')
            if (proof === 'needs_programs' || proof === 'failed')
              reject('TRANSFER_PROGRAM_REVIEW_REQUIRED', '请在目标题核实可执行的标准程序及数据校验，再继续实机验证')
            if (proof !== 'passed') {
              delivered = false
              proofPending = true
            }
          }
        }
      }
      await prisma.$transaction(async (tx) => {
        const row = await lockTransfer(tx, id)
        if (row.leaseGeneration !== task.leaseGeneration || row.status !== 'RUNNING')
          reject('TRANSFER_LEASE_EXPIRED', '转移任务的执行权已变更')
        await executionPermission(tx, row)
        let status: string
        if (frozen)
          status =
            row.acceptedBy && (!(await platformApprovalNeeded(row)) || row.approvedBy) ? 'QUEUED' : 'AWAITING_APPROVAL'
        else if (!delivered) status = 'QUEUED'
        else status = row.targetScope === 'platform' ? 'WAITING_TARGET_ACTION' : 'AWAITING_COMMIT'
        // Only an automatically delivered revision has an independent chain of rights.
        // Candidate work added during review can be published under its own process.
        let deliveredAssetRevision = row.deliveredAssetRevision
        if (delivered && row.targetProblemId && deliveredAssetRevision === null) {
          const manuallyPrepared = await tx.problemTransferEvent.findFirst({
            where: { transferId: row.id, action: 'program_review' },
            select: { id: true },
          })
          if (!manuallyPrepared) {
            const candidate = await tx.problem.findUniqueOrThrow({
              where: { id: row.targetProblemId },
              select: { assetRevision: true },
            })
            deliveredAssetRevision = candidate.assetRevision
          }
        }
        if (delivered && row.platformAdmissionId && row.targetProblemId) {
          await tx.platformAdmissionCandidate.update({
            where: { admissionId: row.platformAdmissionId, targetProblemId: row.targetProblemId },
            data: { stage: 'awaiting_target_qualification' },
          })
        }
        return advance(tx, row, frozen ? 'frozen' : delivered ? 'delivered' : 'waiting_writer', null, {
          status,
          deliveredAssetRevision,
          stage: delivered ? 'VERIFY' : proofPending ? 'EXECUTION_PROOF' : 'DELIVER',
          issue: null,
          leaseExpiresAt: !frozen && !delivered ? new Date(Date.now() + 5_000) : null,
        })
      })
    } catch (error) {
      await prisma.$transaction(async (tx) => {
        const row = await lockTransfer(tx, id)
        if (row.leaseGeneration !== task.leaseGeneration || row.status !== 'RUNNING') return
        const issue = error instanceof TransferError ? error.message : '资产交付尚未完成，请检查存储和目标配置后重试'
        if (error instanceof TransferError && error.code === 'TRANSFER_PROGRAM_REVIEW_REQUIRED') {
          await advance(tx, row, 'program_review', null, {
            status: 'WAITING_TARGET_ACTION',
            stage: 'PROGRAM_REVIEW',
            issue,
            leaseExpiresAt: null,
          })
        } else if (error instanceof TransferError && error.code === 'TRANSFER_TARGET_CHECKING') {
          // The authenticated inventory can arrive after the writer has committed its slot.
          const sameWait = row.stage === 'EXECUTION_PROOF' && row.issue === issue
          const retry = sameWait && await tx.problemTransferEvent.findFirst({
            where: { transferId: id, action: 'retry' }, orderBy: { revision: 'desc' }, select: { revision: true },
          })
          const firstWait = sameWait
            ? await tx.problemTransferEvent.findFirst({
                where: { transferId: id, action: 'awaiting_inventory', revision: { gt: retry ? retry.revision : 0 } },
                orderBy: { createdAt: 'asc' },
              })
            : null
          if (firstWait && Date.now() - firstWait.createdAt.getTime() > 120_000) {
            await advance(tx, row, 'failed', null, {
              status: 'RETRYABLE_FAILED',
              issue: '固定评测节点库存核验超时，请检查节点后重试',
              leaseExpiresAt: null,
            })
          } else
            await advance(tx, row, 'awaiting_inventory', null, {
              status: 'QUEUED',
              stage: 'EXECUTION_PROOF',
              issue,
              leaseExpiresAt: new Date(Date.now() + 5_000),
            })
        } else await advance(tx, row, 'failed', null, { status: 'RETRYABLE_FAILED', issue, leaseExpiresAt: null })
      })
    }
  } finally {
    await lease.release()
  }
}

export function startProblemTransferWorker() {
  let stopped = false
  let inFlight: Promise<void> | null = null
  async function tick() {
    if (process.env.OI_PROBLEM_TRANSFERS_ENABLED !== '1') return
    await expireUnlicensedTransfers()
    await finishTerminalTransfers()
    const tasks = await prisma.problemTransfer.findMany({
      where: {
        status: { in: ['QUEUED', 'RUNNING'] },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }],
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
      take: 8,
    })
    for (const task of tasks) {
      if (stopped) return
      await runProblemTransfer(task.id)
    }
  }
  function schedule() {
    if (!stopped && !inFlight)
      inFlight = tick()
        .catch(() => {
          logger.warn('problem_transfer_worker_tick_failed')
        })
        .finally(() => {
          inFlight = null
        })
  }
  const timer = setInterval(schedule, 5000)
  timer.unref()
  schedule()
  return async () => {
    stopped = true
    clearInterval(timer)
    await inFlight
  }
}
