import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { parseDatasetTaskPinBinding, type JudgeDatasetTaskPin, type JudgeDatasetTaskPinBinding } from '@carits/oi-manager-judge-protocol'

const action = 'JUDGE_DATASET_EXECUTION_CLAIM'
const homeKeys = ['homeJudgeId', 'homeEpoch', 'connectionId', 'processBootId', 'dataVolumeId'] as const
const sameHome = (value: unknown, home: JudgeDatasetTaskPinBinding['home']) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return Object.keys(record).length === homeKeys.length && homeKeys.every(key => record[key] === home[key])
}
export function datasetClaimAuditId(binding: JudgeDatasetTaskPinBinding) {
  return 'judge-claim:' + crypto.createHash('sha256').update(JSON.stringify([
    binding.taskType, binding.taskId, binding.judgeAttemptId ?? null, binding.fencingToken,
  ])).digest('hex')
}
interface DatasetClaim {
  problemId: string
  slot: 'STABLE' | 'EVOLVING'
  manifestHash: string
  binding: JudgeDatasetTaskPinBinding
}
function sameClaim(value: unknown, claim: DatasetClaim) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  try {
    const binding = parseDatasetTaskPinBinding(record.binding)
    return record.problemId === claim.problemId && record.slot === claim.slot && record.manifestHash === claim.manifestHash
      && datasetClaimAuditId(binding) === datasetClaimAuditId(claim.binding) && sameHome(binding.home, claim.binding.home)
  } catch { return false }
}

/** 派发前与执行墙钟一起持久化原领取事实；不在恢复时根据新 fence 猜补。 */
export async function recordDatasetExecutionClaim(tx: Prisma.TransactionClient, claim: DatasetClaim) {
  const binding = parseDatasetTaskPinBinding(claim.binding)
  if (!claim.problemId || !['STABLE', 'EVOLVING'].includes(claim.slot) || !/^[a-f0-9]{64}$/.test(claim.manifestHash))
    throw new Error('DATASET_CLAIM_INVALID')
  const id = datasetClaimAuditId(binding)
  const existing = await tx.platformAuditLog.findFirst({ where: { action, targetType: 'JudgeExecutionClaim', targetId: id } })
  if (existing) {
    if (existing.action !== action || !sameClaim(existing.metadata, claim)) throw new Error('DATASET_CLAIM_CONFLICT')
    return
  }
  await tx.platformAuditLog.create({ data: {
    action, targetType: 'JudgeExecutionClaim', targetId: id,
    metadata: { ...claim, binding } as unknown as Prisma.InputJsonObject,
  } })
}

/** 这里只证明控制面原领取已终结；Judge 还必须独立核验原进程与原沙箱 generation。 */
export async function originalDatasetClaimEnded(tx: Prisma.TransactionClient, pin: JudgeDatasetTaskPin): Promise<boolean> {
  if (!pin.ownerStopped || !pin.binding || !pin.sandboxGenerationId || !pin.pinDigest) return false
  const binding = pin.binding
  const audit = await tx.platformAuditLog.findFirst({ where: { action, targetType: 'JudgeExecutionClaim', targetId: datasetClaimAuditId(binding) } })
  if (!audit || audit.action !== action || !sameClaim(audit.metadata, { ...pin, binding })) return false
  // 活跃 Reader 即使租约过期也不能解除；保守等待这道题的读操作全部对账。
  if (await tx.problemTestSetReader.count({ where: { problemId: Number(pin.problemId), status: 'ACTIVE' } })) return false
  if (binding.taskType === 'submission') {
    const attempt = await tx.judgeAttempt.findUnique({ where: { id: Number(binding.judgeAttemptId!) },
      include: { JudgeRun: { include: { Submission: { select: { id: true, problemInternalId: true } } } } } })
    return Boolean(attempt && ['SUCCEEDED', 'USER_ERROR', 'INFRA_ERROR', 'CANCELLED'].includes(attempt.state)
      && attempt.fencingToken === binding.fencingToken && sameHome(attempt.homeIdentity, binding.home)
      && attempt.JudgeRun.Submission.id.toString() === binding.taskId
      && attempt.JudgeRun.Submission.problemInternalId === String(pin.problemId)
      && attempt.JudgeRun.testSetSlot === pin.slot && attempt.JudgeRun.testSetManifestHash === pin.manifestHash)
  }
  if (binding.taskType === 'hack') {
    const task = await tx.problemHackAttempt.findUnique({ where: { id: Number(binding.taskId) } })
    return Boolean(task && ['accepted', 'rejected', 'system_error', 'stale'].includes(task.status)
      && task.problemId === Number(pin.problemId) && task.baseSlot === pin.slot
      && (task.fencingToken === null || task.fencingToken === binding.fencingToken)
      && sameHome(task.homeIdentity, binding.home))
  }
  if (binding.taskType === 'candidate_evaluation') {
    const task = await tx.candidateEvaluationRun.findUnique({ where: { id: binding.taskId } })
    return Boolean(task && ['succeeded', 'failed', 'cancelled'].includes(task.status) && task.finishedAt
      && task.problemId === String(pin.problemId) && (task.fencingToken === null || task.fencingToken === binding.fencingToken)
      && sameHome(task.homeIdentity, binding.home))
  }
  if (binding.taskType === 'quality_evaluation_verification' && binding.taskId.startsWith('platform-data:')) {
    const task = await tx.problemSemanticVerification.findUnique({ where: { id: binding.taskId.slice('platform-data:'.length) }, include: { Writer: { select: { slot: true, datasetManifestHash: true } } } })
    return Boolean(task && ['passed', 'failed'].includes(task.status) && task.problemId === Number(pin.problemId)
      && (task.Writer ? task.Writer.slot === pin.slot && task.Writer.datasetManifestHash === pin.manifestHash
        : (task.inputSnapshot as any)?.slot === pin.slot && (task.inputSnapshot as any)?.datasetManifestHash === pin.manifestHash)
      && (task.fencingToken === null || task.fencingToken === binding.fencingToken) && sameHome(task.homeIdentity, binding.home))
  }
  const task = await tx.qualityEvaluationJob.findUnique({ where: { id: Number(binding.taskId) } })
  return Boolean(task && task.verificationStatus === 'complete' && task.problemId === Number(pin.problemId)
    && task.slot === pin.slot && (task.verificationFencingToken === null || task.verificationFencingToken === binding.fencingToken)
    && sameHome(task.verificationHomeIdentity, binding.home))
}
