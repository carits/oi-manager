'use client'

import Link from 'next/link'
import { ArrowRight, ClipboardList, GraduationCap, Trophy, AlertCircle, CalendarClock } from 'lucide-react'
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
  pendingTeamRequestCount: number
  pendingInvitationCount: number
  teamCount: number
  teamMemberCount: number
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

const quickActions = [
  { capability: 'assignment.create', path: '/homeworks', label: '布置作业', Icon: ClipboardList },
  { capability: 'contest.manage', path: '/training-sessions', label: '开始训练', Icon: GraduationCap },
  { capability: 'contest.manage', path: '/contests', label: '创建比赛', Icon: Trophy },
]

export default function TeacherPage() {
  const { user, sessionKey } = useAuth()
  const pathname = usePathname()
  const prefix = currentWorkspacePrefix(pathname, '/personal')
  const organizationId = pathname.match(/^\/org\/([^/]+)/)?.[1] || ''
  const inboxResource = useResource<OrganizationInboxPayload>(
    '/api/organizations/' + encodeURIComponent(organizationId) + '/members/inbox',
    { sessionKey, keepPreviousData: false, dedupingInterval: 1000 },
  )
  const data = inboxResource.data
  const principal = user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin'
  const terms = getOrganizationTerms(user?.organizationType)
  const actions = quickActions.filter(action => user?.organizationCapabilities?.includes(action.capability))

  return (
    <PageFrame>
      <PageHeader title={principal ? terms.organization + '工作概览' : '教学工作概览'} description={'你好，' + (user?.username || '老师')}
        actions={actions.length > 0 && actions.map(({ path, label, Icon }) => (
          <Link key={path} prefetch={false} className={styles.createLink} href={prefix + path + '?create=1&from=overview'}>
            <Icon size={16} aria-hidden="true" />{label}
          </Link>
        ))}
      />
      <AsyncRegion state={inboxResource.state} onRetry={inboxResource.retry} emptyText="当前没有可展示的组织工作台数据" skeletonRows={5}>
        {() => data ? <>
          <section className={styles.section}>
            <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>待处理事项</h2>{data.taskHasMore && <span className={styles.sectionHint}>仅显示部分事项，更多请查看对应列表</span>}</div>
            <div className={styles.taskInbox}>
              {data.tasks.map(item => <Link prefetch={false} className={styles.taskItem} href={item.href} key={item.id}>
                <span className={styles.taskUrgency} data-level={taskLevel(item)}>{taskIcon(item.kind)}{item.actionLabel}</span>
                <span><strong>{item.title}</strong><small><CalendarClock size={13} /> {item.detail}</small></span>
                <ArrowRight size={16} />
              </Link>)}
              {!data.tasks.length && <p className={styles.inboxEmpty}>当前没有待处理事项</p>}
            </div>
          </section>
          {(data.teamCount > 0 || data.pendingInvitationCount + data.pendingTeamRequestCount > 0) && <div className={styles.metricGrid}>
            <div className={styles.metric}><p className={styles.metricLabel}>负责团队</p><p className={styles.metricValue}>{data.teamCount}</p></div>
            <div className={styles.metric}><p className={styles.metricLabel}>团队成员</p><p className={styles.metricValue}>{data.teamMemberCount}</p></div>
            <div className={styles.metric}><p className={styles.metricLabel}>待处理邀请</p><p className={styles.metricValue}>{data.pendingInvitationCount + data.pendingTeamRequestCount}</p><p className={styles.metricHint}>组织邀请与团队申请</p></div>
          </div>}
          {data.teams.length > 0 && <section className={styles.section}>
            <div className={styles.sectionHeader}><h2 className={styles.sectionTitle}>我的团队</h2>{data.teamHasMore && <span className={styles.sectionHint}>仅展示最近团队</span>}<Link prefetch={false} className={styles.sectionLink} href={prefix + '/teams'}>团队列表<ArrowRight size={14} /></Link></div>
            <div className={styles.list}>{data.teams.map(team => <Link prefetch={false} className={styles.listItem} key={team.id} href={prefix + '/teams/' + team.id}><span className={styles.listMain}><span className={styles.listTitle}>{team.name}</span><span className={styles.listMeta}><span>{team.memberCount} 名成员</span><span>{team.description || '暂无团队说明'}</span></span></span><ArrowRight size={16} /></Link>)}</div>
          </section>}
        </> : null}
      </AsyncRegion>
    </PageFrame>
  )
}
