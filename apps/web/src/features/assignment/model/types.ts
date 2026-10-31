export type AssignmentStatus = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'OVERDUE' | 'CLOSED' | 'REVIEWING' | 'RELEASED' | 'CANCELLED'

export interface AssignmentStatementSnapshot {
  id: string
  format: string
  language?: string | null
  content?: string | null
  fileUrl?: string | null
}

export interface AssignmentProblem {
  id: number | string
  problemId: number | string
  orderIndex: number
  alias?: string | null
  category: 'REQUIRED' | 'OPTIONAL' | 'CHALLENGE'
  required: boolean
  maxScore: number
  judgeMaxScore: number
  targetScore: number
  weight: number
  completionPolicy: 'AC' | 'TARGET_SCORE' | 'ATTEMPT' | 'MANUAL'
  titleSnapshot: string
  statementsSnapshot: AssignmentStatementSnapshot[]
  Problem: { id: number | string; platform: string; problemId: string; title: string; difficulty?: string | null; allowedLanguages?: string | null }
}

export function assignmentProblemTitle(problem: AssignmentProblem) {
  return problem.alias?.trim() || problem.titleSnapshot || problem.Problem.title
}

export interface AssignmentRecipient {
  id: string
  userId: string
  status: string
  dueAtEffective: string
  closeAtEffective: string
  User: { id: string; username: string; displayName: string; avatar?: string | null }
}

export interface AssignmentCreator {
  displayName: string
  username: string
  title?: string | null
  avatar?: string | null
}

export interface Assignment {
  id: string
  organizationId: string
  teamId?: string | null
  title: string
  description?: string | null
  learningObjectives?: string | null
  status: AssignmentStatus
  statusRevision: number
  rosterMode: 'SNAPSHOT' | 'DYNAMIC'
  gradingPolicy: string
  gradingVersion: number
  baseScoreMax: number
  optionalScoringPolicy: 'NONE' | 'BONUS' | 'BEST_N'
  optionalBestCount?: number | null
  optionalBonusMax: number
  challengeScoringPolicy: 'NONE' | 'EXTRA_CREDIT'
  challengeBonusMax: number
  latePolicy: string
  correctionPolicy: string
  solutionReleasePolicy: string
  latePenaltyPercent?: number | null
  publishAt?: string | null
  openAt: string
  dueAt: string
  closeAt: string
  correctionDueAt?: string | null
  editable: boolean
  problemsEditable?: boolean
  problemCount: number
  recipientCount: number
  creator: AssignmentCreator | null
  personalProgress?: AssignmentPersonalProgress
  Problems: AssignmentProblem[]
  Recipients: AssignmentRecipient[]
}

export interface AssignmentPersonalProgress {
  status: string
  completedRequired: number
  requiredCount: number
  completionPercent: number
  isComplete: boolean
  activeCorrectionCount?: number
}

export interface AssignmentListPayload {
  items: Assignment[]
  pagination: { page: number; pageSize: number; total: number; totalPages: number }
  statusCounts?: Partial<Record<AssignmentStatus, number>>
}

/** 选择器选项采用文本值；初始、保存回显和脏检查必须共用这一边界。 */
export function assignmentRosterUserIds(recipients: ReadonlyArray<{ userId: string | number }>) {
  return recipients.map(item => String(item.userId))
}

/** 仅控制提交入口；服务端仍独立校验名单、时间及具体订正。 */
export function assignmentSubmissionAccess(
  assignment: Pick<Assignment, 'status' | 'openAt' | 'latePolicy'>,
  recipient: Pick<AssignmentRecipient, 'status' | 'dueAtEffective' | 'closeAtEffective'> | undefined,
  now: number,
) {
  const normalRecipient = recipient && ['ASSIGNED', 'ACTIVE'].includes(recipient.status)
  const correctionRecipient = recipient && ['ASSIGNED', 'ACTIVE', 'COMPLETED'].includes(recipient.status)
  const opened = now >= new Date(assignment.openAt).getTime()
  return {
    normal: Boolean(normalRecipient && opened && ['SCHEDULED', 'OPEN', 'OVERDUE'].includes(assignment.status)
      && now <= new Date(recipient.closeAtEffective).getTime()
      && (now <= new Date(recipient.dueAtEffective).getTime() || assignment.latePolicy !== 'DISALLOW')),
    correction: Boolean(correctionRecipient && opened && !['DRAFT', 'CANCELLED', 'RELEASED'].includes(assignment.status)),
  }
}

export const assignmentStatusMeta: Record<AssignmentStatus, { label: string; variant: 'neutral' | 'info' | 'success' | 'warning' | 'error' }> = {
  DRAFT: { label: '草稿', variant: 'neutral' },
  SCHEDULED: { label: '待开放', variant: 'info' },
  OPEN: { label: '进行中', variant: 'success' },
  OVERDUE: { label: '迟交期', variant: 'warning' },
  CLOSED: { label: '已结束', variant: 'neutral' },
  REVIEWING: { label: '已结束', variant: 'neutral' },
  RELEASED: { label: '已结束', variant: 'neutral' },
  CANCELLED: { label: '已取消', variant: 'error' },
}

export function formatAssignmentTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
