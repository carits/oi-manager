import { AsyncLocalStorage } from 'node:async_hooks'
import type { JwtPayload } from '@oi-manager/shared'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { executionPermission } from './problem-transfer.service'
import { recipientAllowed } from './problem-transfer-policy'
import { TransferError } from './problem-transfer-manifest'

const executing = new AsyncLocalStorage<{ id: string; generation: number }>()
export function withTransferClaim<T>(id: string, generation: number, action: () => Promise<T>) {
  return executing.run({ id, generation }, action)
}

/** 仅用于候选题上的数据、评测程序和资格检查。一般发布、复制、引用、协作管理不使用此入口。 */
export async function canManageTransferAssets(
  user: JwtPayload,
  p: { id: number; targetPendingTransferId?: string | null },
  tx: Prisma.TransactionClient = prisma,
) {
  if (!p.targetPendingTransferId) return false
  const t = await tx.problemTransfer.findUnique({ where: { id: p.targetPendingTransferId } })
  if (!t || t.targetProblemId !== p.id || !t.acceptedBy) return false
  const claim = executing.getStore()
  const internal =
    claim?.id === t.id && claim.generation === t.leaseGeneration && t.status === 'RUNNING' && t.acceptedBy === user.userId
  if (!internal) {
    if (t.status !== 'WAITING_TARGET_ACTION' || (t.targetOrganizationId ?? null) !== (user.organizationId ?? null))
      return false
    if (!(await recipientAllowed(tx, t, user.userId))) return false
    if (t.targetScope === 'platform') {
      const admission =
        t.platformAdmissionId &&
        (await tx.platformAdmissionCandidate.findUnique({
          where: { admissionId: t.platformAdmissionId },
          include: { Admission: { select: { status: true } } },
        }))
      if (
        !admission ||
        admission.targetProblemId !== p.id ||
        admission.snapshotHash !== t.manifestHash ||
        !['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'].includes(admission.Admission.status)
      )
        return false
    }
  }
  try {
    await executionPermission(tx, t)
    return true
  } catch (error) {
    if (error instanceof TransferError) return false
    throw error
  }
}
