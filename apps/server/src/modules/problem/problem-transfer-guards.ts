import type { Prisma } from '@prisma/client'
import { acquireProblemMutationLock } from './problem.testset-slot.service'

/** 和提交、数据 Writer 以及数据库引用屏障共用一组按题排序的锁。 */
export async function lockTransferProblems(tx: Prisma.TransactionClient, ids: number[]) {
  for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
    await acquireProblemMutationLock(tx, id)
  }
}

export class TransferDependencyError extends Error {
  readonly statusCode = 409
  readonly code = 'TRANSFER_SOURCE_IN_USE'
}

export async function assertTransferCommitSafe(
  tx: Prisma.TransactionClient,
  sourceId: number,
  targetId: number,
  transferId: string,
) {
  await lockTransferProblems(tx, [sourceId, targetId])
  const [source, target] = await Promise.all([
    tx.problem.findUniqueOrThrow({ where: { id: sourceId } }),
    tx.problem.findUniqueOrThrow({ where: { id: targetId } }),
  ])
  if (
    target.targetPendingTransferId !== transferId ||
    source.migratedToProblemId ||
    (source.transferWriteFence && source.transferWriteFence !== transferId)
  ) {
    throw new TransferDependencyError('迁移版本已变化，请重新预检')
  }
  await assertTransferSourceUnused(tx, source)
}

export async function assertTransferSourceUnused(
  tx: Prisma.TransactionClient,
  source: { id: number; platform: string; problemId: string },
) {
  const problemId = source.id
  // 目前活动和题单的部分题面、重测及附件仍会读取源题，直到能够证明快照完整才放行。
  const dependencies = await Promise.all([
    tx.contestProblem.findFirst({
      where: {
        OR: [
          { canonicalProblemId: problemId },
          {
            canonicalProblemId: null,
            ojName: { equals: source.platform, mode: 'insensitive' },
            problemId: { equals: source.problemId, mode: 'insensitive' },
          },
        ],
      },
      select: { id: true },
    }),
    tx.assignmentProblem.findFirst({ where: { problemId }, select: { id: true } }),
    tx.trainingSessionProblem.findFirst({ where: { problemId }, select: { id: true } }),
    tx.problemListEntry.findFirst({ where: { problemId }, select: { id: true } }),
    tx.dataProduct.findFirst({ where: { problemId, status: 'ACTIVE' }, select: { id: true } }),
    tx.dataEntitlement.findFirst({ where: { problemId, revokedAt: null }, select: { id: true } }),
    tx.problemTestSetReader.findFirst({ where: { problemId, status: 'ACTIVE' }, select: { id: true } }),
    tx.problemTestSetWriter.findFirst({
      where: { problemId, status: { in: ['QUEUED', 'DRAINING', 'APPLYING', 'REPLICATING'] } },
      select: { id: true },
    }),
    tx.problemSemanticVerification.findFirst({
      where: { problemId, status: { in: ['queued', 'running'] } },
      select: { id: true },
    }),
    tx.problemTestSetPromotionJob.findFirst({
      where: { problemId, status: { in: ['queued', 'running'] } },
      select: { id: true },
    }),
    tx.judgeRun.findFirst({
      where: { Submission: { problemInternalId: String(problemId) }, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { id: true },
    }),
    tx.qualityEvaluationJob.findFirst({ where: { problemId, status: { in: ['QUEUED', 'RUNNING'] } }, select: { id: true } }),
    tx.problemDataGenerationJob.findFirst({
      where: { problemId, status: { in: ['queued', 'running'] } },
      select: { id: true },
    }),
    tx.problemJudgeProgramVerificationJob.findFirst({
      where: { problemId, status: { in: ['queued', 'running'] } },
      select: { id: true },
    }),
    tx.problemHackAttempt.findFirst({
      where: { problemId, status: { in: ['queuing', 'queued', 'running'] } },
      select: { id: true },
    }),
    tx.solutionContribution.findFirst({
      where: { problemId, status: { notIn: ['REJECTED', 'PUBLISHED'] } },
      select: { id: true },
    }),
  ])
  const labels = [
    '比赛',
    '作业',
    '训练',
    '题单',
    '在售商品',
    '有效数据权益',
    '评测读取',
    '数据写入',
    '语义验证',
    '数据晋升',
    '评测任务',
    '质量评估',
    '生成任务',
    '程序验证',
    '对拍任务',
    '未结题解投稿',
  ]
  const index = dependencies.findIndex(Boolean)
  if (index >= 0) throw new TransferDependencyError(`源题仍有关联的${labels[index]}，暂时无法迁移`)
}
