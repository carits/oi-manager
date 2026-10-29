'use client'

import Link from 'next/link'
import { useParams, usePathname } from 'next/navigation'
import type { PersonalLearningFeed } from '@oi-manager/contracts'
import { ArrowRight, BookOpenCheck, ClipboardList, ListChecks, Trophy, UsersRound } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import styles from '@/components/Dashboard.module.css'
import { currentWorkspacePrefix, isPersonalPath } from '@/lib/workspacePath'
import { assignmentDashboardTask, compareDashboardTasks, contestDashboardTask, resolveLearningFeedAvailability, trainingDashboardTask, type LearningTask } from '@/lib/dashboardTasks'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { personalLearningTask } from '@/features/user-profile/model/learningTasks'

interface TaskItem { id: string; title: string; openAt: string; dueAt: string; closeAt: string; status: string; problemCount: number; personalProgress?: { completedRequired: number; requiredCount: number; completionPercent: number; isComplete: boolean; activeCorrectionCount?: number } }
interface AssignmentPayload { items: TaskItem[]; pagination: { total: number }; statusCounts?: Record<string, number> }
interface SubmissionItem { id: number; problemId: string; result: string; submittedAt: string }
interface SubmissionPayload { submissions?: SubmissionItem[]; total?: number }
interface TrainingItem { id: string; title: string; state: 'IDLE' | 'RUNNING' | 'PAUSED'; problemCount?: number; stageCount?: number; currentRound?: { name: string; lifecycle: string } | null }
interface TrainingPayload { items: TrainingItem[] }
interface ContestItem { id: number; title: string; startTime: string; endTime: string; problemCount: number }

function taskStatus(task: TaskItem) {
  if (task.status === 'SCHEDULED') return { label: '即将开始', variant: 'info' as const }
  if (['OPEN', 'OVERDUE'].includes(task.status)) return { label: task.status === 'OVERDUE' ? '迟交期' : '进行中', variant: task.status === 'OVERDUE' ? 'warning' as const : 'success' as const }
  return { label: '已结束', variant: 'neutral' as const }
}

function deadline(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function StudentPage() {
  const { user, sessionKey } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const pathname = usePathname()
  const { organizationId } = useParams<{ organizationId?: string }>()
  const pathPrefix = currentWorkspacePrefix(pathname, '/personal')
  const homeworkResource = useResource<AssignmentPayload>(organizationId ? `/api/assignments?organizationId=${organizationId}&pageSize=100` : null, { sessionKey, dedupingInterval: 30000 })
  const trainingResource = useResource<TrainingPayload>(organizationId ? `/api/training-sessions?organizationId=${organizationId}` : null, { sessionKey, dedupingInterval: 30000 })
  const organizationLearningResource = useResource<PersonalLearningFeed>(organizationId ? '/api/me/organization-learning-tasks' : null, { sessionKey, dedupingInterval: 15000 })
  const contestResource = useResource<ContestItem[]>(organizationId ? `/api/organizations/${organizationId}/members/activities/contests` : null, { sessionKey, dedupingInterval: 30000 })
  const submissionResource = useResource<SubmissionPayload>('/api/submissions?page=1&pageSize=5', { sessionKey, isEmpty: data => (data.submissions || []).length === 0, dedupingInterval: 15000 })
  const homeworks = homeworkResource.data?.items || []
  const organizationTasks = organizationLearningResource.data?.items.map(personalLearningTask) || []
  const hasOrganizationLearningFeed = organizationLearningResource.data !== undefined
  const hasPersonalProgress = homeworks.some(task => task.personalProgress !== undefined)
  const isActionableAssignment = (task: TaskItem) =>
    ['OPEN', 'OVERDUE'].includes(task.status)
      && (task.personalProgress?.isComplete !== true || (task.personalProgress?.activeCorrectionCount || 0) > 0)
  const activeAssignments = homeworks.filter(isActionableAssignment)
  const activeFeedAssignments = organizationTasks.filter(task => task.type === 'assignment' && ['OPEN', 'OVERDUE', 'REVIEWING'].includes(task.status))
  const activeCount = hasOrganizationLearningFeed
    ? activeFeedAssignments.length
    : hasPersonalProgress
    ? activeAssignments.length
    : homeworkResource.data?.statusCounts
      ? ['OPEN', 'OVERDUE'].reduce((sum, status) => sum + (homeworkResource.data?.statusCounts?.[status] || 0), 0)
      : activeAssignments.length
  const personalMode = isPersonalPath(pathname)
  const now = Date.now()
  const assignmentTasks: LearningTask[] = hasOrganizationLearningFeed
    ? activeFeedAssignments
    : homeworks.filter(isActionableAssignment).map(task => assignmentDashboardTask({
    id: `assignment-${task.id}`, title: task.title, status: task.status, href: `${pathPrefix}/homeworks/${task.id}`,
    actionAt: task.openAt, dueAt: task.dueAt, problemCount: task.problemCount,
    completedRequired: task.personalProgress?.completedRequired, requiredCount: task.personalProgress?.requiredCount,
    detail: `${task.problemCount} 道题 · ${task.personalProgress ? `已完成 ${task.personalProgress.completedRequired}/${task.personalProgress.requiredCount} 道必做题${(task.personalProgress.activeCorrectionCount || 0) > 0 ? ` · 待订正 ${task.personalProgress.activeCorrectionCount} 项` : ''} · ` : ''}${taskStatus(task).label === '已结束' ? '作业已结束 · ' : ''}截止 ${deadline(task.dueAt)}`,
  }))
  const upcomingAssignmentTasks: LearningTask[] = hasOrganizationLearningFeed
    ? organizationTasks.filter(task => task.type === 'assignment' && task.status === 'SCHEDULED')
    : homeworks.filter(task => task.status === 'SCHEDULED').map(task => assignmentDashboardTask({
    id: `assignment-${task.id}`, title: task.title, status: task.status, href: `${pathPrefix}/homeworks/${task.id}`,
    actionAt: task.openAt, dueAt: task.dueAt, problemCount: task.problemCount,
    completedRequired: task.personalProgress?.completedRequired, requiredCount: task.personalProgress?.requiredCount,
    detail: `${task.problemCount} 道题 · ${deadline(task.openAt)} 开始`, actionLabel: '作业即将开始',
  }))
  const trainingTasks: LearningTask[] = hasOrganizationLearningFeed
    ? organizationTasks.filter(task => task.type === 'training')
    : (trainingResource.data?.items || []).map(item => trainingDashboardTask({
    id: `training-${item.id}`, title: item.title, status: item.state, href: `${pathPrefix}/training-sessions/${item.id}`,
    problemCount: item.problemCount,
    detail: item.currentRound ? `${item.currentRound.name} · ${item.problemCount || 0} 道训练题` : `${item.stageCount || 0} 个阶段 · 等待教师开始`,
  }))
  const contestTasks: LearningTask[] = (contestResource.data || []).filter(item => new Date(item.endTime).getTime() >= now).map(item => contestDashboardTask({
    id: `contest-${item.id}`, title: item.title, status: new Date(item.startTime).getTime() <= now ? 'ONGOING' : 'SCHEDULED', href: `${pathPrefix}/contests/${item.id}`,
    actionAt: item.startTime, dueAt: item.endTime, problemCount: item.problemCount,
    detail: `${item.problemCount} 道题 · ${deadline(item.startTime)} 开始`,
  }))
  const pendingTasks = [...assignmentTasks, ...trainingTasks, ...contestTasks].sort((a, b) => compareDashboardTasks(a, b, now))
  const displayedTasks = pendingTasks.slice(0, 5)
  const learningResources = [organizationLearningResource, contestResource]
  const learningFeed = resolveLearningFeedAvailability(learningResources.map(resource => ({
    state: resource.state.state,
    hasData: resource.data !== undefined,
  })))
  const learningPending = learningFeed.status === 'loading'
  const learningAllFailed = learningFeed.status === 'error'
  const learningIncomplete = learningFeed.status === 'partial'
  const retryLearningFeed = () => { void organizationLearningResource.retry(); void homeworkResource.retry(); void trainingResource.retry(); void contestResource.retry() }
  const assignmentPendingCount = assignmentTasks.length
  const pendingTaskCount = assignmentPendingCount + trainingTasks.length + contestTasks.length
  const homeworkCountKnown = hasOrganizationLearningFeed || homeworkResource.data !== undefined || ['ready', 'empty'].includes(homeworkResource.state.state)
  const activeCountDisplay = homeworkCountKnown ? activeCount : '—'
  const pendingTaskCountDisplay = learningFeed.status === 'ready'
    ? ((organizationLearningResource.data?.hasMore || (trainingResource.data?.items.length || 0) >= 100) ? `${pendingTaskCount}+` : pendingTaskCount)
    : pendingTaskCount > 0 ? `${pendingTaskCount}+` : '—'

  return (
      <PageFrame>
      <PageHeader title={`你好，${user?.username || '同学'}`} description={personalMode ? '个人空间中的题目、团队和提交相互独立。' : `查看当前${terms.organization}的近期学习任务。`} />

      <section className={styles.section}>
        <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>现在最需要完成</h2></div>
        {displayedTasks[0] ? <><Link className={styles.taskItem} href={displayedTasks[0].href}><span className={styles.taskUrgency} data-level="urgent">{displayedTasks[0].type === 'assignment' ? <ClipboardList size={16} /> : displayedTasks[0].type === 'contest' ? <Trophy size={16} /> : <ListChecks size={16} />}优先任务</span><span><strong>{displayedTasks[0].title}</strong><small>{displayedTasks[0].detail}</small></span><ArrowRight size={16} /></Link>{learningIncomplete && <p className={styles.inboxEmpty} role="status">{learningFeed.hasError ? '部分任务来源暂时无法加载，当前优先任务可能不完整。' : '其他任务仍在加载，优先级可能继续更新。'}</p>}</> : learningPending ? <SkeletonRegion rows={2} label="正在汇总学习任务" /> : learningAllFailed ? <LoadError compact message="学习任务暂时无法加载，尚不能判断是否存在待办" onRetry={retryLearningFeed} /> : learningIncomplete ? (learningFeed.hasError ? <LoadError compact message="部分学习任务暂时无法加载，尚不能确认没有待办" onRetry={retryLearningFeed} /> : <SkeletonRegion rows={2} label="正在汇总学习任务" />) : <p className={styles.inboxEmpty}>当前没有待完成的作业、训练或比赛，可以继续题单或自主练习。</p>}
      </section>

      <div className={styles.metricGrid}>
        <div className={styles.metric}><p className={styles.metricLabel}>进行中的作业</p><p className={styles.metricValue}>{activeCountDisplay}</p><p className={styles.metricHint}>{homeworkCountKnown ? '优先处理临近截止的任务' : '作业数据尚未确认'}</p></div>
        <div className={styles.metric}><p className={styles.metricLabel}>待完成任务</p><p className={styles.metricValue}>{pendingTaskCountDisplay}</p><p className={styles.metricHint}>包含作业、训练和比赛</p></div>
        <div className={styles.metric}><p className={styles.metricLabel}>提交总数</p><p className={styles.metricValue}>{submissionResource.data?.total ?? '—'}</p><p className={styles.metricHint}>当前范围内的全部评测记录</p></div>
      </div>

      <div className={styles.dashboardGrid}>
        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>近期学习安排</h2><span className={styles.sectionHint}><Link href={pathPrefix + '/homeworks'}>作业</Link> · <Link href={pathPrefix + '/training-sessions'}>训练</Link> · <Link href={pathPrefix + '/contests'}>比赛</Link></span></div>
          {learningPending ? <SkeletonRegion rows={4} /> : learningAllFailed ? <LoadError message="学习安排暂时无法加载" onRetry={retryLearningFeed} /> : <>
            {learningIncomplete && (learningFeed.hasError
              ? <LoadError compact message="部分学习任务暂时无法加载，以下内容可能不完整" onRetry={retryLearningFeed} />
              : <SkeletonRegion rows={2} label="仍在汇总其他学习任务" />)}
            {displayedTasks.length > 0 ? (
              <div className={styles.list}>
                {displayedTasks.map(task => {
                  const homework = task.type === 'assignment' ? homeworks.find(item => `assignment-${item.id}` === task.id) : undefined
                  const label = task.type === 'assignment' && homework ? taskStatus(homework).label : task.actionLabel
                  const variant = task.status === 'ONGOING' || task.status === 'RUNNING' ? 'success' as const : task.status === 'OVERDUE' ? 'warning' as const : 'info' as const
                  return <Link className={styles.listItem} key={task.id} href={task.href}><span className={styles.listMain}><span className={styles.listTitle}>{task.title}</span><span className={styles.listMeta}><span>{task.type === 'assignment' ? '作业' : task.type === 'training' ? '训练' : '比赛'}</span><span>{task.detail}</span></span></span><span className={styles.listEnd}><StatusBadge variant={variant}>{label}</StatusBadge><ArrowRight size={16} aria-hidden="true" /></span></Link>
                })}
              </div>
            ) : learningFeed.status === 'ready' ? <div className={styles.inlineEmpty}>当前没有待处理任务</div> : null}
          </>}
        </section>

        {upcomingAssignmentTasks.length > 0 && <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>即将开始</h2><span className={styles.sectionHint}>不计入当前待完成任务</span></div>
          <div className={styles.list}>{upcomingAssignmentTasks.slice(0, 5).map(task => <Link className={styles.listItem} key={task.id} href={task.href}><span className={styles.listMain}><span className={styles.listTitle}>{task.title}</span><span className={styles.listMeta}>{task.detail}</span></span><span className={styles.listEnd}><StatusBadge variant="info">即将开始</StatusBadge><ArrowRight size={16} aria-hidden="true" /></span></Link>)}</div>
        </section>}

        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>常用入口</h2></div>
          <div className={styles.actionList}>
            <Link className={styles.actionLink} href={pathPrefix + '/teams'}><span className={styles.actionIcon}><UsersRound size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>我的团队</span><span className={styles.actionHint}>查看团队训练与成员</span></span><ArrowRight size={16} /></Link>
            <Link className={styles.actionLink} href={pathPrefix + '/problem-lists'}><span className={styles.actionIcon}><ListChecks size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>题单</span><span className={styles.actionHint}>浏览我的题单</span></span><ArrowRight size={16} /></Link>
            <Link className={styles.actionLink} href={pathPrefix + '/submissions'}><span className={styles.actionIcon}><BookOpenCheck size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>评测记录</span><span className={styles.actionHint}>检查提交结果与代码</span></span><ArrowRight size={16} /></Link>
            {!personalMode && <Link className={styles.actionLink} href={pathPrefix + '/homeworks'}><span className={styles.actionIcon}><ClipboardList size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>全部作业</span><span className={styles.actionHint}>按状态浏览组织任务</span></span><ArrowRight size={16} /></Link>}
          </div>
        </section>
      </div>
    </PageFrame>
  )
}
