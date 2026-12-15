'use client'

import { activityDuration, activityPeriod } from '@/lib/activityTime'
import { useContestClock } from './useContestClock'
import { useState } from 'react'
import { CalendarDays, Clock3 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import activityStyles from '@/components/activity/ActivityListCard.module.css'
import { ActivityListCard } from '@/components/activity/ActivityListCard'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { LoadError } from '@/components/ui/LoadError'
import { ContestFormModal } from './ContestFormModal'
import { typeLabel } from '../model/types'
import styles from './ContestList.module.css'
import { compareContestSchedules, contestLifecycle } from '@/lib/contestOrdering'

interface Contest { id: string; title: string; description: string | null; format: string; type: string; startTime: string; endTime: string; status: string; createdBy: string; problemCount: number; participantCount: number; createdAt: string }
interface TeamContestListProps { teamId?: string; schoolId?: string; organizationId?: string; basePath: string; isAdmin: boolean; onQuickCreateClose?: () => void; mode?: 'contest' | 'homework'; schoolRole?: 'teacher' | 'student' }
const STATUS_MAP: Record<string, string> = { upcoming: '即将开始', ongoing: '进行中', finished: '已结束' }
const FORMAT_MAP: Record<string, string> = { oi: 'OI', ioi: 'IOI', icpc: 'ICPC' }
export default function TeamContestList({ teamId, schoolId, organizationId, basePath, isAdmin, onQuickCreateClose, mode = 'contest', schoolRole = 'teacher' }: TeamContestListProps) {
  const { sessionKey } = useAuth(); const [showCreateModal, setShowCreateModal] = useState(false)
  const endpoint = organizationId
    ? '/api/organizations/' + organizationId + '/members/activities/contests'
    : '/api/teams/' + teamId + '/contests?type=' + mode
  const resource = useResource<Contest[]>(endpoint, { sessionKey, keepPreviousData: false, isEmpty: data => data.length === 0, dedupingInterval: 30000, refreshInterval: 30000 })
  const contests = resource.data ?? (resource.state.state === 'error' ? resource.state.previousData : undefined) ?? []
  const now = useContestClock(contests)
  const label = typeLabel(mode)
  if (resource.state.state === 'pending') return <SkeletonRegion rows={5} label={`${label}列表正在准备`} />
  if (resource.state.state === 'error' && !resource.state.previousData) return <LoadError message={resource.state.error.userMessage} requestId={resource.state.error.requestId} onRetry={resource.retry} />
  const ordered = [...contests].sort((a, b) => compareContestSchedules(a, b, now))
  const ongoingCount = contests.filter(t => contestLifecycle(t, now) === 'ongoing').length
  const detailPath = mode === 'contest' ? 'contests' : mode === 'homework' ? 'homeworks' : 'contests'
  return <div className={styles.panel}>
    {resource.state.state === 'error' && <LoadError compact message={resource.state.error.userMessage} requestId={resource.state.error.requestId} onRetry={resource.retry} />}
    <div className={styles.toolbar}><div className={styles.summary}><strong>{label}安排</strong><span>共 {contests.length} 场</span>{ongoingCount > 0 && <span className={styles.liveCount}>进行中 {ongoingCount}</span>}</div>{isAdmin && <div className={styles.createButton}><Button onClick={() => setShowCreateModal(true)}>创建{label}</Button></div>}</div>
    {ordered.length === 0 ? <div className={styles.empty}><strong>暂无{label}</strong></div> : <div className={activityStyles.list}>{ordered.map(contest => {
      const href = mode === 'contest'
        ? basePath + '/' + contest.id
        : basePath + '/' + teamId + '/' + detailPath + '/' + contest.id
      if (!href) return null
      const status = contestLifecycle(contest, now)
      const statusVariant = status === 'ongoing' ? 'success' : status === 'upcoming' ? 'info' : 'neutral'
      return <ActivityListCard
        key={contest.id}
        href={href}
        ariaLabel={'打开' + label + '：' + contest.title}
        title={contest.title}
        kindLabel={FORMAT_MAP[contest.format] || '比赛'}
        status={<Badge variant={statusVariant}>{STATUS_MAP[status] || '未开始'}</Badge>}
        meta={[
          <><CalendarDays size={15} />{activityPeriod(contest.startTime, contest.endTime)}</>,
          <><Clock3 size={15} />{activityDuration((Date.parse(contest.endTime) - Date.parse(contest.startTime)) / 1000)}</>,
        ]}
        stats={[{ value: contest.problemCount, label: '题目' }, { value: contest.participantCount, label: '参与人数' }]}
      />
    })}</div>}
    <ContestFormModal isOpen={isAdmin && (showCreateModal || Boolean(onQuickCreateClose))} onClose={() => { setShowCreateModal(false); onQuickCreateClose?.() }} teamId={teamId} schoolId={schoolId} organizationId={organizationId} onSaved={() => { setShowCreateModal(false); void resource.retry() }} mode={mode} />
  </div>
}
