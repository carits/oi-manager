'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowRight, CalendarClock, ListChecks } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { useResource } from '@/hooks/useResource'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Badge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { compareContestSchedules, contestLifecycle } from '@/lib/contestOrdering'
import styles from '@/components/TrainingIndex.module.css'

interface ContestItem {
  id: number | string
  source?: 'team' | 'school'
  title: string
  startTime: string
  endTime: string
  status: string
  problemCount: number
}

type StatusFilter = 'all' | 'ongoing' | 'upcoming' | 'finished'

const statusMeta = {
  ongoing: { label: '进行中', variant: 'success' as const },
  upcoming: { label: '即将开始', variant: 'info' as const },
  finished: { label: '已结束', variant: 'neutral' as const },
}

const formatTime = (value: string) => new Date(value).toLocaleString('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

export function ParticipantContestList({ endpoint, basePath, organizationLabel }: {
  endpoint: string
  basePath: string
  organizationLabel?: string
}) {
  const { sessionKey } = useAuth()
  const router = useRouter()
  const searchParams = useSearchParams()
  const rawStatus = searchParams.get('status') as StatusFilter | null
  const activeStatus: StatusFilter = ['ongoing', 'upcoming', 'finished'].includes(rawStatus || '') ? rawStatus! : 'all'
  const resource = useResource<ContestItem[]>(endpoint, { sessionKey, keepPreviousData: false, dedupingInterval: 30000 })
  const contests = resource.data || []
  const now = Date.now()
  const visible = contests
    .filter(item => activeStatus === 'all' || contestLifecycle(item, now) === activeStatus)
    .sort((a, b) => compareContestSchedules(a, b, now))

  const setStatus = (status: StatusFilter) => {
    const params = new URLSearchParams(searchParams.toString())
    status === 'all' ? params.delete('status') : params.set('status', status)
    router.replace(`${basePath}${params.size ? `?${params}` : ''}`, { scroll: false })
  }

  return (
    <PageFrame>
      <PageHeader title="比赛" />
      <Tabs label="比赛状态" value={activeStatus} onChange={setStatus} items={[{ value: 'all', label: '全部', count: contests.length }, { value: 'ongoing', label: '进行中' }, { value: 'upcoming', label: '即将开始' }, { value: 'finished', label: '已结束' }]} />
      <AsyncRegion state={resource.state} onRetry={resource.retry} emptyText={organizationLabel ? '当前没有比赛' : '当前没有个人比赛'} skeletonRows={5}>
        {(_, refreshing) => visible.length === 0
          ? <div className={styles.empty}>当前筛选下没有比赛</div>
          : <div className={styles.list} aria-busy={refreshing || undefined}>{visible.map(item => {
              const status = statusMeta[contestLifecycle(item, now)]
              return (
                <Link prefetch={false} key={item.id} className={styles.item} href={`${basePath}/${item.id}`}>
                  <span className={styles.itemMain}>
                    <span className={styles.itemTitle}>{item.title}</span>
                    <span className={styles.itemMeta}>
                      <span><CalendarClock size={14} />{formatTime(item.startTime)} 至 {formatTime(item.endTime)}</span>
                      <span><ListChecks size={14} />{item.problemCount} 题</span>
                      {organizationLabel && item.source === 'school' && <span>{organizationLabel}范围</span>}
                    </span>
                  </span>
                  <span className={styles.itemEnd}><Badge variant={status.variant}>{status.label}</Badge><ArrowRight size={17} /></span>
                </Link>
              )
            })}</div>}
      </AsyncRegion>
    </PageFrame>
  )
}
