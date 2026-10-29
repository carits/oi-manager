'use client'

import Link from 'next/link'
import { ArrowRight, ClipboardList, GraduationCap, Trophy, Users, UsersRound, AlertCircle, CalendarClock } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { usePathname } from 'next/navigation'
import { currentWorkspacePrefix } from '@/lib/workspacePath'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import { useResource } from '@/hooks/useResource'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import styles from '@/components/Dashboard.module.css'

type InboxTask = {
  id: string
  kind: 'join_application' | 'unassigned_learner' | 'assignment' | 'training' | 'contest'
  title: string
  href: string
  status: string
  actionLabel: string
  detail: string
  dueAt: string | null
}
type InboxTeam = { id: string; name: string; description: string | null; memberCount: number }
type OrganizationInboxPayload = {
  pendingJoinCount: number
  unassignedLearnerCount: number
  pendingTeamRequestCount: number
  pendingInvitationCount: number
  teamCount: number
  teamMemberCount: number
  assignmentCount: number
  trainingCount: number
  contestCount: number
  taskHasMore: boolean
  teamHasMore: boolean
  teams: InboxTeam[]
  tasks: InboxTask[]
}

function taskIcon(kind: InboxTask['kind']) {
  if (kind === 'join_application' || kind === 'unassigned_learner') return <AlertCircle size={16} />
  if (kind === 'assignment') return <ClipboardList size={16} />
  if (kind === 'training') return <GraduationCap size={16} />
  return <Trophy size={16} />
}

function taskLevel(task: InboxTask) {
  return task.kind === 'join_application' || task.kind === 'unassigned_learner' ||
    task.status === 'REVIEWING' || task.status === 'running' ? 'urgent' : 'normal'
}

export default function TeacherPage() {
  const { user, sessionKey } = useAuth()
  const pathname = usePathname()
  const prefix = currentWorkspacePrefix(pathname, '/personal')
  const organizationId = pathname.match(/^\/org\/([^/]+)/)?.[1] || ''
  const inboxResource = useResource<OrganizationInboxPayload>(
    '/api/organizations/' + encodeURIComponent(organizationId) + '/members/inbox',
    { sessionKey, dedupingInterval: 30000 },
  )
  const data = inboxResource.data
  const principal = user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin'
  const terms = getOrganizationTerms(user?.organizationType)

  return (
    <PageFrame>
      <PageHeader title={principal ? terms.organization + '工作概览' : '教学工作概览'} description={'你好，' + (user?.username || '老师') + '。从待处理事项开始今天的工作。'} />
      <AsyncRegion state={inboxResource.state} onRetry={inboxResource.retry} emptyText="当前没有可展示的组织工作台数据" skeletonRows={5}>
        {() => data ? <>
          <section className={styles.section}>
            <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>待处理事项</h2><span className={styles.sectionHint}>共 {data.assignmentCount + data.trainingCount + data.contestCount} 项业务事项，当前展示最近事项{data.taskHasMore ? '，可进入对应模块查看全部' : ''}</span></div>
            <div className={styles.taskInbox}>
              {data.tasks.map(item => <Link className={styles.taskItem} href={item.href} key={item.id}>
                <span className={styles.taskUrgency} data-level={taskLevel(item)}>{taskIcon(item.kind)}{item.actionLabel}</span>
                <span><strong>{item.title}</strong><small><CalendarClock size={13} /> {item.detail}</small></span>
                <ArrowRight size={16} />
              </Link>)}
              {!data.tasks.length && <p className={styles.inboxEmpty}>当前没有必须处理的事项，可以查看教学数据或准备下一项任务。</p>}
            </div>
          </section>
          <div className={styles.metricGrid}>
            <div className={styles.metric}><p className={styles.metricLabel}>负责团队</p><p className={styles.metricValue}>{data.teamCount}</p><p className={styles.metricHint}>当前组织可管理的团队总数</p></div>
            <div className={styles.metric}><p className={styles.metricLabel}>团队成员</p><p className={styles.metricValue}>{data.teamMemberCount}</p><p className={styles.metricHint}>有效团队成员关系总数</p></div>
            <div className={styles.metric}><p className={styles.metricLabel}>待处理邀请</p><p className={styles.metricValue}>{data.pendingInvitationCount + data.pendingTeamRequestCount}</p><p className={styles.metricHint}>组织邀请与团队申请</p></div>
          </div>
          <div className={styles.dashboardGrid}>
            <section className={styles.section}>
              <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>我的团队</h2><span className={styles.sectionHint}>共 {data.teamCount} 个团队{data.teamHasMore ? '，当前展示最近团队' : ''}</span><Link className={styles.sectionLink} href={prefix + '/teams'}>团队列表<ArrowRight size={14} /></Link></div>
              <div className={styles.list}>{data.teams.map(team => <Link className={styles.listItem} key={team.id} href={prefix + '/teams/' + team.id}><span className={styles.listMain}><span className={styles.listTitle}>{team.name}</span><span className={styles.listMeta}><span>{team.memberCount} 名成员</span><span>{team.description || '暂无团队说明'}</span></span></span><ArrowRight size={16} /></Link>)}</div>
              {!data.teams.length && <p className={styles.inboxEmpty}>还没有负责的团队</p>}
            </section>
            <section className={styles.section}>
              <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>开始处理</h2></div>
              <div className={styles.actionList}>
                <Link className={styles.actionLink} href={prefix + '/management?tab=students'}><span className={styles.actionIcon}><Users size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>学员</span><span className={styles.actionHint}>查找、导入和维护学员</span></span><ArrowRight size={16} /></Link>
                <Link className={styles.actionLink} href={prefix + '/homeworks'}><span className={styles.actionIcon}><ClipboardList size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>课后独立完成</span><span className={styles.actionHint}>布置作业，查看完成情况并安排订正</span></span><ArrowRight size={16} /></Link>
                <Link className={styles.actionLink} href={prefix + '/training-sessions'}><span className={styles.actionIcon}><GraduationCap size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>课堂分阶段训练</span><span className={styles.actionHint}>按阶段、分组和现场推进组织课堂训练</span></span><ArrowRight size={16} /></Link>
                <Link className={styles.actionLink} href={prefix + '/contests'}><span className={styles.actionIcon}><Trophy size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>定时竞赛</span><span className={styles.actionHint}>安排固定起止时间、榜单和规则</span></span><ArrowRight size={16} /></Link>
                <Link className={styles.actionLink} href={prefix + '/teams'}><span className={styles.actionIcon}><UsersRound size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>团队</span><span className={styles.actionHint}>管理成员、邀请和训练</span></span><ArrowRight size={16} /></Link>
                {principal && <Link className={styles.actionLink} href={prefix + '/management?tab=teachers'}><span className={styles.actionIcon}><GraduationCap size={18} /></span><span className={styles.actionText}><span className={styles.actionTitle}>{terms.coach}</span><span className={styles.actionHint}>{terms.organization}{terms.coach}与权限</span></span><ArrowRight size={16} /></Link>}
              </div>
            </section>
          </div>
        </> : null}
      </AsyncRegion>
    </PageFrame>
  )
}
