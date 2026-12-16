'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Plus } from 'lucide-react'
import { useAuth } from '@/features/auth'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { Tabs } from '@/components/ui/Tabs'
import { StatusBadge } from '@/components/ui/Badge'
import { Empty } from '@/components/ui/Empty'
import { LoadError } from '@/components/ui/LoadError'
import { AsyncRegion } from '@/components/ui/AsyncRegion'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { useListScrollRestoration } from '@/hooks/useListScrollRestoration'
import { actOnTrainingInvitation, listAllManagedTrainingTeams, listTrainingSessions } from '../api/trainingSessionApi'
import { buildTrainingListQuery, resolveTrainingListTeamId, type TrainingListStatus } from '../model/trainingListScope'
import { readTrainingListLocation, updateTrainingListLocation, type TrainingListLocation } from '../model/trainingListLocation'
import { TrainingSetupDialog, type TrainingSetupTeam } from './TrainingSetupDialog'
import styles from './TrainingEngine.module.css'
import activityStyles from '@/components/activity/ActivityListCard.module.css'
import { ActivityListCard } from '@/components/activity/ActivityListCard'
import listStyles from './TrainingList.module.css'

type SessionDisplayState = 'RUNNING' | 'PAUSED' | 'PENDING' | 'NO_ACTIVE_STAGE'
type Session = {
  id: string; title: string; description?: string | null; state: 'IDLE' | 'RUNNING' | 'PAUSED'; displayState?: SessionDisplayState; statusRevision?: number;
  problemCount?: number; participantCount?: number; stageCount?: number; currentRound?: { name: string } | null; nextPendingRound?: { id: string; name: string } | null; teamId?: string | null; teamName?: string | null; createdAt?: string; updatedAt?: string;
}
type SessionListPayload = Awaited<ReturnType<typeof listTrainingSessions>>
type Team = TrainingSetupTeam
const resolveSessionDisplayState = (item: Session): SessionDisplayState => {
  if (item.displayState) return item.displayState
  if (item.state === 'RUNNING' || item.state === 'PAUSED') return item.state
  return item.nextPendingRound ? 'PENDING' : 'NO_ACTIVE_STAGE'
}
const statusVariant = (state: SessionDisplayState) => state === 'RUNNING' ? 'success' : state === 'PAUSED' ? 'warning' : state === 'PENDING' ? 'info' : 'neutral'
const stateLabel = (state: SessionDisplayState) => state === 'RUNNING' ? '进行中' : state === 'PAUSED' ? '已暂停' : state === 'PENDING' ? '待开始' : '暂无运行阶段'

export function TrainingSessionListPage({ organizationId, teamId }: { organizationId?: string; teamId?: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { user, sessionKey } = useAuth()
  const prefix = teamId ? 'training.' : ''
  const location = readTrainingListLocation(new URLSearchParams(searchParams.toString()), prefix)
  const listTeamId = resolveTrainingListTeamId(teamId, prefix ? location.teamId : searchParams.get('teamId'))
  const [keywordDraft, setKeywordDraft] = useState(location.keyword)
  const [setupOpen, setSetupOpen] = useState(false)
  const [invitationPage, setInvitationPage] = useState(1)
  const [invitationBusy, setInvitationBusy] = useState('')
  const [invitationError, setInvitationError] = useState('')
  const invitationBusyRef = useRef(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const busyRef = useRef(false)
  const canViewTrainingManagement = Boolean(organizationId && (user?.organizationRole === 'teacher' || user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin'))
  const teamsResource = useFeatureResource<Team[]>(`training:managed-teams:${organizationId || 'personal'}`, sessionKey, () => listAllManagedTrainingTeams(organizationId), {
    enabled: !teamId && (!organizationId || canViewTrainingManagement),
    keepPreviousData: true,
    dedupingInterval: 60000,
  })
  const teams = teamsResource.data || []
  const canCreateTraining = canViewTrainingManagement || Boolean(!organizationId && (teamId || teams.length))
  const fromOverview = Boolean(organizationId && !teamId && canViewTrainingManagement &&
    user?.organizationCapabilities?.includes('contest.manage') &&
    searchParams.get('create') === '1' && searchParams.get('from') === 'overview')
  const managerView = canCreateTraining
  const listFilter = location.status
  const query = buildTrainingListQuery({ organizationId, fixedTeamId: teamId, selectedTeamId: listTeamId, state: listFilter, page: location.page, pageSize: 20, keyword: location.keyword })
  const queryKey = `training:list:${JSON.stringify(query)}:${invitationPage}`
  const resource = useFeatureResource<SessionListPayload>(queryKey, sessionKey, async () => {
    return listTrainingSessions({ ...query, invitationPage: String(invitationPage) })
  })
  const rememberPosition = useListScrollRestoration(`${sessionKey}:${pathname}:${queryKey}`, Boolean(resource.data) && !resource.showingPreviousQuery)
  const updateLocation = useCallback((patch: Partial<TrainingListLocation>, replace = false) => {
    if (window.location.pathname !== pathname) return
    const params = updateTrainingListLocation(new URLSearchParams(window.location.search), patch, prefix)
    const href = `${pathname}${params.size ? `?${params.toString()}` : ''}${window.location.hash}`
    if (replace) window.history.replaceState(null, '', href)
    else window.history.pushState(null, '', href)
  }, [pathname, prefix])

  useEffect(() => { setKeywordDraft(location.keyword) }, [location.keyword])
  useEffect(() => {
    if (keywordDraft === location.keyword) return
    const timer = window.setTimeout(() => updateLocation({ keyword: keywordDraft }, true), 250)
    return () => window.clearTimeout(timer)
  }, [keywordDraft, location.keyword, updateLocation])
  useEffect(() => {
    if (!resource.data || resource.error || resource.showingPreviousQuery) return
    const pages = Math.max(1, resource.data.pagination.totalPages)
    if (location.page > pages) updateLocation({ page: pages }, true)
  }, [location.page, resource.data, resource.error, resource.showingPreviousQuery, updateLocation])

  const countFor = (status: TrainingListStatus) => resource.data?.stateCounts[status]
  const filterItems = [
    { value: 'ALL', label: '全部', count: countFor('ALL') },
    { value: 'RUNNING', label: '进行中', count: countFor('RUNNING') },
    { value: 'PAUSED', label: '已暂停', count: countFor('PAUSED') },
    { value: 'PENDING', label: '待开始', count: countFor('PENDING') },
    { value: 'NO_ACTIVE_STAGE', label: '暂无运行阶段', count: countFor('NO_ACTIVE_STAGE') },
  ]
  const filtered = Boolean(location.keyword || (!teamId && listTeamId))
  const emptyCopy: [string, string | undefined] = filtered ? ['没有符合条件的训练', '调整关键词或训练范围后再试。']
    : listFilter === 'ALL' ? ['还没有训练', canCreateTraining ? '点击「创建训练」开始第一场训练。' : undefined]
      : listFilter === 'RUNNING' ? ['还没有进行中的训练', undefined]
        : listFilter === 'PAUSED' ? ['没有已暂停的训练', undefined]
          : listFilter === 'PENDING' ? ['没有待开始的训练', undefined]
            : ['没有暂无运行阶段的训练', undefined]

  const openSession = (item: Session) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyId(item.id)
    rememberPosition()
    router.push(`${organizationId ? `/org/${organizationId}` : '/personal'}/training-sessions/${item.id}`)
  }
  const actionLabel = (item: Session) => item.state === 'RUNNING' || item.state === 'PAUSED' ? '进入课堂' : '进入'
  const invitationAction = async (id: string, action: 'ACCEPT' | 'REJECT') => {
    if (invitationBusyRef.current) return
    invitationBusyRef.current = true
    setInvitationBusy(id)
    setInvitationError('')
    try {
      const result = await actOnTrainingInvitation(id, { action })
      if (!result.ok) throw result.error
      await resource.retry()
    } catch (error) {
      setInvitationError(publicErrorMessage(error, '邀请处理未完成，请刷新列表确认状态后再试'))
    } finally {
      invitationBusyRef.current = false
      setInvitationBusy('')
    }
  }
  const sessionFacts = (item: Session) => item.teamName || (organizationId ? '校级训练' : '个人团队')
  const sessionProgress = (item: Session) => {
    const display = resolveSessionDisplayState(item)
    if (item.currentRound) return `当前阶段：${item.currentRound.name}`
    if (display === 'PENDING' && item.nextPendingRound) return `待开始阶段：${item.nextPendingRound.name}`
    if (item.nextPendingRound) return `下一阶段：${item.nextPendingRound.name} · 共 ${item.stageCount || 0} 个阶段`
    return `共 ${item.stageCount || 0} 个阶段`
  }

  return <PageFrame className={styles.trainingListFrame}>
    <PageHeader title="训练" actions={canCreateTraining ? <Button icon={<Plus size={17} />} onClick={() => setSetupOpen(true)}>创建训练</Button> : undefined} />
    {invitationError && <LoadError compact message={invitationError} onRetry={() => void resource.retry()} />}
    {!resource.showingPreviousQuery && Boolean(resource.data?.invitations.total) && <Section title="待接受的训练邀请">
      <div className={styles.sessionGrid}>{resource.data!.invitations.items.map(invitation => <article className={styles.sessionCard} key={invitation.id}>
        <h3>{invitation.title}</h3>
        <div className={styles.actions}>
          <Button disabled={Boolean(invitationBusy) || resource.showingPreviousQuery} loading={invitationBusy === invitation.id} onClick={() => void invitationAction(invitation.id, 'ACCEPT')}>接受邀请</Button>
          <Button variant="outline" disabled={Boolean(invitationBusy) || resource.showingPreviousQuery} onClick={() => void invitationAction(invitation.id, 'REJECT')}>拒绝</Button>
        </div>
      </article>)}</div>
      {resource.data!.invitations.totalPages > 1 && <div className={styles.pagination}>
        <span>共 {resource.data!.invitations.total} 个邀请 · 第 {resource.data!.invitations.page} 页</span>
        <Button variant="secondary" disabled={resource.data!.invitations.page <= 1 || Boolean(invitationBusy) || resource.showingPreviousQuery} onClick={() => setInvitationPage(resource.data!.invitations.page - 1)}>上一页邀请</Button>
        <Button variant="secondary" disabled={resource.data!.invitations.page >= resource.data!.invitations.totalPages || Boolean(invitationBusy) || resource.showingPreviousQuery} onClick={() => setInvitationPage(resource.data!.invitations.page + 1)}>下一页邀请</Button>
      </div>}
    </Section>}
    <Tabs label={managerView ? '训练状态' : '我的训练状态'} value={listFilter} onChange={value => updateLocation({ status: value as TrainingListStatus })} items={filterItems} />
    <div className={listStyles.filters} role="search" aria-label="筛选训练">
      <FormField label="搜索训练"><Input type="search" aria-label="搜索训练" placeholder="搜索训练" value={keywordDraft} maxLength={200} onChange={event => setKeywordDraft(event.target.value)} /></FormField>
      {managerView && !teamId && <FormField label="训练范围"><Select aria-label="筛选团队" value={listTeamId} disabled={teamsResource.isLoading} onChange={event => updateLocation({ teamId: event.target.value })}>
        <option value="">全部训练范围</option>{organizationId && <option value="organization">校级训练</option>}
        {listTeamId && listTeamId !== 'organization' && !teams.some(team => team.id === listTeamId) && <option value={listTeamId}>当前链接指定的团队</option>}
        {teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}
      </Select></FormField>}
    </div>
    {teamsResource.error && <LoadError compact message={`训练列表仍可使用；团队筛选暂不可用：${teamsResource.error.userMessage}`} onRetry={() => void teamsResource.retry()} />}
    <Section title={managerView ? '训练列表' : '我的训练'} description={resource.data ? `共 ${resource.data.pagination.total} 个` : undefined}>
      <AsyncRegion state={resource.state} onRetry={() => void resource.retry()}>{(data, refreshing) => <div aria-busy={refreshing}>
        {refreshing && <p className={listStyles.notice} role="status">{resource.showingPreviousQuery ? '正在更新筛选结果，暂时显示上一次列表…' : '正在更新训练列表…'}</p>}
        {resource.error && <p className={listStyles.notice}>以下为上一次成功获取的列表，可能不是最新结果。</p>}
        {!data.items.length ? <Empty title={emptyCopy[0]} description={emptyCopy[1]} action={filtered
          ? <Button variant="secondary" onClick={() => { setKeywordDraft(''); updateLocation({ keyword: '', teamId: '' }) }}>清空筛选</Button>
          : canCreateTraining && (listFilter === 'ALL' || listFilter === 'RUNNING') ? <Button icon={<Plus size={16} />} onClick={() => setSetupOpen(true)}>创建训练</Button> : undefined} />
          : <div className={activityStyles.list}>{data.items.map(item => {
            const display = resolveSessionDisplayState(item)
            return <ActivityListCard
            key={item.id}
            href={(organizationId ? '/org/' + organizationId : '/personal') + '/training-sessions/' + item.id}
            ariaLabel={actionLabel(item) + '：' + item.title}
            title={item.title}
            status={<StatusBadge variant={statusVariant(display)}>{stateLabel(display)}</StatusBadge>}
            description={item.description || undefined}
            meta={[<>{sessionFacts(item)}</>, <>{sessionProgress(item)}</>]}
            stats={[{ value: item.problemCount || 0, label: '题目' }, { value: item.participantCount || 0, label: '参与人数' }]}
            onClick={event => {
              if (busyRef.current || resource.showingPreviousQuery) {
                event.preventDefault()
                return
              }
              event.preventDefault()
              openSession(item)
            }}
          />
          })}</div>}
        {data.pagination.totalPages > 1 && <div className={styles.pagination}><span>共 {data.pagination.total} 个 · 第 {location.page}/{Math.max(1, data.pagination.totalPages)} 页</span><div className={styles.actions}>
          <Button size="sm" variant="secondary" disabled={location.page <= 1 || resource.showingPreviousQuery} onClick={() => updateLocation({ page: location.page - 1 })}>上一页</Button>
          <Button size="sm" variant="secondary" disabled={location.page >= data.pagination.totalPages || resource.showingPreviousQuery} onClick={() => updateLocation({ page: location.page + 1 })}>下一页</Button>
        </div></div>}
      </div>}</AsyncRegion>
    </Section>
    <TrainingSetupDialog
      key={organizationId || teamId || 'personal'}
      isOpen={setupOpen || fromOverview} organizationId={organizationId} fixedTeamId={teamId}
      teams={teams} fromOverview={fromOverview}
      onClose={() => {
        setSetupOpen(false)
        if (fromOverview) router.replace(`/org/${organizationId}/overview`)
      }}
      onPublished={() => { setSetupOpen(false); return resource.retry() }}
    />
  </PageFrame>
}
