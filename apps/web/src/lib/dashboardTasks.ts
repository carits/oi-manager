export type LearningTaskType = 'assignment' | 'training' | 'contest'

export interface LearningTask {
  id: string
  type: LearningTaskType
  title: string
  status: string
  href: string
  actionLabel: string
  actionAt?: string | null
  dueAt?: string | null
  detail: string
  problemCount?: number
}

export interface AssignmentDashboardTaskInput {
  id: string | number
  title: string
  status: string
  href: string
  actionAt?: string | null
  dueAt?: string | null
  problemCount?: number
  completedRequired?: number | null
  requiredCount?: number | null
  organizationName?: string | null
  detail?: string
  actionLabel?: string
}

export function assignmentDashboardTask(input: AssignmentDashboardTaskInput): LearningTask {
  const progress = input.completedRequired != null && input.requiredCount != null
    ? `已完成 ${input.completedRequired}/${input.requiredCount} 道必做题`
    : null
  const detail = input.detail ?? [
    input.organizationName,
    `${input.problemCount ?? 0} 道题`,
    progress,
    input.dueAt ? `截止 ${new Date(input.dueAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : null,
  ].filter(Boolean).join(' · ')
  return {
    id: String(input.id),
    type: 'assignment',
    title: input.title,
    status: input.status,
    href: input.href,
    actionLabel: input.actionLabel ?? (input.status === 'SCHEDULED' ? '作业即将开始' : input.status === 'OVERDUE' ? '作业迟交期' : '继续作业'),
    actionAt: input.actionAt,
    dueAt: input.dueAt,
    problemCount: input.problemCount,
    detail,
  }
}

export interface TrainingDashboardTaskInput {
  id: string | number
  title: string
  status: string
  href: string
  actionAt?: string | null
  dueAt?: string | null
  problemCount?: number
  detail: string
  actionLabel?: string
}

export function trainingDashboardTask(input: TrainingDashboardTaskInput): LearningTask {
  return {
    id: String(input.id),
    type: 'training',
    title: input.title,
    status: input.status,
    href: input.href,
    actionLabel: input.actionLabel ?? (input.status === 'IDLE' ? '等待下一阶段' : input.status === 'PAUSED' ? '阶段已暂停' : '继续训练'),
    actionAt: input.actionAt,
    dueAt: input.dueAt,
    problemCount: input.problemCount,
    detail: input.detail,
  }
}

export interface ContestDashboardTaskInput {
  id: string | number
  title: string
  status: string
  href: string
  actionAt?: string | null
  dueAt?: string | null
  problemCount?: number
  detail: string
  actionLabel?: string
}

export function contestDashboardTask(input: ContestDashboardTaskInput): LearningTask {
  return {
    id: String(input.id),
    type: 'contest',
    title: input.title,
    status: input.status,
    href: input.href,
    actionLabel: input.actionLabel ?? (input.status === 'ONGOING' ? '进入比赛' : '比赛即将开始'),
    actionAt: input.actionAt,
    dueAt: input.dueAt,
    problemCount: input.problemCount,
    detail: input.detail,
  }
}

function timestamp(value?: string | null) {
  const parsed = value ? new Date(value).getTime() : Number.POSITIVE_INFINITY
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY
}

/** Human task-inbox priority. Lower values are more urgent. */
export function taskUrgency(task: LearningTask, now = Date.now()) {
  if (['OVERDUE', 'REVIEWING'].includes(task.status)) return 0
  if (task.type === 'contest' && task.status === 'ONGOING') return 1
  if (task.type === 'training' && ['RUNNING', 'PAUSED'].includes(task.status)) return 1
  const deadline = timestamp(task.dueAt)
  if (deadline <= now) return 0
  if (deadline <= now + 24 * 60 * 60_000) return 2
  const actionAt = timestamp(task.actionAt)
  if (actionAt <= now + 24 * 60 * 60_000) return 3
  if (task.status === 'DRAFT') return 5
  return 4
}

export function compareDashboardTasks(a: LearningTask, b: LearningTask, now = Date.now()) {
  const priority = taskUrgency(a, now) - taskUrgency(b, now)
  if (priority) return priority
  const aTime = Math.min(timestamp(a.dueAt), timestamp(a.actionAt))
  const bTime = Math.min(timestamp(b.dueAt), timestamp(b.actionAt))
  return aTime - bTime || a.title.localeCompare(b.title, 'zh-CN')
}

export type LearningResourceAvailabilityState = 'pending' | 'ready' | 'empty' | 'error'

export interface LearningResourceAvailability {
  state: LearningResourceAvailabilityState
  hasData?: boolean
}

export interface LearningFeedAvailability {
  status: 'loading' | 'partial' | 'ready' | 'error'
  hasPending: boolean
  hasError: boolean
}

/**
 * Keeps an incomplete learning feed from being presented as an authoritative empty result.
 * Error snapshots with previous data remain usable, but the feed stays visibly degraded.
 */
export function resolveLearningFeedAvailability(
  resources: LearningResourceAvailability[],
): LearningFeedAvailability {
  const hasPending = resources.some(resource => resource.state === 'pending')
  const hasError = resources.some(resource => resource.state === 'error')
  const hasUsableData = resources.some(resource =>
    resource.state === 'ready' || resource.state === 'empty' || resource.hasData === true,
  )

  if (resources.length === 0 || resources.every(resource => resource.state === 'pending')) {
    return { status: 'loading', hasPending: true, hasError: false }
  }
  if (resources.every(resource => resource.state === 'error') && !hasUsableData) {
    return { status: 'error', hasPending: false, hasError: true }
  }
  if (hasPending || hasError) {
    return { status: 'partial', hasPending, hasError }
  }
  return { status: 'ready', hasPending: false, hasError: false }
}
