/** 仅在领取事务尚未启动时退回空轮询，事务结果不明时继续走原有恢复流程。 */
export async function pollJudgeClaim<T>(claim: () => Promise<T | null>, onStartTimeout: () => void): Promise<T | null> {
  try {
    return await claim()
  } catch (error) {
    const reason = 'Unable to start a transaction in the given time.'
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'P2028') throw error
    const meta = 'meta' in error ? error.meta : null
    const detail = meta && typeof meta === 'object' && 'error' in meta ? meta.error : undefined
    if (detail !== undefined ? detail !== reason : !error.message.trimEnd().endsWith(reason)) throw error
    onStartTimeout()
    return null
  }
}
