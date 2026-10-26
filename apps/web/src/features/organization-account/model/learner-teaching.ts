import { resourceHref } from '@/features/workspace/model/workspaceRouting'

const assignmentLabels: Record<string, string> = {
  SCHEDULED: '待开始', OPEN: '进行中', OVERDUE: '已到截止时间', CLOSED: '已关闭',
  REVIEWING: '批阅中', RELEASED: '已公布', ARCHIVED: '已归档', CANCELLED: '已取消',
}
const learnerLabels: Record<string, string> = { ASSIGNED: '待完成', ACTIVE: '进行中', COMPLETED: '已完成', EXEMPT: '已免除' }
const stageLabels: Record<string, string> = { PENDING: '待开始', RUNNING: '进行中', PAUSED: '已暂停', ENDED: '已结束' }

export function learnerAssignmentStatus(status: string, learnerStatus: string) {
  return `${assignmentLabels[status] || '状态待确认'} · ${learnerLabels[learnerStatus] || '状态待确认'}`
}
export function learnerStageStatus(status: string) { return stageLabels[status] || '状态待确认' }

export function learnerAssignmentHref(organizationId: string, assignmentId: number) {
  return resourceHref('homework', { workspace: 'organization', organizationId, accountRole: 'user' }, assignmentId)!
}

export function learnerTrainingHref(organizationId: string, training: { id: number; stageId: number; groupId: number }) {
  const query = new URLSearchParams({ stage: String(training.stageId), group: String(training.groupId), tab: 'problems' })
  return `/org/${encodeURIComponent(organizationId)}/training-sessions/${training.id}?${query}`
}

export function learnerCoachManagementHref(organizationId: string, username: string) {
  return `/org/${encodeURIComponent(organizationId)}/management?${new URLSearchParams({ tab: 'students', q: username })}`
}
