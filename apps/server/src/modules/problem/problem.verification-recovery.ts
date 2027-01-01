import type { Prisma } from '@prisma/client'

// 与数据库的领取次数约束一致。基础设施失败只结束本次任务，不改变源码版本。
export const verificationClaimLimit = 10
type RecoveryScope =
  | { kind: 'session'; judgeId: string; sessionWhere: Prisma.ProblemJudgeProgramVerificationJobWhereInput }
  | { kind: 'sweep'; expiredBefore?: Date }

export async function recoverVerificationTasks(
  tx: Pick<Prisma.TransactionClient, 'problemJudgeProgramVerificationJob' | 'problemJudgeProgramAuditLog'>,
  scope: RecoveryScope,
) {
  const jobs = tx.problemJudgeProgramVerificationJob
  const running: Prisma.ProblemJudgeProgramVerificationJobWhereInput = scope.kind === 'session'
    ? { AND: [scope.sessionWhere, { judgeId: scope.judgeId, status: 'running' }] }
    : { status: 'running', ...(scope.expiredBefore ? { leaseExpiresAt: { lt: scope.expiredBefore } } : {}) }
  const release = { judgeId: null, fencingToken: null, leaseExpiresAt: null }
  const requeued = await jobs.updateMany({
    where: { ...running, attemptCount: { lt: verificationClaimLimit } },
    data: { ...release, status: 'queued', startedAt: null },
  })
  // 只有全局恢复扫描可以收尾旧版已排队且没有持有者的任务。
  const exhausted = {
    attemptCount: { gte: verificationClaimLimit },
    OR: scope.kind === 'session' ? [running] : [running, { status: 'queued', ...release }],
  }
  const rows = await jobs.findMany({
    where: exhausted, orderBy: { id: 'asc' }, take: 50,
    select: { id: true, problemId: true, programId: true, versionId: true, createdBy: true, mode: true, attemptCount: true },
  })
  let count = requeued.count
  for (const job of rows) {
    const code = 'PROGRAM_INFRA_ERROR'
    const changed = await jobs.updateMany({
      where: { ...exhausted, id: job.id },
      data: { ...release, status: 'failed', finishedAt: new Date(), errorCode: code,
        errorMessage: '评测连接中断或租约失效，任务已达到领取次数上限。请在评测服务恢复后重新提交验证。' },
    })
    if (!changed.count) continue
    await tx.problemJudgeProgramAuditLog.create({ data: {
      problemId: job.problemId, programId: job.programId, versionId: job.versionId,
      actorUserId: job.createdBy, action: job.mode + '_failed',
      metadata: { jobId: job.id, code, outcome: 'infrastructure_error', attemptCount: job.attemptCount, recovery: scope.kind },
    } })
    count++
  }
  return { count }
}
