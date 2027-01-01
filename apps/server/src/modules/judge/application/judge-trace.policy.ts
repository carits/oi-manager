import type { Prisma } from '@prisma/client'

export const attemptFields = {
  id: true, attemptNumber: true, judgeId: true, claimedAt: true, finalizedAt: true,
  claimHostId: true, claimHostLabel: true, claimPublicIp: true, claimPrivateIp: true,
  claimConnectionId: true, claimAddressSource: true, progressReceivedAt: true, resultReceivedAt: true, state: true, result: true,
  score: true, createdAt: true, claimProcessBootId: true,
} satisfies Prisma.JudgeAttemptSelect

type Attempt = Prisma.JudgeAttemptGetPayload<{ select: typeof attemptFields }>

export function attemptTrace<T extends Attempt>(a: T) {
  const active = ['CLAIMED', 'COMPILING', 'RUNNING', 'FINALIZING'].includes(a.state)
  const phase = a.resultReceivedAt ? '已回传结果' : a.progressReceivedAt ? '已收到进度'
    : !a.claimedAt && a.state === 'QUEUED' ? '待分配' : !a.claimConnectionId ? '历史证据未记录'
    : active ? '已领取' : '未收到执行证据'
  return {
    ...a, phase, active, failed: a.state === 'INFRA_ERROR', cancelled: a.state === 'CANCELLED',
    elapsedMs: a.claimedAt ? Math.max(0, (a.finalizedAt?.getTime() ?? Date.now()) - a.claimedAt.getTime()) : null,
  }
}

// 同一次尝试必须同时满足节点、地址条件，防止把不同重试的证据拼在一起。
export function traceFilter(node: string, address: string): Prisma.JudgeAttemptWhereInput {
  return {
    ...(node ? { judgeId: node } : {}),
    ...(address ? { OR: [{ claimPublicIp: address }, { claimPrivateIp: address }] } : {}),
  }
}

export const visibleTraceSubmissions: Prisma.SubmissionWhereInput = {
  submitScope: { not: 'solution_verification' },
  NOT: { workspaceScope: 'personal', submitScope: 'problem', isGlobalVisible: false },
}

// 只输出编号和判定。评测机输出、源码、编译日志不属于分配历史。
export function caseVerdicts(raw: string | null): { caseId: number; result: string }[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap(value => value && Number.isSafeInteger(value.caseId) && typeof value.result === 'string'
      && /^[a-z_]{1,48}$/i.test(value.result) ? [{ caseId: Number(value.caseId), result: String(value.result) }] : [])
  } catch { return [] }
}
