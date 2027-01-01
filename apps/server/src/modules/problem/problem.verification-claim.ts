// 只接收回调内部已经发生的查询超时。提交阶段或连接中断的结果不确定，不能视为安全重试。
export function isVerificationQueryTimeout(error: unknown) {
  if (!(error instanceof Error) || !('code' in error)) return false
  const meta = 'meta' in error ? error.meta as { code?: string; message?: string; error?: string } | null : null
  if (error.code === 'P2010') return meta?.code === '57014' && /statement timeout/i.test(meta.message ?? error.message)
  return error.code === 'P2028' && /(?:query|operation).*expired transaction|transaction.*already closed.*timeout/i.test(meta?.error ?? error.message)
}

export type VerificationPoll = { failures?: number; retryAt?: number; onTimeout?(): void }

export async function pollVerificationQueue<T>(
  poll: VerificationPoll, transaction: (inside: <R>(run: () => Promise<R>) => Promise<R>) => Promise<T>,
): Promise<T | null> {
  if (poll.retryAt && poll.retryAt > Date.now()) return null
  let rolledBack: unknown
  try {
    const task = await transaction(async run => {
      try { return await run() }
      catch (error) {
        if (isVerificationQueryTimeout(error)) rolledBack = error
        throw error
      }
    })
    poll.failures = 0
    poll.retryAt = 0
    return task
  } catch (error) {
    // 交互事务回调已抛出且外层以同一个超时结束。提交、回滚或连接状态不明时继续抛出。
    if (!rolledBack || error !== rolledBack) throw error
    poll.failures = Math.min(5, (poll.failures ?? 0) + 1)
    poll.retryAt = Date.now() + Math.min(15000, 1000 * 2 ** (poll.failures - 1)) + Math.floor(Math.random() * 300)
    poll.onTimeout?.()
    return null
  }
}
