import type { ProblemTransferView } from '@oi-manager/contracts'
export const profileNames = {
  CONTENT_ONLY: '仅题面内容',
  EVALUATABLE: '可评测副本',
  AUTHORING_FULL: '完整创作资产',
}
export const targetNames = { personal: '个人题库', organization: '组织题库', platform: '平台题库' }
export const transferStates: Record<ProblemTransferView['status'], string> = {
  AWAITING_APPROVAL: '等待接收或审批',
  QUEUED: '已排队',
  RUNNING: '正在交付',
  WAITING_TARGET_ACTION: '等待目标题处理',
  AWAITING_COMMIT: '等待确认交付',
  RETRYABLE_FAILED: '需要处理',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
}
