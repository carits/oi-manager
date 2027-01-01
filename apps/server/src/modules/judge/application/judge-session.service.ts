import { Prisma } from '@prisma/client'
import type { JudgeExecutionSession } from './judge-home-execution.service'
import { claimSnapshot } from '../domain/judge-host.policy'

// 在同一事务中锁住会话，注册、失联和任务领取不能交叉覆盖身份。
export async function lockClaimSession(tx: Prisma.TransactionClient, judgeId: string, session?: JudgeExecutionSession) {
  if (!session || session.judgeId !== judgeId) return null
  const [row] = await tx.$queryRaw<Parameters<typeof claimSnapshot>[0][]> `
    SELECT "hostId", "hostLabel", "hostPublicIp", "hostPrivateIp", "connectionId", "processBootId"
    FROM "JudgeNode" WHERE "judgeId" = ${judgeId} AND connected AND enabled AND NOT draining
    AND "connectionId" = ${session.connectionId} AND "processBootId" IS NOT DISTINCT FROM ${session.processBootId || null}
    AND "hostId" IS NOT DISTINCT FROM ${session.hostId ?? null}
    AND "lastSeenAt" >= NOW() - INTERVAL '60 seconds' FOR SHARE`
  return row ? claimSnapshot(row) : null
}

export async function ownsClaim(tx: Prisma.TransactionClient, attempt: { claimConnectionId: string | null }, session?: JudgeExecutionSession) {
  if (!attempt.claimConnectionId) return !session?.hostId
  if (!session || session.connectionId !== attempt.claimConnectionId) return false
  const rows = await tx.$queryRaw<{ judgeId: string }[]>`
    SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${session.judgeId}
    AND connected AND "connectionId" = ${session.connectionId} AND "lastSeenAt" >= NOW() - INTERVAL '60 seconds' FOR SHARE`
  return rows.length === 1
}
