'use client'

import { activityPeriod, activityClock } from '@/lib/activityTime'
import { localDateTimeZoneLabel, localDateTimeToIso, toLocalDateTimeInput } from '@/lib/localDateTime'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useRef, useState } from 'react'
import unifiedStyles from './ContestDetailPage.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { DetailDialog, FormDialog } from '@/components/ui/Dialogs'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { AsyncRegion, SkeletonRegion } from '@/components/ui/AsyncRegion'
import { LoadError } from '@/components/ui/LoadError'
import { useResource } from '@/hooks/useResource'
import { useSubmissionLanguageChoices } from '@/features/problem/api/useSubmissionLanguageChoices'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { useAuth } from '@/features/auth'
import { contestProblemSource } from './problem-label'
import {
  ACTIVITY_CONTENT_TABS,
  ActivityContentTabs,
  ActivityMaterialsPanel,
  type ActivityContentTab,
} from '@/features/activity-content'
import { isContestFinished, typeLabel, formatLabel as formatLabelFn } from '../model/types'
import { listHref, resourceHref } from '@/features/workspace'

import { useContestDetail } from '../api/useContestDetail'
import { useContestRank } from '../api/useContestRank'
import { useContestSubmissions } from '../api/useContestSubmissions'
import { useContestActions } from '../api/useContestActions'
import { createContestMakeupHomework, listContestSubmissionUsers, updateContestSubmissionIo } from '../api/contestApi'

import { ContestRejudgeModal } from './components/ContestRejudgeModal'
import { ContestRankingSubmissionsModal } from './components/ContestRankingSubmissionsModal'
import { ContestContentSelectionModal } from './components/ContestContentSelectionModal'
import { ContestContentEditorModal, type EditableContestContent } from './components/ContestContentEditorModal'
import { TrainingRatingPanel } from '@/features/contest-rating'
import { Bell, BookOpenCheck, Edit3, FilePlus2, LockKeyhole, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SubmissionIoFields, SubmissionCodeDialog } from '@/features/submission'
import styles from './ContestDetail.module.css'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'

const validTabs = ACTIVITY_CONTENT_TABS.map(item => item.value)

const ContestProblemList = dynamic(
  () => import('./components/ContestProblemList').then(module => module.ContestProblemList),
  { loading: () => <SkeletonRegion rows={6} /> },
)
const ContestProblemDetail = dynamic(
  () => import('./components/ContestProblemDetail').then(module => module.ContestProblemDetail),
  { loading: () => <SkeletonRegion rows={8} /> },
)
const ContestRankTable = dynamic(
  () => import('./components/ContestRankTable').then(module => module.ContestRankTable),
  { loading: () => <SkeletonRegion rows={6} /> },
)
const ContestSubmissionPanel = dynamic(
  () => import('./components/ContestSubmissionPanel').then(module => module.ContestSubmissionPanel),
  { loading: () => <SkeletonRegion rows={6} /> },
)
const ContestSolutionPanel = dynamic(
  () => import('./components/ContestSolutionPanel').then(module => module.ContestSolutionPanel),
  { loading: () => <SkeletonRegion rows={5} /> },
)
const SubmissionDetailModal = dynamic(
  () => import('@/features/submission').then(module => module.SubmissionDetailModal),
)
const ContestFormModal = dynamic(
  () => import('./ContestFormModal').then(module => module.ContestFormModal),
)

interface ContestDetailPageProps {
  basePath: string
  teamIdOverride?: string
  contestIdOverride?: string
}

export function ContestDetailPage({ basePath, teamIdOverride, contestIdOverride }: ContestDetailPageProps) {
  const params = useParams()
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { user, sessionKey } = useAuth()
  const toast = useToast()
  const contestId = contestIdOverride || (params.tid || params.cid || params.id) as string
  const isTeamScopedPath = pathname.includes('/teams/') || pathname.includes('/team/')
  const teamId = teamIdOverride || (isTeamScopedPath ? (params.id as string) : undefined)
  const organizationId = pathname.match(/^\/org\/([^/]+)/)?.[1]
  const canViewCanonicalProblems = !organizationId || ['platform_admin', 'super_admin'].includes(user?.accountRole || '')
    || ['teacher', 'school_principal', 'organization_admin'].includes(user?.organizationRole || '')
  const platformBasePath = pathname.startsWith('/admin/') ? '/admin' as const : '/platform-admin' as const
  const navigationContext = {
    workspace: pathname.startsWith('/personal/')
      ? 'personal' as const
      : pathname.startsWith('/platform-admin/') || pathname.startsWith('/admin/')
        ? 'platform' as const
        : 'organization' as const,
    organizationId,
    platformBasePath,
    accountRole: user?.accountRole || 'user',
    organizationRole: user?.organizationRole || undefined,
  }

  const requestedTab = searchParams.get('tab') as ActivityContentTab | null
  const initialTab = requestedTab && validTabs.includes(requestedTab) ? requestedTab : searchParams.get('problem') ? 'problems' : 'problemList'
  const [activeTab, setActiveTab] = useState<ActivityContentTab>(initialTab)
  const pendingNavigationQuery = useRef<string | null>(null)
  const appliedNavigationQuery = useRef<string | null>(null)
  const [timeDisplay, setTimeDisplay] = useState('')
  const [showMakeupModal, setShowMakeupModal] = useState(false)
  const [makeupTitle, setMakeupTitle] = useState('')
  const [makeupStartTime, setMakeupStartTime] = useState('')
  const [makeupEndTime, setMakeupEndTime] = useState('')
  const [makeupDirty, setMakeupDirty] = useState(false)
  const creatingMakeup = useRef(false)
  const [makeupLoading, setMakeupLoading] = useState(false)
  const [showRejudgeModal, setShowRejudgeModal] = useState(false)
  const [ioSettingsProblemId, setIoSettingsProblemId] = useState<string | null>(null)
  const [ioSettings, setIoSettings] = useState({ inputFilename: null as string | null, outputFilename: null as string | null })
  const [ioSaving, setIoSaving] = useState(false)
  const [showContentSelectionModal, setShowContentSelectionModal] = useState(false)
  const [editingContestContent, setEditingContestContent] = useState<EditableContestContent | null>(null)
  const [rejudgeUsers, setRejudgeUsers] = useState<Array<{ id: string; username: string; displayName?: string }>>([])
  const [rejudgeUsersLoading, setRejudgeUsersLoading] = useState(false)
  const [rankingSubmissionContext, setRankingSubmissionContext] = useState<{
    userId: string
    userName?: string
    username?: string
    contestProblemId: string
    problemAlias: string
  } | null>(null)

  const loadRejudgeUsers = useCallback(async () => {
    setRejudgeUsersLoading(true)
    try {
      const data = await listContestSubmissionUsers(contestId)
      setRejudgeUsers(data.users.map(user => ({ ...user, id: String(user.id) })))
    } catch (error) {
      toast.error(publicErrorMessage(error, '重判用户列表加载失败'))
    } finally {
      setRejudgeUsersLoading(false)
    }
  }, [toast, contestId])

  const navigateContent = (tab: ActivityContentTab, problemId?: string | null) => {
    setActiveTab(tab)
    const next = new URLSearchParams(pendingNavigationQuery.current ?? searchParams.toString())
    next.set('tab', tab)
    if (problemId) next.set('problem', problemId)
    const href = `${pathname}?${next}`
    pendingNavigationQuery.current = next.toString()
    if (typeof window !== 'undefined') window.history.pushState(null, '', href)
    else router.push(href, { scroll: false })
  }
  const selectTab = (tab: ActivityContentTab) => navigateContent(tab)

  const {
    contest, problems, selectedProblemId, setSelectedProblemId,
    problemDetail, problemDetailState, retryProblemDetail,
    problemListData, problemListState, loadProblemListData,
    loading, error, refresh, refreshError,
    selectedStatementId, setSelectedStatementId,
    noteContent, setNoteContent, noteSaving,
    noteLastSaved,
    noteEditMode, setNoteEditMode,
    editModeActive, setEditModeActive,
    recordContent, setRecordContent, recordSaving,
    recordLastSaved,
    recordEditMode, setRecordEditMode,
    saveNoteNow, saveRecordNow,
  } = useContestDetail(contestId, activeTab, sessionKey)

  useEffect(() => {
    if (loading || !contest) return
    const query = searchParams.toString()
    if (pendingNavigationQuery.current !== null && pendingNavigationQuery.current !== query) return
    pendingNavigationQuery.current = null
    if (appliedNavigationQuery.current === query) return
    appliedNavigationQuery.current = query
    const tab = searchParams.get('tab') as ActivityContentTab | null
    const problemId = searchParams.get('problem')
    setActiveTab(tab && validTabs.includes(tab) ? tab : problemId ? 'problems' : 'problemList')
    const target = problems.find(problem => String(problem.id) === problemId)?.id || problems[0]?.id || null
    setSelectedProblemId(target)
  }, [contest, loading, problems, searchParams, setSelectedProblemId])

  const selectProblem = (problemId: string | number) => {
    const problem = problems.find(item => String(item.id) === String(problemId))
    if (!problem) return
    setSelectedProblemId(problem.id)
    navigateContent('problems', String(problem.id))
  }

  const canViewRanking = contest ? contest.type !== 'homework' || contest.isAdmin : !pathname.includes('/homeworks/')
  const rankingTab = canViewRanking ? activeTab : 'problems'
  const { rankingData, rankingState, refreshRanking } = useContestRank(contestId, rankingTab, sessionKey)

  const sub = useContestSubmissions(contestId, activeTab)

  const actions = useContestActions(
    contestId, contest, basePath, teamId,
    selectedProblemId, problems, activeTab,
  )

  const solutionsResource = useResource<Record<string, {
    content: string; visible: boolean; source?: 'contest' | 'problem';
    solutionType?: string; solutionPdfUrl?: string; fileUrl?: string | null;
    format?: string; snapshotId?: string
  }>>(
    activeTab === 'solutions' ? `/api/contests/${contestId}/solutions` : null,
    { dedupingInterval: 30000, isEmpty: () => false, sessionKey },
  )

  const isFinished = contest ? isContestFinished(contest) : false
  const status = isFinished ? 'finished' : contest?.runtimeStatus || contest?.status
  const isUpcoming = status === 'upcoming'
  const hideContent = isUpcoming && !contest?.isAdmin
  const selectedProblem = problems.find(p => p.id === selectedProblemId)
  const languageChoices = useSubmissionLanguageChoices(
    actions.showSubmitModal && selectedProblem
      ? '/api/contests/' + encodeURIComponent(contestId) + '/problems/' + encodeURIComponent(selectedProblem.id) + '/detail?includeLanguages=1'
      : null,
    actions.submitLanguage, actions.setSubmitLanguage,
  )

  useEffect(() => {
    if (contest && !canViewRanking && activeTab === 'ranking') {
      const next = new URLSearchParams(searchParams.toString())
      next.delete('tab')
      setActiveTab('problems')
      const href = `${pathname}${next.size ? `?${next}` : ''}`
      if (typeof window !== 'undefined') window.history.replaceState(null, '', href)
      else router.replace(href, { scroll: false })
    }
  }, [activeTab, canViewRanking, pathname, router, searchParams, contest])

  // Countdown timer + status boundary detection
  useEffect(() => {
    if (!contest || status === 'finished') return
    const start = new Date(contest.startTime)
    const end = new Date(contest.endTime)
    let refreshed = false

    const update = () => {
      const now = new Date()
      // Detect status boundary: time crossed but frontend state is stale
      if (!refreshed) {
        if (status === 'upcoming' && now >= start) {
          refresh()
          refreshed = true
        } else if (status === 'ongoing' && now > end) {
          refresh()
          refreshed = true
        }
      }
      const target = now < start ? start : end
      const remaining = Math.ceil((target.getTime() - now.getTime()) / 1000)
      setTimeDisplay(now > end ? '已结束' : (now < start ? '距开始 ' : '剩余 ') + activityClock(remaining))
    }
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [contest, refresh, status])

  useUnsavedChanges(`contest-detail:${contestId}`, noteSaving || recordSaving, `${noteSaving}:${recordSaving}`)

  // Wire submit code → set detail submission id
  const handleSubmitCode = async () => {
    const submissionId = await actions.handleSubmitCode()
    if (submissionId != null) {
      if (activeTab === 'submissions') {
        sub.setSubmissionsPage(1)
      }
      refresh()
      sub.setDetailSubmissionId(submissionId)
    }
  }

  // ========== Loading / Error ==========

  const initialTitle = pathname.includes('/homeworks/')
    ? '作业详情'
    : pathname.includes('/contests/')
      ? '比赛详情'
      : '训练详情'
  const initialListHref = pathname.includes('/homeworks/')
    ? listHref('homework', navigationContext)
    : pathname.includes('/contests/')
      ? listHref('contest', navigationContext)
      : basePath

  if (loading) {
    return (
      <PageFrame width="workbench"><PageHeader title={initialTitle} breadcrumbs={[{ label: typeLabel(pathname.includes('/homeworks/') ? 'homework' : pathname.includes('/contests/') ? 'contest' : 'contest'), href: initialListHref }, { label: '详情' }]} /><div className={styles.tabBar}><ActivityContentTabs label="详情分区" value={activeTab} onChange={() => undefined} problemListVisible rankingVisible={!pathname.includes('/homeworks/')} /></div><SkeletonRegion rows={8} label="内容正在准备" /></PageFrame>
    )
  }

  if (error || !contest) {
    return (
      <PageFrame><PageHeader title={initialTitle} breadcrumbs={[{ label: '活动', href: initialListHref }, { label: '详情' }]} /><LoadError message={error || '内容不存在'} onRetry={refresh} onBack={() => router.back()} /></PageFrame>
    )
  }

  // ========== Derived ==========

  const fmtLabel = formatLabelFn(contest.format)
  const tl = typeLabel(contest.type)
  const backTab =
    contest.type === 'contest' ? 'mock' :
    contest.type === 'homework' ? 'homeworks' :
    'contest'
  const backUrl = teamId
    ? `${basePath}/${teamId}?tab=${backTab}`
    : contest.type === 'homework'
      ? listHref('homework', navigationContext)
      : contest.type === 'contest'
        ? listHref('contest', navigationContext)
        : `${basePath}?tab=contest`
  const makeupStart = localDateTimeToIso(makeupStartTime)
  const makeupEnd = localDateTimeToIso(makeupEndTime)
  const makeupError = !makeupTitle.trim() ? '请填写作业标题'
    : !makeupStart || !makeupEnd ? '请选择开始和结束时间'
    : makeupEnd <= makeupStart ? '结束时间必须晚于开始时间' : ''
  function openMakeup() {
    if (!contest) return
    const start = new Date()
    const end = new Date(start)
    end.setDate(end.getDate() + 7)
    setMakeupTitle(contest.title.slice(0, 193) + ' - 补题练习')
    setMakeupStartTime(toLocalDateTimeInput(start))
    setMakeupEndTime(toLocalDateTimeInput(end))
    setMakeupDirty(false)
    setShowMakeupModal(true)
  }
  async function submitMakeup() {
    if (creatingMakeup.current || makeupError) return
    creatingMakeup.current = true
    setMakeupLoading(true)
    try {
      const res = await createContestMakeupHomework(contestId, {
        title: makeupTitle.trim(), startTime: makeupStart, endTime: makeupEnd,
      })
      if (!res.ok) throw res.error
      setShowMakeupModal(false)
      const href = resourceHref('homework', navigationContext, res.data.id)
      if (href) router.push(href)
      else toast.success('已创建补题作业')
    } catch (err: unknown) {
      toast.error(publicErrorMessage(err, '创建失败'))
    } finally {
      creatingMakeup.current = false
      setMakeupLoading(false)
    }
  }

  // ========== Render ==========

  return (
    <div className={styles.page}>
      <div className={styles.headerArea}>
        <div className={styles.hero}>
          <div className={styles.eyebrow}>{contest.sourceContestId && <StatusBadge variant="info">补题练习</StatusBadge>}<StatusBadge variant={status === 'ongoing' ? 'success' : status === 'upcoming' ? 'info' : 'neutral'}>{status === 'upcoming' ? '即将开始' : status === 'ongoing' ? '进行中' : '已结束'}</StatusBadge>
            <span>{fmtLabel} · {contest.problemCount} 题</span>
            <span>{activityPeriod(contest.startTime, contest.endTime)}</span>
          </div>
          <PageHeader
            title={contest.title}
            breadcrumbs={[{ label: tl, href: backUrl }]}
            actions={<div className={styles.actions}>
              {!isFinished && <span className={styles.countdown}>{timeDisplay}</span>}
              {contest.isAdmin && isFinished && contest.organizationId && contest.type === 'contest' && contest.problemCount > 0 &&
                <Button variant="outline" icon={<FilePlus2 size={16} />} onClick={openMakeup}>创建补题作业</Button>}
              {contest.isAdmin && <Button variant="secondary" icon={<Edit3 size={16} />} onClick={() => actions.setShowEditModal(true)}>编辑</Button>}
            </div>}
          />
          {contest.isAdmin && <details className={styles.management}>
            <summary>更多管理操作</summary>
            <div>
              <Button variant="outline" icon={<BookOpenCheck size={16} />} onClick={() => router.push(`${pathname.replace(/\/$/, '')}/statements`)}>题面选择</Button>
              <Button variant="outline" icon={<RotateCcw size={16} />} onClick={() => setShowRejudgeModal(true)}>重测</Button>
              <Button variant="danger" icon={<Trash2 size={16} />} onClick={() => actions.setShowDeleteConfirm(true)}>删除</Button>
            </div>
          </details>}
        </div>
      </div>

      {/* Announcement */}
      {contest.description && (
        <div className={styles.announcement} role="region" aria-label={`${tl}公告`}>
          <div className={styles.announcementContent}><Bell size={18} aria-hidden="true" /><p className={styles.announcementText}><strong>公告：</strong>{contest.description}</p></div>
        </div>
      )}

      {/* Tab Bar */}
      <div className={styles.tabBar}>
        <ActivityContentTabs
          label={`${tl}内容`}
          value={activeTab}
          onChange={selectTab}
          rankingVisible={canViewRanking}
          problemListVisible
        />
      </div>

      {/* Main Content */}
      <div className={styles.content}>
        {refreshError && (
          <LoadError
            compact
            message={refreshError.userMessage}
            requestId={refreshError.requestId}
            onRetry={refresh}
          />
        )}
        {hideContent && activeTab !== 'attachments' ? (
          <div className={styles.locked}>
            <div className={styles.lockedInner}><LockKeyhole size={36} aria-hidden="true" />
            <h2 className={unifiedStyles.u1}>{tl}尚未开始</h2>
            <p className={unifiedStyles.u2}>
              开始后自动显示题目。
            </p>
            </div>
          </div>
        ) : (
        <>
        {activeTab === 'problemList' && (
          <AsyncRegion state={problemListState} onRetry={loadProblemListData}>
            {(data) => <ContestProblemList
              problemListData={data}
              contest={contest}
              basePath={basePath}
              canViewCanonicalProblems={canViewCanonicalProblems}
              onSelectProblem={selectProblem}
            />}
          </AsyncRegion>
        )}
        {activeTab === 'problems' && (
          <ContestProblemDetail
            problems={problems}
            selectedProblemId={selectedProblemId}
            setSelectedProblemId={selectProblem}
            problemDetail={problemDetail}
            problemDetailState={problemDetailState}
            retryProblemDetail={retryProblemDetail}
            selectedStatementId={selectedStatementId}
            setSelectedStatementId={setSelectedStatementId}
            contest={contest}
            source={contestProblemSource(problemListData.find(problem => problem.id === selectedProblemId), basePath, canViewCanonicalProblems)}
            noteContent={noteContent}
            setNoteContent={setNoteContent}
            noteSaving={noteSaving}
            noteLastSaved={noteLastSaved}
            noteEditMode={noteEditMode}
            setNoteEditMode={setNoteEditMode}
            editModeActive={editModeActive}
            setEditModeActive={setEditModeActive}
            recordContent={recordContent}
            setRecordContent={setRecordContent}
            recordSaving={recordSaving}
            recordLastSaved={recordLastSaved}
            recordEditMode={recordEditMode}
            setRecordEditMode={setRecordEditMode}
            trainingStatus={status as 'upcoming' | 'ongoing' | 'finished'}
            onSubmitClick={() => actions.setShowSubmitModal(true)}
            onManageContentClick={() => setShowContentSelectionModal(true)}
            onConfigureIo={() => {
              setIoSettings(problemDetail?.submissionIo || { inputFilename: null, outputFilename: null })
              setIoSettingsProblemId(selectedProblemId)
            }}
            onEditStatement={statement => selectedProblem && setEditingContestContent({
              kind: 'statement', contestProblemId: selectedProblem.id,
              label: statement.name || selectedProblem.alias || '当前题面', format: statement.format,
              content: statement.content, fileUrl: statement.fileUrl,
            })}
            scopeKey={`${sessionKey}:${organizationId || 'personal'}`}
            saveNoteNow={saveNoteNow}
            saveRecordNow={saveRecordNow}
          />
        )}

        {activeTab === 'submissions' && (
          <ContestSubmissionPanel
            contest={contest}
            problems={problems}
            submissions={sub.submissions}
            submissionsPage={sub.submissionsPage}
            submissionsTotal={sub.submissionsTotal}
            filterProblemId={sub.filterProblemId}
            setFilterProblemId={sub.setFilterProblemId}
            filterUsername={sub.filterUsername}
            setFilterUsername={sub.setFilterUsername}
            filterResult={sub.filterResult}
            setFilterResult={sub.setFilterResult}
            filterLanguage={sub.filterLanguage}
            setFilterLanguage={sub.setFilterLanguage}
            setSubmissionsPage={sub.setSubmissionsPage}
            resetFilters={sub.resetFilters}
            onViewSubmission={(id) => sub.setDetailSubmissionId(id)}
            onLanguageClick={(id) => sub.setDetailSubmissionId(id)}
            onOpenProblem={selectProblem}
            loading={sub.loading}
            error={sub.error}
            onRetry={() => { void sub.retry() }}
          />
        )}

        {activeTab === 'solutions' && (
          <AsyncRegion state={solutionsResource.state} onRetry={solutionsResource.retry}>
            {(allSolutions) => (
              <ContestSolutionPanel
                contest={contest}
                problems={problems}
                allSolutions={allSolutions}
                onEditSolution={(problem, solution) => setEditingContestContent({
                  kind: 'solution', contestProblemId: problem.id,
                  label: problem.alias || problem.problemTitle || '当前题解',
                  format: solution.format || solution.solutionType || 'markdown', content: solution.content,
                  fileUrl: solution.fileUrl || solution.solutionPdfUrl || null,
                })}
              />
            )}
          </AsyncRegion>
        )}

        {activeTab === 'attachments' && (
          <ActivityMaterialsPanel kind="contest" id={contestId}
            scopeKey={`${sessionKey}:${organizationId || 'personal'}`} refreshKey={status} />
        )}

        {activeTab === 'ranking' && canViewRanking && (
          <div className={styles.rankingStack}>
            {contest.type === 'contest' && (
              <TrainingRatingPanel
                trainingId={contestId}
                training={contest}
                onChanged={async () => { await refresh(); refreshRanking() }}
              />
            )}
            <AsyncRegion state={rankingState} onRetry={refreshRanking}>
              {(data) => (
                <ContestRankTable
                  rankingData={data}
                  currentUserId={user?.userId == null ? undefined : String(user.userId)}
                  canViewOtherSubmissions={contest.isAdmin}
                  onOpenSubmissions={setRankingSubmissionContext}
                />
              )}
            </AsyncRegion>
          </div>
        )}
        </>
        )}
      </div>

      {selectedProblem && (
        <ContestContentSelectionModal
          isOpen={showContentSelectionModal}
          onClose={() => setShowContentSelectionModal(false)}
          contestId={contestId}
          contestProblemId={selectedProblem.id}
          problemLabel={`${selectedProblem.alias || ''}${selectedProblem.problemTitle ? ` · ${selectedProblem.problemTitle}` : ''}` || '当前题目'}
          onSaved={async () => { await retryProblemDetail(); refresh() }}
        />
      )}

      <ContestContentEditorModal
        isOpen={editingContestContent !== null}
        contestId={contestId}
        value={editingContestContent}
        onClose={() => setEditingContestContent(null)}
        onSaved={async kind => {
          if (kind === 'statement') await retryProblemDetail()
          else await solutionsResource.retry()
        }}
      />

      <ContestRejudgeModal
        isOpen={showRejudgeModal}
        onClose={() => setShowRejudgeModal(false)}
        trainingTitle={contest.title}
        contestId={contestId}
        problems={problems}
        users={rejudgeUsers}
        usersLoading={rejudgeUsersLoading}
        onLoadUsers={loadRejudgeUsers}
        onSuccess={async () => { await sub.retry(); refreshRanking(); refresh() }}
      />
      <ContestRankingSubmissionsModal
        isOpen={rankingSubmissionContext !== null}
        onClose={() => setRankingSubmissionContext(null)}
        contestId={contestId}
        contest={contest}
        userId={rankingSubmissionContext?.userId || ''}
        userName={rankingSubmissionContext?.userName}
        username={rankingSubmissionContext?.username}
        contestProblemId={rankingSubmissionContext?.contestProblemId || ''}
        problemAlias={rankingSubmissionContext?.problemAlias || ''}
        onViewSubmission={id => sub.setDetailSubmissionId(id)}
      />
      {/* Submission Detail Modal */}
      <SubmissionDetailModal
        isOpen={sub.detailSubmissionId !== null}
        onClose={() => sub.setDetailSubmissionId(null)}
        submissionId={sub.detailSubmissionId}
        viewRole={basePath.startsWith('/personal') ? 'student' : basePath.startsWith('/platform-admin') || basePath.startsWith('/admin') ? 'admin' : 'teacher'}
        activity={{ kind: 'contest', id: contestId }}
        trainingFormat={contest.format}
        submissionPathPrefix={pathname.match(/^\/(?:org\/[^/]+|personal|platform-admin|admin)/)?.[0] || (basePath.startsWith('/personal') ? '/personal' : basePath.startsWith('/platform-admin') ? '/platform-admin' : basePath.startsWith('/admin') ? '/admin' : undefined)}
      />

      {/* Submit Code Modal */}
      {actions.showSubmitModal && status === 'ongoing' && <SubmissionCodeDialog
        isOpen
        onClose={() => actions.setShowSubmitModal(false)}
        title={(() => {
          const trainingFinished = isFinished || new Date() > new Date(contest.endTime)
          const hideProblemId = !contest.problemIdVisible && !trainingFinished && !contest.isAdmin
          const platformPrefix = selectedProblem?.platform ? `${ojPlatformDisplayName(selectedProblem.platform)} ` : ''
          const problemIdPart = hideProblemId ? '' : (selectedProblem?.platformProblemId || '')
          return `${platformPrefix}${problemIdPart} - ${selectedProblem?.alias || selectedProblem?.problemTitle || ''}`
        })()}
        language={actions.submitLanguage}
        languageOptions={languageChoices.languageOptions}
        onLanguageChange={actions.setSubmitLanguage}
        code={actions.submitCode}
        onCodeChange={actions.setSubmitCode}
        draftKey={`${user?.userId || 'account'}:contest:${contestId}:${selectedProblem?.id || 'none'}`}
        afterEditor={contest.format === 'oi' && problemDetail?.submissionIo ? <dl aria-label="比赛题目输入输出">
          <dt>输入</dt><dd>{problemDetail.submissionIo.inputFilename || '标准输入（stdin）'}</dd>
          <dt>输出</dt><dd>{problemDetail.submissionIo.outputFilename || '标准输出（stdout）'}</dd>
        </dl> : undefined}
        languageMessage={contest.format === 'oi' && !problemDetail?.submissionIo ? <span role="status">输入输出配置暂不可用，请联系比赛管理员</span> : languageChoices.languageMessage}
        submitLoading={actions.submitting}
          submitDisabled={languageChoices.blocked || actions.submitting || (contest.format === 'oi' && !problemDetail?.submissionIo)}
        submitLabel="提交评测"
        onSubmit={() => void handleSubmitCode()}
      />}

      {/* Edit Contest Modal */}
      <FormDialog
        isOpen={ioSettingsProblemId !== null}
        onClose={() => setIoSettingsProblemId(null)}
        title="题目输入输出设置"
        loading={ioSaving}
        submitDisabled={ioSettings.inputFilename === '' || ioSettings.outputFilename === ''}
        onSubmit={() => {
          if (!ioSettingsProblemId || ioSaving) return
          setIoSaving(true)
          void updateContestSubmissionIo(contestId, ioSettingsProblemId, ioSettings)
            .then(async response => {
              if (!response.ok) throw response.error
              setIoSettingsProblemId(null)
              await retryProblemDetail()
              toast.success('输入输出设置已保存')
            })
            .catch(error => toast.error(publicErrorMessage(error, '输入输出设置保存失败')))
            .finally(() => setIoSaving(false))
        }}
      >
        <SubmissionIoFields value={ioSettings} onChange={setIoSettings} disabled={ioSaving} />
      </FormDialog>

      <ContestFormModal
        isOpen={actions.showEditModal}
        onClose={() => actions.setShowEditModal(false)}
        teamId={teamId || undefined}
        contestId={contestId}
        mode={contest.type === 'contest' ? 'contest' : contest.type === 'homework' ? 'homework' : 'contest'}
        onSaved={() => {
          actions.setShowEditModal(false)
          refresh()
        }}
      />

      {/* Delete Contest Confirm */}
      <ConfirmModal
        isOpen={actions.showDeleteConfirm}
        onClose={() => actions.setShowDeleteConfirm(false)}
        onConfirm={actions.handleDelete}
        title={`删除${tl}`}
        message={`确定要删除${tl}「${contest.title}」吗？${tl}题目和题解将被删除，但已提交的评测记录会保留。`}
        confirmText="确认删除"
        danger
        loading={actions.deleting}
      />

      {showMakeupModal && <FormDialog isOpen onClose={() => setShowMakeupModal(false)}
        title="创建补题作业" size="md" description={'本场比赛的题目去重后全部设为必做。' + localDateTimeZoneLabel()}
        onSubmit={submitMakeup} loading={makeupLoading} dirty={makeupDirty}
        submitText="创建作业" submitDisabled={Boolean(makeupError)}>
        <div className={unifiedStyles.u9} onChange={() => setMakeupDirty(true)}>
          <label>作业标题<Input required maxLength={200} disabled={makeupLoading} value={makeupTitle} onChange={e => setMakeupTitle(e.target.value)} /></label>
          <label>开始时间<Input type="datetime-local" required disabled={makeupLoading} value={makeupStartTime} onChange={e => setMakeupStartTime(e.target.value)} /></label>
          <label>结束时间<Input type="datetime-local" required disabled={makeupLoading} value={makeupEndTime} onChange={e => setMakeupEndTime(e.target.value)} /></label>
          {makeupError && <p role="alert">{makeupError}</p>}
        </div>
      </FormDialog>}
    </div>
  )
}
