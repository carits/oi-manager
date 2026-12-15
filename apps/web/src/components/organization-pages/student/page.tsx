'use client'

import { useEffect, useState } from 'react'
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
import { currentWorkspacePrefix } from '@/lib/workspacePath'
import { compareDashboardTasks, contestDashboardTask, resolveLearningFeedAvailability, type LearningTask } from '@/lib/dashboardTasks'
import { personalLearningTask } from '@/features/user-profile/model/learningTasks'

interface SubmissionItem { id: number; problemId: string; result: string; submittedAt: string }
interface SubmissionPayload { submissions?: SubmissionItem[]; total?: number }
interface ContestItem { id: number; title: string; startTime: string; endTime: string; problemCount: number }

function deadline(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function StudentPage() {
  const { user, sessionKey } = useAuth()
  const pathname = usePathname()
  const { organizationId } = useParams<{ organizationId?: string }>()
  const pathPrefix = currentWorkspacePrefix(pathname, '/personal')
  const organizationLearningResource = useResource<PersonalLearningFeed>(organizationId ? '/api/me/organization-learning-tasks' : null, { sessionKey, keepPreviousData: false, dedupingInterval: 15000 })
  const contestResource = useResource<ContestItem[]>(organizationId ? `/api/organizations/${organizationId}/members/activities/contests` : null, { sessionKey, keepPreviousData: false, dedupingInterval: 30000 })
  const submissionResource = useResource<SubmissionPayload>('/api/submissions?page=1&pageSize=5', { sessionKey, keepPreviousData: false, isEmpty: data => (data.submissions || []).length === 0, dedupingInterval: 15000 })
  const feedItems = organizationLearningResource.data?.items || []
  const activeAssignments = feedItems.filter(item => item.kind === 'assignment' && ['OPEN', 'OVERDUE', 'REVIEWING'].includes(item.status))
  const assignmentTasks = [...activeAssignments, ...feedItems.filter(item => item.kind === 'correction')].map(personalLearningTask)
  const trainingTasks = feedItems.filter(item => item.kind === 'training').map(personalLearningTask)

  // 首页保持打开时，比赛到点自动移入或移出待办，避免整页轮询。
  const [clockTick, updateClock] = useState(0)
  const now = Date.now()
  const contestTasks: LearningTask[] = []
  let nextChangeAt = Infinity
  for (const item of contestResource.data || []) {
    const start = Date.parse(item.startTime)
    const end = Date.parse(item.endTime)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now) continue
    const upcoming = start > now
    nextChangeAt = Math.min(nextChangeAt, upcoming ? start : end)
    contestTasks.push(contestDashboardTask({
      id: 'contest-' + item.id, title: item.title, status: upcoming ? 'SCHEDULED' : 'ONGOING', href: pathPrefix + '/contests/' + item.id,
      actionAt: item.startTime, dueAt: item.endTime, problemCount: item.problemCount,
      detail: item.problemCount + ' 道题 · ' + (upcoming ? deadline(item.startTime) + ' 开始' : deadline(item.endTime) + ' 结束'),
    }))
  }
  useEffect(() => {
    if (!Number.isFinite(nextChangeAt)) return
    const timer = window.setTimeout(() => updateClock(value => value + 1), Math.min(2_147_483_647, nextChangeAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [nextChangeAt, clockTick])

  const upcomingTasks = [
    ...feedItems.filter(item => item.kind === 'assignment' && item.status === 'SCHEDULED').map(personalLearningTask),
    ...contestTasks.filter(task => task.status === 'SCHEDULED'),
  ].sort((a, b) => Date.parse(a.actionAt || '') - Date.parse(b.actionAt || ''))
  const pendingTasks = [...assignmentTasks, ...trainingTasks, ...contestTasks.filter(task => task.status === 'ONGOING')]
    .sort((a, b) => compareDashboardTasks(a, b, now))
  const displayedTasks = pendingTasks.slice(0, 5)
  const learningResources = [organizationLearningResource, contestResource]
  const learningFeed = resolveLearningFeedAvailability(learningResources.map(resource => ({
    state: resource.state.state,
    hasData: resource.data !== undefined,
  })))
  const learningPending = learningFeed.status === 'loading'
  const learningAllFailed = learningFeed.status === 'error'
  const learningIncomplete = learningFeed.status === 'partial'
  const retryLearningFeed = () => { void organizationLearningResource.retry(); void contestResource.retry() }
  const pendingTaskCount = pendingTasks.length
  const homeworkCountKnown = organizationLearningResource.data !== undefined || ['ready', 'empty'].includes(organizationLearningResource.state.state)
  const activeCountDisplay = homeworkCountKnown ? activeAssignments.length : '—'
  const pendingTaskCountDisplay = learningFeed.status === 'ready'
    ? (organizationLearningResource.data?.hasMore ? (pendingTaskCount ? `${pendingTaskCount}+` : '—') : pendingTaskCount)
    : pendingTaskCount > 0 ? `${pendingTaskCount}+` : '—'

  return (
    <PageFrame>
      <PageHeader title={`你好，${user?.username || '同学'}`} />

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle}>现在做</h2>
          <span className={styles.sectionHint}><Link prefetch={false} href={pathPrefix + '/homeworks'}>作业</Link> · <Link prefetch={false} href={pathPrefix + '/training-sessions'}>训练</Link> · <Link prefetch={false} href={pathPrefix + '/contests'}>比赛</Link></span>
        </div>
        {learningPending && <SkeletonRegion rows={2} label="正在汇总学习任务" />}
        {learningAllFailed && <LoadError compact message="学习任务暂时无法加载，尚不能判断是否存在待办" onRetry={retryLearningFeed} />}
        {learningIncomplete && (learningFeed.hasError
          ? <LoadError compact message="部分学习任务暂时无法加载，以下内容可能不完整" onRetry={retryLearningFeed} />
          : <SkeletonRegion rows={2} label="仍在汇总其他学习任务" />)}
        <div className={styles.taskInbox}>
          {displayedTasks.map((task, index) => (
            <Link key={task.id} prefetch={false} className={styles.taskItem} href={task.href}>
              <span className={styles.taskUrgency} data-level={index === 0 ? 'urgent' : 'normal'}>
                {task.type === 'assignment' ? <ClipboardList size={16} /> : task.type === 'contest' ? <Trophy size={16} /> : <ListChecks size={16} />}
                {task.actionLabel}
              </span>
              <span><strong>{task.title}</strong><small>{task.detail}</small></span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ))}
          {learningFeed.status === 'ready' && pendingTaskCount === 0 && !organizationLearningResource.data?.hasMore &&
            <p className={styles.inboxEmpty}>当前没有待完成的作业、训练或比赛</p>}
          {(pendingTaskCount > displayedTasks.length || organizationLearningResource.data?.hasMore) &&
            <p className={styles.inboxEmpty}>更多任务请查看对应列表</p>}
        </div>
      </section>

      <div className={styles.metricGrid}>
        <div className={styles.metric}><p className={styles.metricLabel}>进行中的作业</p><p className={styles.metricValue}>{activeCountDisplay}</p>{!homeworkCountKnown && <p className={styles.metricHint}>作业数据尚未确认</p>}</div>
        <div className={styles.metric}><p className={styles.metricLabel}>待完成任务</p><p className={styles.metricValue}>{pendingTaskCountDisplay}</p><p className={styles.metricHint}>包含作业、训练和比赛</p></div>
        <div className={styles.metric}><p className={styles.metricLabel}>提交总数</p><p className={styles.metricValue}>{submissionResource.data?.total ?? '—'}</p></div>
      </div>

      <div className={upcomingTasks.length > 0 ? styles.dashboardGrid : undefined}>
        {upcomingTasks.length > 0 && <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>即将开始</h2><span className={styles.sectionHint}>不计入待完成任务</span></div>
          <div className={styles.list}>{upcomingTasks.slice(0, 5).map(task => (
            <Link prefetch={false} className={styles.listItem} key={task.id} href={task.href}>
              <span className={styles.listMain}>
                <span className={styles.listTitle}>{task.title}</span>
                <span className={styles.listMeta}>{task.type === 'assignment' && task.actionAt ? deadline(task.actionAt) + ' 开始' : task.detail}</span>
              </span>
              <span className={styles.listEnd}><StatusBadge variant="info">{task.type === 'assignment' ? '作业' : '比赛'}</StatusBadge><ArrowRight size={16} aria-hidden="true" /></span>
            </Link>
          ))}</div>
        </section>}

        <section className={styles.section}>
          <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>常用入口</h2></div>
          <div className={styles.actionList}>
            <Link prefetch={false} className={styles.actionLink} href={pathPrefix + '/teams'}><span className={styles.actionIcon}><UsersRound size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>我的团队</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href={pathPrefix + '/problem-lists'}><span className={styles.actionIcon}><ListChecks size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>题单</span></span><ArrowRight size={16} /></Link>
            <Link prefetch={false} className={styles.actionLink} href={pathPrefix + '/submissions'}><span className={styles.actionIcon}><BookOpenCheck size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>评测记录</span></span><ArrowRight size={16} /></Link>
          </div>
        </section>
      </div>
    </PageFrame>
  )
}
