import type { ProblemStatementVersion } from '@oi-manager/contracts'

// AI 接口只接收官方题面记录，不能用个人版本或正文兜底去猜目标。
export function officialStatementAiId(
  visible: ProblemStatementVersion | null,
  statements: Array<{ id: string; format: string }>,
): string | null {
  return visible?.isOfficial && visible.format === 'markdown'
    && statements.some(item => item.id === visible.id && item.format === 'markdown')
    ? visible.id : null
}
