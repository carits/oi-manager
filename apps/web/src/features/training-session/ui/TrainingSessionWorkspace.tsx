'use client'

import { problemSubmissionLanguageUrl, useSubmissionLanguageChoices } from '@/features/problem/api/useSubmissionLanguageChoices'

import { WorkspaceRequestOrder } from '../model/workspace-request-order'

import type { TrainingWorkspace } from '@oi-manager/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Bell, Clock3, Edit3, Focus, Pause, Play, Plus, RefreshCw, Square, X } from 'lucide-react'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { FormDialog, ConfirmDialog } from '@/components/ui/Dialogs'
import { StatusBadge } from '@/components/ui/Badge'
import { TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { SubmissionCodeDialog } from '@/features/submission'
import { useAuth } from '@/features/auth'
import {
  ActivityContentTabs,
  ActivityMaterialsPanel,
  activityProblemLabel,
  type ActivityContentTab,
} from '@/features/activity-content'
import {
  deleteTrainingStage,
  executeTrainingFocusCommand,
  executeTrainingStageCommand,
  getTrainingDraft,
  getTrainingPeerProgress,
  getTrainingWorkspace,
  sendTrainingHeartbeat,
  submitTrainingSolution,
  trainingEventStreamUrl,
  updateTrainingVisibility,
} from '../api/trainingSessionApi'
import { readTrainingLocalDraft, trainingDraftStorage, writeTrainingLocalDraft, type TrainingLocalDraft } from '../model/training-local-draft'
import { activityClock, activityDuration } from '@/lib/activityTime'
import { TrainingStageEditorDialog } from './TrainingStageEditorDialog'
import {
  TrainingProblemPanel,
  TrainingSolutionPanel,
} from './TrainingActivityContent'
import { TrainingProblemList } from './TrainingProblemList'
import { TrainingSubmissionPanel } from './TrainingSubmissionPanel'
import { TrainingSubmissionDialog, type TrainingSubmissionTarget } from './TrainingSubmissionDialog'
import { TrainingProgressMatrix } from './TrainingProgressMatrix'
import { TrainingReportDialog } from './TrainingReportDialog'
import styles from './TrainingEngine.module.css'
import classroomStyles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type SessionProblem = TrainingWorkspace['effectiveProblems'][number]
type TrainingStage = TrainingWorkspace['session']['Rounds'][number]

const stageStatusText: Record<string, string> = { PENDING: '未开始', RUNNING: '进行中', PAUSED: '已暂停', ENDED: '已结束' }
const stageStatusVariant = (lifecycle: string): 'info' | 'success' | 'warning' | 'neutral' => (
  lifecycle === 'RUNNING' ? 'success'
    : lifecycle === 'PAUSED' ? 'warning'
      : lifecycle === 'PENDING' ? 'info' : 'neutral'
)
const EXTEND_PRESET_MINUTES = [5, 10, 15, 30] as const

function stageRemainingSeconds(stage: TrainingStage | null | undefined, nowMs = Date.now()): number | null {
  if (!stage || stage.timeLimitSeconds == null) return null
  const live = stage.activeElapsedSeconds + (stage.runningSince ? Math.max(0, Math.floor((nowMs - new Date(stage.runningSince).getTime()) / 1000)) : 0)
  return Math.max(0, stage.timeLimitSeconds - live)
}

function stageStudentCount(stage: TrainingStage): number {
  const userIds = new Set<string>()
  for (const group of stage.Groups) {
    if (group.status !== 'active') continue
    for (const member of group.Members || []) {
      if (member.status !== 'confirmed' && member.status !== 'pending') continue
      const id = member.Participant?.userId || member.invitedUserId
      if (id) userIds.add(id)
    }
  }
  return userIds.size
}

function stageDistinctProblemCount(stage: TrainingStage): number {
  return new Set(stage.Assignments.filter(item => item.active).map(item => item.sessionProblemId)).size
}

function RuntimeClock({ elapsed, runningSince, limit }: { elapsed: number; runningSince?: string | null; limit?: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!runningSince) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [runningSince])
  const live = elapsed + (runningSince ? Math.max(0, Math.floor((now - new Date(runningSince).getTime()) / 1000)) : 0)
  return <span>{limit == null ? '已用 ' + activityClock(live) : '剩余 ' + activityClock(limit - live)}</span>
}

function trainingSubmissionStatus(status?: string | null, result?: string | null) {
  if (status === 'QUEUED' || status === 'PENDING') return '排队中'
  if (status === 'JUDGING' || status === 'RUNNING') return '评测中'
  if (status !== 'FINALIZED') return '等待评测'
  const verdictLabels: Record<string, string> = {
    Accepted: '通过',
    'Wrong Answer': '答案错误',
    'Time Limit Exceeded': '运行超时',
    'Memory Limit Exceeded': '内存超限',
    'Runtime Error': '运行错误',
    'Compilation Error': '编译错误',
  }
  return result ? verdictLabels[result] || '评测完成' : '评测完成'
}

function stageProblems(stage: TrainingWorkspace['session']['Rounds'][number] | undefined, groupId?: string): SessionProblem[] {
  if (!stage) return []
  return stage.Assignments
    .filter(assignment => assignment.active && (!groupId || assignment.groupId === groupId))
    .slice()
    .sort((left, right) => left.orderIndex - right.orderIndex)
    .filter((assignment, index, items) => items.findIndex(item => item.sessionProblemId === assignment.sessionProblemId) === index)
    .map(assignment => ({
      ...assignment.SessionProblem,
      alias: assignment.alias || assignment.SessionProblem.alias,
    }))
}

export function TrainingSessionWorkspace({ sessionId }: { sessionId: string }) {
  const [reportOpen, setReportOpen] = useState(false)
  const [visibilityOpen, setVisibilityOpen] = useState(false)
  const toast = useToast()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { updateQuery } = useUrlQuery()
  const pendingNavigationQuery = useRef<string | null>(null)
  const appliedNavigationQuery = useRef<string | null>(null)
  const skipNavigationWrite = useRef(false)
  const { user, sessionKey } = useAuth()
  const canViewCanonicalProblems = !pathname.startsWith('/org/') || ['platform_admin', 'super_admin'].includes(user?.accountRole || '')
    || ['teacher', 'school_principal', 'organization_admin'].includes(user?.organizationRole || '')
  const [data, setData] = useState<TrainingWorkspace>()
  const dataRef = useRef<TrainingWorkspace | undefined>(undefined)
  dataRef.current = data
  const [ranking, setRanking] = useState<Ranking>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refreshWarning, setRefreshWarning] = useState('')
  const workspaceScope = `${sessionId}:${user?.userId || ''}:${sessionKey || ''}`
  const workspaceRequest = useRef(new WorkspaceRequestOrder(workspaceScope))
  workspaceRequest.current.changeScope(workspaceScope)
  const [busy, setBusy] = useState('')
  const [viewStageId, setViewStageId] = useState(() => searchParams.get('stage') || '')
  const [viewGroupId, setViewGroupId] = useState(() => searchParams.get('group') || '')
  const viewStageIdRef = useRef(searchParams.get('stage') || '')
  const viewGroupIdRef = useRef(searchParams.get('group') || '')
  const activeFocusRef = useRef(false)
  const focusIdentityRef = useRef('')
  const [rankingError, setRankingError] = useState('')
  const rankingKeyword = searchParams.get('rankingQ') || ''
  const rankingPageValue = Number(searchParams.get('rankingPage'))
  const rankingPage = Number.isSafeInteger(rankingPageValue) && rankingPageValue > 0 ? rankingPageValue : 1
  const setRankingKeyword = (value: string) => updateQuery({ rankingQ: value || null, rankingPage: null })
  const setRankingPage = (value: number) => updateQuery({ rankingPage: value > 1 ? String(value) : null })
  const [selectedId, setSelectedId] = useState(() => searchParams.get('problem') || '')
  const [code, setCode] = useState('')
  const [language, setLanguage] = useState('cpp17')
  const draftIdentityRef = useRef('')
  const draftDirtyRef = useRef(false)
  const draftMemoryRef = useRef<Record<string, TrainingLocalDraft>>({})
  const [defaultVisibility, setDefaultVisibility] = useState<{ problemIdVisible: boolean; solutionReleasePolicy: 'NEVER' | 'AFTER_STAGE' | 'ALWAYS'; includeAdminInRanking: boolean }>({ problemIdVisible: true, solutionReleasePolicy: 'ALWAYS', includeAdminInRanking: false })
  const [stageEditor, setStageEditor] = useState<{ scope: string; stageId?: string } | null>(null)
  const [deleteStageId, setDeleteStageId] = useState('')
  const [endStageId, setEndStageId] = useState('')
  const [advanceStageId, setAdvanceStageId] = useState('')
  const [extendStageId, setExtendStageId] = useState('')
  const [extendMinutes, setExtendMinutes] = useState(10)
  const [focusOpen, setFocusOpen] = useState(false)
  const [focusDraft, setFocusDraft] = useState<Record<string, string>>({})
  const requestedTab = searchParams.get('tab') as ActivityContentTab | null
  const [classroomTab, setClassroomTab] = useState<ActivityContentTab>(
    ['problemList', 'problems', 'submissions', 'solutions', 'attachments', 'ranking'].includes(requestedTab || '')
      ? requestedTab!
      : 'problemList',
  )
  const [submitOpen, setSubmitOpen] = useState(false)
  const submitOpenRef = useRef(false)
  useEffect(() => { submitOpenRef.current = submitOpen }, [submitOpen])
  const [submissionTarget, setSubmissionTarget] = useState<TrainingSubmissionTarget | null>(null)
  const submissionScopeKey = workspaceScope + ':' + viewStageId + ':' + viewGroupId
  const setSubmissionDetailId = (id: number) => setSubmissionTarget({ kind: 'detail', scopeKey: submissionScopeKey, id })
  const [recentSubmission, setRecentSubmission] = useState<{ id: number; sessionProblemId: string }>()

  const navigateActivity = useCallback((
    patch: Partial<{ tab: ActivityContentTab; stage: string; group: string; problem: string; trainingUser: string; trainingProblem: string }>,
    mode: 'push' | 'replace' = 'push',
  ) => {
    const next = new URLSearchParams(pendingNavigationQuery.current ?? searchParams.toString())
    const scopeChanged = (patch.stage && patch.stage !== next.get('stage')) || (patch.group && patch.group !== next.get('group'))
    if (scopeChanged || patch.tab === 'ranking') {
      next.delete('rankingPage')
      next.delete('rankingQ')
    }
    if (scopeChanged || patch.trainingUser) {
      for (const key of ['trainingProblem', 'trainingUser', 'trainingKeyword', 'trainingResult', 'trainingLanguage', 'trainingHistory', 'trainingPage']) next.delete(key)
    }
    for (const [key, value] of Object.entries(patch)) {
      if (!dataRef.current?.manager && (key === 'stage' || key === 'group')) {
        next.delete(key)
        continue
      }
      if (!value || (key === 'tab' && value === 'problemList')) next.delete(key)
      else next.set(key, value)
    }
    if (!dataRef.current?.manager) {
      next.delete('stage')
      next.delete('group')
    }
    const href = `${pathname}${next.size ? `?${next}` : ''}`
    pendingNavigationQuery.current = next.toString()
    if (typeof window !== 'undefined') {
      if (mode === 'push') window.history.pushState(null, '', href)
      else window.history.replaceState(null, '', href)
    } else {
      mode === 'push' ? router.push(href, { scroll: false }) : router.replace(href, { scroll: false })
    }
  }, [pathname, router, searchParams])

  const refresh = useCallback(async (quiet = false) => {
    if (quiet && typeof document !== 'undefined' && document.hidden) return
    const request = workspaceRequest.current.begin(workspaceScope)
    const current = request.current
    if (!quiet && !dataRef.current) setLoading(true)
    if (!quiet) setLoadError('')
    try {
      const workspace = await getTrainingWorkspace(sessionId)
      if (!request.accept(workspace.session.statusRevision)) return
      setData(workspace)
      setLoadError('')
      setRefreshWarning('')
      const visibleStages = workspace.session.Rounds.filter(stage => workspace.manager || stage.lifecycle !== 'PENDING')
      const fallbackStageId = workspace.session.currentRoundId && visibleStages.some(stage => stage.id === workspace.session.currentRoundId)
        ? workspace.session.currentRoundId
        : visibleStages.at(-1)?.id || ''
      const nextViewStageId = workspace.manager && visibleStages.some(stage => stage.id === viewStageIdRef.current)
        ? viewStageIdRef.current
        : fallbackStageId
      const nextViewStage = visibleStages.find(stage => stage.id === nextViewStageId)
      const participantGroupId = nextViewStageId === workspace.session.currentRoundId ? workspace.participant?.currentGroupId : undefined
      const fallbackGroupId = participantGroupId && nextViewStage?.Groups.some(group => group.id === participantGroupId)
        ? participantGroupId
        : nextViewStage?.Groups[0]?.id || ''
      const nextViewGroupId = workspace.manager && nextViewStage?.Groups.some(group => group.id === viewGroupIdRef.current)
        ? viewGroupIdRef.current
        : fallbackGroupId
      viewStageIdRef.current = nextViewStageId
      viewGroupIdRef.current = nextViewGroupId
      setViewStageId(nextViewStageId)
      setViewGroupId(nextViewGroupId)
      const viewedProblems = stageProblems(nextViewStage, nextViewGroupId)
      const activeFocus = Boolean(
        workspace.participant
        && nextViewStageId === workspace.session.currentRoundId
        && workspace.session.Overlays.some(overlay =>
          overlay.type === 'FOCUS_PROBLEM'
          && overlay.status === 'active'
          && overlay.targetType === 'GROUP'
          && overlay.targetId === nextViewGroupId
          && overlay.sessionProblemId),
      )
      const focusedProblemId = activeFocus
        ? workspace.session.Overlays.find(overlay =>
          overlay.type === 'FOCUS_PROBLEM'
          && overlay.status === 'active'
          && overlay.targetType === 'GROUP'
          && overlay.targetId === nextViewGroupId)?.sessionProblemId || ''
        : ''
      const focusIdentity = activeFocus ? workspace.session.Overlays.find(overlay => overlay.status === 'active' && overlay.type === 'FOCUS_PROBLEM' && overlay.targetId === nextViewGroupId)?.id || focusedProblemId : ''
      const focusJustStarted = Boolean(focusIdentity && focusIdentity !== focusIdentityRef.current)
      focusIdentityRef.current = focusIdentity
      if (activeFocus || focusJustStarted) setClassroomTab('problems')
      const focusJustEnded = activeFocusRef.current && !activeFocus
      activeFocusRef.current = activeFocus
      setSelectedId(current => submitOpenRef.current
        ? current
        : focusedProblemId
        || (focusJustEnded && workspace.participant?.currentSessionProblemId ? workspace.participant.currentSessionProblemId : '')
        || (viewedProblems.some(problem => problem.id === current)
          ? current
          : nextViewStageId === workspace.session.currentRoundId && workspace.participant?.currentSessionProblemId
            ? workspace.participant.currentSessionProblemId
            : viewedProblems[0]?.id || ''))
    } catch (error) {
      if (!current()) return
      if (dataRef.current) {
        if (quiet) setRefreshWarning('同步暂时超时，已保留当前内容，稍后会自动恢复')
        else toast.error(publicErrorMessage(error, '刷新失败，已保留当前内容'))
      } else {
        setLoadError(publicErrorMessage(error, '训练加载失败'))
      }
    } finally {
      if (current()) setLoading(false)
    }
  }, [sessionId, toast, workspaceScope])

  useEffect(() => {
    void refresh()
    return () => { workspaceRequest.current.invalidate() }
  }, [refresh])
  useEffect(() => {
    if (!data) return
    const timer = window.setInterval(() => void refresh(true), 15000)
    return () => window.clearInterval(timer)
  }, [data, refresh])
  const organizationId = data?.session.organizationId
  useEffect(() => {
    if (!organizationId || typeof EventSource === 'undefined') return
    let stream: EventSource | null = null
    const update = () => void refresh(true)
    const connect = () => {
      if (stream || (typeof document !== 'undefined' && document.hidden)) return
      stream = new EventSource(trainingEventStreamUrl(sessionId, organizationId))
      stream.addEventListener('training', update)
      stream.addEventListener('resync_required', update)
    }
    const disconnect = () => {
      if (!stream) return
      stream.close()
      stream = null
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        disconnect()
      } else {
        connect()
        void refresh(true)
      }
    }
    connect()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      disconnect()
    }
  }, [organizationId, refresh, sessionId])

  const visibleStages = useMemo(() => data?.session.Rounds.filter(stage => data.manager || stage.lifecycle !== 'PENDING') || [], [data])
  const displayedStage = useMemo(() => visibleStages.find(stage => stage.id === viewStageId), [viewStageId, visibleStages])
  const displayedGroup = useMemo(() => displayedStage?.Groups.find(group => group.id === viewGroupId) || displayedStage?.Groups[0], [displayedStage, viewGroupId])
  const displayedProblems = useMemo(() => stageProblems(displayedStage, displayedGroup?.id), [displayedGroup?.id, displayedStage])
  const selected = useMemo(() => displayedProblems.find(problem => problem.id === selectedId), [displayedProblems, selectedId])
  const selectedProblemId = selected?.id || ''
  const languageChoices = useSubmissionLanguageChoices(
    submitOpen && selected ? problemSubmissionLanguageUrl(String(selected.Problem.id), 'training', sessionId) : null,
    language, setLanguage,
  )
  useEffect(() => {
    setSubmissionTarget(null)
    setSubmitOpen(false)
  }, [submissionScopeKey])

  useEffect(() => {
    if (!visibleStages.length) return
    const query = searchParams.toString()
    // 导航完成前不把旧地址写回正在切换的分组，刷新数据也不重复载入地址状态。
    if (pendingNavigationQuery.current !== null && pendingNavigationQuery.current !== query) return
    pendingNavigationQuery.current = null
    if (appliedNavigationQuery.current === query) return
    const firstNavigation = appliedNavigationQuery.current === null
    appliedNavigationQuery.current = query
    skipNavigationWrite.current = true
    const urlTab = searchParams.get('tab')
    const normalizedTab = !data?.manager && activeFocusRef.current
      ? 'problems'
      : ['problemList', 'problems', 'submissions', 'solutions', 'attachments', 'ranking'].includes(urlTab || '')
        ? urlTab as ActivityContentTab
        : firstNavigation && activeFocusRef.current ? 'problems' : 'problemList'
    setClassroomTab(normalizedTab)
    const urlStageId = searchParams.get('stage')
    const urlStage = data?.manager ? visibleStages.find(stage => stage.id === urlStageId) : undefined
    if (urlStage) {
      const urlGroupId = searchParams.get('group')
      const nextGroupId = urlStage.Groups.some(group => group.id === urlGroupId)
        ? urlGroupId!
        : urlStage.Groups[0]?.id || ''
      const urlProblemId = searchParams.get('problem')
      const nextProblemId = stageProblems(urlStage, nextGroupId).some(problem => problem.id === urlProblemId)
        ? urlProblemId!
        : stageProblems(urlStage, nextGroupId)[0]?.id || ''
      const scopeChanged = urlStage.id !== viewStageIdRef.current || nextGroupId !== viewGroupIdRef.current
      if (scopeChanged) {
        viewStageIdRef.current = urlStage.id
        viewGroupIdRef.current = nextGroupId
        setViewStageId(urlStage.id)
        setViewGroupId(nextGroupId)
      }
      setSelectedId(current => current === nextProblemId ? current : nextProblemId)
    } else if (!data?.manager) {
      const urlProblemId = searchParams.get('problem')
      const currentStageForStudent = visibleStages.find(stage => stage.id === viewStageIdRef.current)
      const currentProblems = stageProblems(currentStageForStudent, viewGroupIdRef.current)
      if (!activeFocusRef.current && urlProblemId && currentProblems.some(problem => problem.id === urlProblemId)) {
        setSelectedId(current => current === urlProblemId ? current : urlProblemId)
      }
    }
  }, [data?.manager, searchParams, visibleStages])

  useEffect(() => {
    if (pendingNavigationQuery.current !== null) return
    if (skipNavigationWrite.current) {
      skipNavigationWrite.current = false
      return
    }
    if (!data || !viewStageId || !viewGroupId) return
    const next = new URLSearchParams(searchParams.toString())
    if (data.manager) {
      next.set('stage', viewStageId)
      next.set('group', viewGroupId)
    } else {
      next.delete('stage')
      next.delete('group')
    }
    if (selectedProblemId) next.set('problem', selectedProblemId)
    else next.delete('problem')
    if (classroomTab === 'problemList') next.delete('tab')
    else next.set('tab', classroomTab)
    if (next.toString() !== searchParams.toString()) {
      const href = `${pathname}${next.size ? `?${next}` : ''}`
      pendingNavigationQuery.current = next.toString()
      if (typeof window !== 'undefined') window.history.replaceState(null, '', href)
      else router.replace(href, { scroll: false })
    }
  }, [classroomTab, data, pathname, router, searchParams, selectedProblemId, viewGroupId, viewStageId])

  const currentStage = data?.session.currentRound
  const nextStage = currentStage
    ? data?.session.Rounds.find(stage => stage.orderIndex > currentStage.orderIndex && stage.lifecycle === 'PENDING')
    : undefined
  const selectedPermission = selected ? data?.permissions[selected.id] : undefined
  const viewingCurrentStage = Boolean(displayedStage && displayedStage.id === currentStage?.id)
  const viewingFutureStage = Boolean(displayedStage && displayedStage.lifecycle === 'PENDING')
  const viewingNonCurrentStage = Boolean(currentStage && displayedStage && displayedStage.id !== currentStage.id)
  const focusGroups = useMemo(() => currentStage?.Groups.filter(group => group.status === 'active') || [], [currentStage])
  const activeFocusItems = useMemo(() => {
    if (!data || !currentStage) return []
    const activeOverlays = data.session.Overlays.filter(
      item => item.type === 'FOCUS_PROBLEM' && item.status === 'active' && item.targetType === 'GROUP' && item.sessionProblemId,
    )
    return activeOverlays.flatMap(overlay => {
      const group = focusGroups.find(item => item.id === overlay.targetId)
      if (!group) return []
      const assignment = currentStage.Assignments.find(
        item => item.active && item.groupId === group.id && item.sessionProblemId === overlay.sessionProblemId,
      )
      if (!assignment) return []
      return [{
        overlayId: overlay.id,
        groupId: group.id,
        groupName: group.name,
        sessionProblemId: assignment.sessionProblemId,
        problemLabel: assignment.alias || assignment.SessionProblem.titleSnapshot,
      }]
    })
  }, [currentStage, data, focusGroups])
  const studentActiveFocus = useMemo(() => {
    if (!data || data.manager || !displayedGroup) return null
    return activeFocusItems.find(item => item.groupId === displayedGroup.id) || null
  }, [activeFocusItems, data, displayedGroup])
  const studentFocusLocked = Boolean(studentActiveFocus)
  const effectiveClassroomTab: ActivityContentTab = studentFocusLocked
    ? 'problems'
    : viewingFutureStage && (classroomTab === 'ranking' || classroomTab === 'submissions')
      ? 'problemList'
      : classroomTab
  const historicalReadOnly = Boolean(data && !viewingCurrentStage)
  const canEditDraft = Boolean(selected && selectedPermission?.canEdit && !historicalReadOnly)
  const selectedReadOnly = Boolean(selected && !canEditDraft)
  const selectedReadOnlyLabel = displayedStage?.lifecycle === 'PENDING'
    ? (data?.manager ? '阶段未开始' : '训练未开始')
    : historicalReadOnly
      ? (data?.manager ? '历史阶段只读' : '训练已结束')
      : displayedStage?.lifecycle === 'PAUSED'
        ? (data?.manager ? '阶段已暂停' : '训练已暂停')
        : displayedStage?.lifecycle === 'ENDED'
          ? (data?.manager ? '阶段已结束' : '训练已结束')
          : selectedPermission && !selectedPermission.canEdit
            ? selectedPermission.reason
            : '当前不可编辑'
  const canSubmit = Boolean(selected && selectedPermission?.canSubmit && viewingCurrentStage && currentStage?.lifecycle === 'RUNNING')
  const sharedFocusAssignments = useMemo(() => {
    if (!currentStage || focusGroups.length < 2) return []
    const sets = focusGroups.map(group => new Set(currentStage.Assignments
      .filter(item => item.active && item.groupId === group.id)
      .map(item => item.sessionProblemId)))
    return currentStage.Assignments
      .filter(item => item.active && item.groupId === focusGroups[0].id && sets.every(set => set.has(item.sessionProblemId)))
      .sort((left, right) => left.orderIndex - right.orderIndex)
  }, [currentStage, focusGroups])
  const focusAllValue = useMemo(() => {
    if (focusGroups.length < 2) return ''
    const values = focusGroups.map(group => focusDraft[group.id] || '')
    const first = values[0] || ''
    if (values.every(value => value === first)) {
      if (!first || sharedFocusAssignments.some(item => item.sessionProblemId === first)) return first
    }
    return '__MIXED__'
  }, [focusDraft, focusGroups, sharedFocusAssignments])
  const focusDraftDirty = useMemo(() => {
    if (!data || !currentStage) return false
    return focusGroups.some(group => {
      const currentOverlay = data.session.Overlays.find(
        item => item.type === 'FOCUS_PROBLEM' && item.status === 'active' && item.targetType === 'GROUP' && item.targetId === group.id,
      )
      return (focusDraft[group.id] || '') !== (currentOverlay?.sessionProblemId || '')
    })
  }, [currentStage, data, focusDraft, focusGroups])

  useEffect(() => {
    setRanking(current => current?.stageId === displayedStage?.id && current?.groupId === displayedGroup?.id ? current : undefined)
    setRankingError('')
    if (!data || !displayedStage || !displayedGroup || (classroomTab !== 'ranking' && classroomTab !== 'problemList') || displayedStage.lifecycle === 'PENDING') return
    let active = true
    void getTrainingPeerProgress(sessionId, displayedStage.id, displayedGroup.id, {
      keyword: rankingKeyword || undefined,
      page: rankingPage,
      pageSize: 50,
    }).then(result => {
      if (!active) return
      setRanking(result)
    }).catch(error => {
      if (!active) return
      setRanking(undefined)
      setRankingError(publicErrorMessage(error, data.manager ? `${displayedGroup.name}进度暂不可用` : '进度暂不可用'))
    })
    return () => { active = false }
  }, [classroomTab, data, displayedGroup, displayedStage, rankingKeyword, rankingPage, sessionId])

  useEffect(() => {
    const identity = selectedProblemId
      ? `${user?.userId || sessionKey || 'account'}:${data?.session.organizationId || 'personal'}:${sessionId}:${selectedProblemId}`
      : ''
    draftIdentityRef.current = identity
    const cached = identity ? draftMemoryRef.current[identity] || readTrainingLocalDraft(trainingDraftStorage(), identity) : undefined
    if (cached) draftMemoryRef.current[identity] = cached
    draftDirtyRef.current = Boolean(cached)
    setCode(cached?.code || '')
    setLanguage(cached?.language || 'cpp17')
    if (!identity) return
    let active = true
    void getTrainingDraft(sessionId, selectedProblemId).then(draft => {
      if (!active || draftIdentityRef.current !== identity) return
      if (draftDirtyRef.current) return
      setCode(draft?.code || '')
      setLanguage(draft?.language || 'cpp17')
    }).catch(error => {
      if (active && draftIdentityRef.current === identity) toast.error(publicErrorMessage(error, '代码草稿加载失败'))
    })
    return () => { active = false }
  }, [data?.session.organizationId, selectedProblemId, sessionId, sessionKey, toast, user?.userId])

  const rememberDraft = (next: TrainingLocalDraft) => {
    if (draftIdentityRef.current) {
      draftMemoryRef.current[draftIdentityRef.current] = next
      writeTrainingLocalDraft(trainingDraftStorage(), draftIdentityRef.current, next)
    }
    draftDirtyRef.current = true
  }
  const changeCode = (value: string) => {
    rememberDraft({ code: value, language })
    setCode(value)
  }
  const changeLanguage = (value: string) => {
    rememberDraft({ code, language: value })
    setLanguage(value)
  }

  useEffect(() => {
    if (!selected || !data?.participant || !viewingCurrentStage || currentStage?.lifecycle !== 'RUNNING') return
    const send = () => void sendTrainingHeartbeat(sessionId, {
      sessionProblemId: selected.id,
      pageVisible: document.visibilityState === 'visible',
      editorFocused: document.activeElement?.getAttribute('role') === 'textbox',
    })
    send()
    const timer = window.setInterval(send, 30000)
    return () => window.clearInterval(timer)
  }, [currentStage?.lifecycle, data?.participant, selected, sessionId, viewingCurrentStage])

  const run = async (key: string, work: () => Promise<unknown>, success: string) => {
    setBusy(key)
    try {
      const result = await work()
      if (result && typeof result === 'object' && 'ok' in result && !(result as { ok: boolean }).ok) {
        throw (result as { error?: unknown }).error || new Error('操作未完成')
      }
      toast.success(success)
      await refresh(true)
      return true
    } catch (error) {
      toast.error(publicErrorMessage(error, '操作失败'))
      return false
    } finally {
      setBusy('')
    }
  }

  const stageCommand = (stageId: string, type: 'START' | 'PAUSE' | 'RESUME' | 'END' | 'EXTEND' | 'END_AND_START_NEXT', payload: Record<string, unknown> = {}) => {
    if (!data) return Promise.resolve(false)
    return run(type + ':' + stageId, () => executeTrainingStageCommand(sessionId, stageId, {
      type,
      expectedRevision: data.session.statusRevision,
      payload,
    }), type === 'START' ? '阶段已开始' : type === 'PAUSE' ? '阶段已暂停' : type === 'RESUME' ? '阶段已继续' : type === 'END' ? '阶段已结束' : type === 'END_AND_START_NEXT' ? '已切换到下一阶段' : '阶段时间已延长')
  }

  const submit = async () => {
    if (!selected || !canSubmit || busy === 'submit') return
    setBusy('submit')
    try {
      const response = await submitTrainingSolution(sessionId, {
        sessionProblemId: selected.id, code, language,
      })
      if (!response.ok) throw response.error
      setRecentSubmission({ id: response.data.id, sessionProblemId: selected.id })
      setSubmitOpen(false)
      setSubmissionDetailId(response.data.id)
      toast.success('提交成功，评测详情已打开')
      void refresh(true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '提交失败'))
    } finally {
      setBusy('')
    }
  }

  if (loading) return <PageFrame><Section><p className={styles.muted}>正在加载训练…</p></Section></PageFrame>
  if (!data) return <PageFrame><Section><div className={styles.errorPanel}><p>{loadError || '训练不存在'}</p><Button icon={<RefreshCw size={16} />} onClick={() => void refresh()}>重试</Button></div></Section></PageFrame>

  const openFocus = () => {
    if (!currentStage || !['RUNNING', 'PAUSED'].includes(currentStage.lifecycle)) {
      toast.error('只能对当前运行中或暂停中的阶段设置聚焦')
      return
    }
    const initial: Record<string, string> = {}
    for (const group of focusGroups) {
      const overlay = data.session.Overlays.find(
        item => item.type === 'FOCUS_PROBLEM' && item.status === 'active' && item.targetType === 'GROUP' && item.targetId === group.id,
      )
      initial[group.id] = overlay?.sessionProblemId || ''
    }
    setFocusDraft(initial)
    setFocusOpen(true)
  }

  const hasStartedStage = data.session.Rounds.some(stage => stage.lifecycle !== 'PENDING')
  const controlStage = currentStage
    || data.session.Rounds.find(stage => stage.lifecycle === 'PENDING')
    || data.session.Rounds.at(-1)
  const otherStages = data.session.Rounds.filter(stage => stage.id !== controlStage?.id)
  const extendTargetStage = data.session.Rounds.find(stage => stage.id === extendStageId)
  const extendCurrentRemaining = stageRemainingSeconds(extendTargetStage)
  const extendValidMinutes = Number.isInteger(extendMinutes) && extendMinutes >= 1 ? extendMinutes : 0
  const advanceTargetStage = data.session.Rounds.find(stage => stage.id === advanceStageId) || currentStage
  const advanceCurrentRemaining = stageRemainingSeconds(advanceTargetStage)

  const switchViewedStage = (stage: TrainingStage) => {
    const participantGroupId = stage.id === data.session.currentRoundId ? data.participant?.currentGroupId : undefined
    const nextGroupId = participantGroupId && stage.Groups.some(group => group.id === participantGroupId)
      ? participantGroupId
      : stage.Groups[0]?.id || ''
    const nextProblemId = stageProblems(stage, nextGroupId)[0]?.id || ''
    viewStageIdRef.current = stage.id
    viewGroupIdRef.current = nextGroupId
    setViewStageId(stage.id)
    setViewGroupId(nextGroupId)
    setSelectedId(nextProblemId)
    navigateActivity({ stage: stage.id, group: nextGroupId, problem: nextProblemId })
  }

  const returnToCurrentStage = () => {
    if (!currentStage) return
    switchViewedStage(currentStage)
  }

  const renderStageControl = (stage: TrainingStage) => <article className={styles.stageTimelineItem} key={stage.id}>
    <div>
      <div className={styles.stageControlTitleRow}>
        <strong>{stage.name}</strong>
        <StatusBadge variant={stageStatusVariant(stage.lifecycle)}>{stageStatusText[stage.lifecycle]}</StatusBadge>
      </div>
      <span>{activityDuration(stage.timeLimitSeconds)} · {stage.Groups.filter(group => group.status === 'active').length} 组</span>
    </div>
    <div className={styles.stageActions}>
      {stage.id !== displayedStage?.id && (
        <Button size="sm" variant="ghost" onClick={() => switchViewedStage(stage)}>查看内容</Button>
      )}
      <Button size="sm" variant="outline" icon={stage.lifecycle === 'ENDED' ? undefined : <Edit3 size={15} />} disabled={Boolean(busy)} onClick={() => setStageEditor({ scope: workspaceScope, stageId: stage.id })}>{stage.lifecycle === 'ENDED' ? '查看' : '设置'}</Button>
      {stage.lifecycle === 'PENDING' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(data.session.currentRoundId) || Boolean(busy)} onClick={() => void stageCommand(stage.id, 'START')}>开始</Button>}
      {stage.lifecycle === 'RUNNING' && <Button size="sm" variant="outline" icon={<Pause size={15} />} disabled={Boolean(busy)} onClick={() => void stageCommand(stage.id, 'PAUSE')}>暂停</Button>}
      {stage.lifecycle === 'PAUSED' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(busy)} onClick={() => void stageCommand(stage.id, 'RESUME')}>继续</Button>}
      {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <>
        <Button size="sm" variant="outline" icon={<Clock3 size={15} />} disabled={Boolean(busy)} onClick={() => { setExtendMinutes(10); setExtendStageId(stage.id) }}>延时</Button>
        {stage.id === currentStage?.id && nextStage && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(busy)} onClick={() => setAdvanceStageId(stage.id)}>切换到下一阶段</Button>}
        <Button size="sm" variant="danger" icon={<Square size={15} />} disabled={Boolean(busy)} onClick={() => setEndStageId(stage.id)}>结束</Button>
      </>}
      {stage.lifecycle === 'PENDING' && <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setDeleteStageId(stage.id)}>删除</Button>}
    </div>
  </article>
  const idleStateLabel = data.manager
    ? (hasStartedStage ? '当前暂无进行中的阶段' : '第 1 阶段待开始')
    : (hasStartedStage ? '已结束' : '待开始')
  const persistedRecentSubmission = data.recentSubmissions.find(item => item.sessionProblemId === selected?.id)
  const localRecentSubmission = recentSubmission && selected?.id === recentSubmission.sessionProblemId
    ? { ...recentSubmission, status: 'QUEUED', result: null }
    : undefined
  const visibleRecentSubmission = persistedRecentSubmission && (!localRecentSubmission || persistedRecentSubmission.id === localRecentSubmission.id)
    ? persistedRecentSubmission
    : localRecentSubmission || persistedRecentSubmission

  return <PageFrame>
    <PageHeader
      title={data.session.title}
      actions={<><StatusBadge variant={data.session.state === 'RUNNING' ? 'success' : data.session.state === 'PAUSED' ? 'warning' : 'neutral'}>{data.session.state === 'IDLE' ? idleStateLabel : data.session.state === 'RUNNING' ? '进行中' : '已暂停'}</StatusBadge>{data.manager && <><Button variant="outline" onClick={() => setReportOpen(true)}>训练报告</Button><Button variant="outline" onClick={() => { setDefaultVisibility({ problemIdVisible: data.session.problemIdVisible !== false, solutionReleasePolicy: data.session.solutionReleasePolicy || 'ALWAYS', includeAdminInRanking: data.session.includeAdminInRanking === true }); setVisibilityOpen(true) }}>训练设置</Button></>}<Button variant="outline" icon={<RefreshCw size={16} />} onClick={() => void refresh()}>刷新</Button></>}
    />

    {reportOpen && <TrainingReportDialog sessionId={sessionId} onClose={() => setReportOpen(false)}
      onOpenCell={(reportRanking, entry, problem) => {
        setReportOpen(false)
        viewStageIdRef.current = reportRanking.stageId
        viewGroupIdRef.current = reportRanking.groupId
        setViewStageId(reportRanking.stageId)
        setViewGroupId(reportRanking.groupId)
        setSelectedId(problem.sessionProblemId)
        setClassroomTab('submissions')
        navigateActivity({
          stage: reportRanking.stageId, group: reportRanking.groupId, problem: problem.sessionProblemId, tab: 'submissions',
          trainingProblem: problem.sessionProblemId, trainingUser: entry.user.id,
        })
      }}
      onSelectProblem={(reportRanking, problem) => {
        setReportOpen(false)
        viewStageIdRef.current = reportRanking.stageId
        viewGroupIdRef.current = reportRanking.groupId
        setViewStageId(reportRanking.stageId)
        setViewGroupId(reportRanking.groupId)
        setSelectedId(problem.sessionProblemId)
        setClassroomTab('problems')
        navigateActivity({ stage: reportRanking.stageId, group: reportRanking.groupId, problem: problem.sessionProblemId, tab: 'problems' })
      }}
    />}
    <FormDialog
      isOpen={visibilityOpen}
      onClose={() => setVisibilityOpen(false)}
      onSubmit={() => {
        if (!data) return
        setVisibilityOpen(false)
        void run('visibility-save', () => updateTrainingVisibility(sessionId, {
          expectedRevision: data.session.statusRevision,
          ...defaultVisibility,
        }), '训练默认设置已保存')
      }}
      title="训练默认设置"
      description="阶段选择“继承训练设置”时使用这些默认值；单独设置的阶段不会被覆盖。"
      submitText="保存设置"
      loading={busy === 'visibility-save'}
    >
      <div className={styles.stack}>
        <label className={styles.field}>题目来源显示<Select value={defaultVisibility.problemIdVisible ? 'always' : 'after'} onChange={event => setDefaultVisibility(current => ({ ...current, problemIdVisible: event.target.value === 'always' }))}><option value="always">始终显示</option><option value="after">阶段结束后显示</option></Select></label>
        <label className={styles.field}>题解显示<Select value={defaultVisibility.solutionReleasePolicy} onChange={event => setDefaultVisibility(current => ({ ...current, solutionReleasePolicy: event.target.value as typeof current.solutionReleasePolicy }))}><option value="NEVER">不开放</option><option value="AFTER_STAGE">阶段结束后显示</option><option value="ALWAYS">始终显示</option></Select></label>
        <label className={styles.field}>管理员排名<Select value={defaultVisibility.includeAdminInRanking ? 'include' : 'exclude'} onChange={event => setDefaultVisibility(current => ({ ...current, includeAdminInRanking: event.target.value === 'include' }))}><option value="exclude">不包含管理员</option><option value="include">包含管理员</option></Select></label>
      </div>
    </FormDialog>
    {refreshWarning && (
      <div className={classroomStyles.syncNotice} role="status">
        <span>{refreshWarning}</span>
        <Button size="sm" variant="ghost" onClick={() => void refresh(false)}>立即重试</Button>
      </div>
    )}
    {data.session.description && (
      <div className={styles.trainingAnnouncement} role="region" aria-label="训练公告">
        <Bell size={18} aria-hidden="true" />
        <p className={styles.trainingAnnouncementText}><strong>公告：</strong>{data.session.description}</p>
      </div>
    )}

    {currentStage && <Section className={styles.runtimeStrip}>
      <div className={styles.runtimeStripRow}>
        <Clock3 size={18} />
        <StatusBadge variant={stageStatusVariant(currentStage.lifecycle)}>{stageStatusText[currentStage.lifecycle]}</StatusBadge>
        {studentFocusLocked && <StatusBadge variant="info">聚焦中</StatusBadge>}
        {data.manager && <strong>{currentStage.name}</strong>}
        {!data.manager && focusGroups.length > 1 && displayedGroup && <strong>{displayedGroup.name}</strong>}
        {!data.manager && displayedGroup?.format && <span>{displayedGroup.format}</span>}
        <RuntimeClock elapsed={currentStage.activeElapsedSeconds} runningSince={currentStage.lifecycle === 'RUNNING' ? currentStage.runningSince : null} limit={currentStage.timeLimitSeconds} />
        {currentStage.lifecycle === 'PAUSED' && <span className={styles.muted}>训练已暂停，代码已保留，暂不可提交</span>}
      </div>
    </Section>}

    {data.manager && <Section title="阶段控制" actions={<div className={styles.actions}>{currentStage && ['RUNNING', 'PAUSED'].includes(currentStage.lifecycle) && <Button variant="outline" icon={<Focus size={16} />} onClick={openFocus}>聚焦题目</Button>}<Button icon={<Plus size={16} />} disabled={Boolean(busy)} onClick={() => setStageEditor({ scope: workspaceScope })}>添加阶段</Button></div>}>
      {controlStage ? renderStageControl(controlStage) : <p className={styles.muted}>暂无阶段</p>}
      {Boolean(otherStages.length) && <details className={styles.stageManagement}>
        <summary>其他阶段（{otherStages.length}）</summary>
        <div className={styles.stageTimeline}>
        {otherStages.map(renderStageControl)}
        </div>
      </details>}
    </Section>}

    {data.manager && currentStage && activeFocusItems.length > 0 && (
      <div className={classroomStyles.focusBanner} role="status">
        <div className={classroomStyles.focusBannerInfo}>
          <Focus size={16} className={classroomStyles.focusBannerIcon} />
          <StatusBadge variant="info">正在聚焦</StatusBadge>
          {activeFocusItems.length === 1 ? (
            <>
              <strong>{activeFocusItems[0].problemLabel}</strong>
              <span className={classroomStyles.focusBannerMeta}>{activeFocusItems[0].groupName}</span>
            </>
          ) : (
            <span className={classroomStyles.focusBannerChips}>
              {activeFocusItems.map(item => (
                <span className={classroomStyles.focusBannerChip} key={item.groupId}>
                  <span>{item.groupName}：{item.problemLabel}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    iconOnly
                    icon={<X size={13} />}
                    className={classroomStyles.focusBannerChipClose}
                    aria-label={`结束${item.groupName}的聚焦`}
                    disabled={Boolean(busy)}
                    onClick={() => void run(`focus-end:${item.groupId}`, () => executeTrainingFocusCommand(sessionId, {
                      type: 'END_FOCUS',
                      expectedRevision: data.session.statusRevision,
                      stageId: currentStage.id,
                      targetType: 'GROUP',
                      targetId: item.groupId,
                      sessionProblemId: null,
                    }), `已结束${item.groupName}的聚焦`)}
                  />
                </span>
              ))}
            </span>
          )}
        </div>
        <div className={classroomStyles.focusBannerActions}>
          <Button size="sm" variant="outline" onClick={openFocus}>调整聚焦</Button>
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(busy)}
            onClick={() => void run('focus-end-all', () => executeTrainingFocusCommand(sessionId, {
              type: 'END_FOCUS',
              expectedRevision: data.session.statusRevision,
              stageId: currentStage.id,
              targetType: activeFocusItems.length === 1 ? 'GROUP' : 'ALL',
              targetId: activeFocusItems.length === 1 ? activeFocusItems[0].groupId : null,
              sessionProblemId: null,
            }), activeFocusItems.length === 1 ? `已结束${activeFocusItems[0].groupName}的聚焦` : '已结束全部聚焦')}
          >
            {activeFocusItems.length === 1 ? '结束聚焦' : '全部结束'}
          </Button>
        </div>
      </div>
    )}

    {!data.manager && !visibleStages.length ? <Section title="等待老师开始训练" description="训练开始后将自动显示题目，无需重复加入。">{null}</Section> : <>
    {data.manager && <div className={classroomStyles.classroomScope}>
      <div className={classroomStyles.scopeBar}>
        <div className={classroomStyles.scopeBarInfo}>
          <strong>正在查看：{displayedStage?.name || '暂无阶段'}{displayedGroup ? ` · ${displayedGroup.name}` : ''}</strong>
          {displayedGroup?.format && <span>{displayedGroup.format}{viewingFutureStage ? ' · 预览' : historicalReadOnly ? ' · 只读' : ''}</span>}
          {viewingNonCurrentStage && displayedStage && <StatusBadge variant={stageStatusVariant(displayedStage.lifecycle)}>{stageStatusText[displayedStage.lifecycle]}</StatusBadge>}
        </div>
        <div className={classroomStyles.scopeBarActions}>
          {viewingNonCurrentStage && (
            <Button size="sm" variant="secondary" onClick={returnToCurrentStage}>返回当前阶段</Button>
          )}
        </div>
      </div>
      {displayedStage && displayedStage.Groups.length > 1 && <div className={classroomStyles.scopeTabs} role="tablist" aria-label="查看分组">
        {displayedStage.Groups.map(group => <Button
          key={group.id}
          type="button"
          variant={group.id === displayedGroup?.id ? 'primary' : 'text'}
          size="sm"
          role="tab"
          aria-selected={group.id === displayedGroup?.id}
          title={group.format}
          onClick={() => {
            const nextProblemId = stageProblems(displayedStage, group.id)[0]?.id || ''
            viewGroupIdRef.current = group.id
            setViewGroupId(group.id)
            setSelectedId(nextProblemId)
            navigateActivity({ stage: displayedStage.id, group: group.id, problem: nextProblemId })
          }}
        >{group.name}</Button>)}
      </div>}
    </div>}

    {!studentFocusLocked && <div className={classroomStyles.classroomTabs}>
      <ActivityContentTabs
        label="训练内容"
        materialsLabel="训练资料"
        problemListVisible
        rankingVisible={!viewingFutureStage}
        submissionsVisible={!viewingFutureStage}
        value={effectiveClassroomTab}
        onChange={tab => {
          setClassroomTab(tab)
          navigateActivity({ tab })
        }}
      />
    </div>}

    </>}

    {effectiveClassroomTab === 'attachments' && <ActivityMaterialsPanel kind="training" id={sessionId}
      scopeKey={`${sessionKey}:${pathname}`}
      refreshKey={String(data.session.statusRevision)} />}

    {displayedStage && displayedGroup ? <>
      {effectiveClassroomTab === 'problemList' && <TrainingProblemList
        key={`${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        stageLifecycle={displayedStage.lifecycle}
        manager={data.manager}
        contentRevision={data.session.statusRevision}
        progress={!viewingFutureStage && ranking?.stageId === displayedStage.id && ranking.groupId === displayedGroup.id ? ranking : undefined}
        progressError={viewingFutureStage ? '' : rankingError}
        onRetryProgress={() => void refresh(true)}
        onSelect={problemId => {
          setSelectedId(String(problemId))
          setClassroomTab('problems')
          navigateActivity({ stage: displayedStage.id, group: displayedGroup.id, problem: problemId, tab: 'problems' })
        }}
      />}
      {effectiveClassroomTab === 'problems' && <TrainingProblemPanel
        key={`${sessionKey}:${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        selectedId={selectedId}
        focusedProblemId={studentActiveFocus?.sessionProblemId}
        difficultyValues={Object.fromEntries(displayedProblems.map(problem => [problem.id, problem.Problem.difficulty]))}
        problemLinks={Object.fromEntries((canViewCanonicalProblems ? displayedProblems : []).filter(problem => problem.Problem.id).map(problem => [
          problem.id, `${pathname.match(/^\/(?:org\/[^/]+|personal)(?=\/|$)/)?.[0] || '/personal'}/problems/${encodeURIComponent(problem.Problem.id)}`,
        ]))}
        onSelect={problemId => {
          setSelectedId(String(problemId))
          navigateActivity({ problem: String(problemId) })
        }}
        readOnlyLabel={selectedReadOnly ? selectedReadOnlyLabel : undefined}
        actions={problem => <>
          <Button
            disabled={!canEditDraft}
            onClick={() => setSubmitOpen(true)}
          >提交代码</Button>
          {visibleRecentSubmission?.sessionProblemId === problem.sessionProblemId && <p className={styles.stageEditorNotice}>
            最近提交：{trainingSubmissionStatus(visibleRecentSubmission.status, visibleRecentSubmission.result)} · <Button variant="text" onClick={() => setSubmissionDetailId(visibleRecentSubmission.id)}>查看 #{visibleRecentSubmission.id}</Button>
          </p>}
        </>}
      />}

      {effectiveClassroomTab === 'submissions' && !viewingFutureStage && <TrainingSubmissionPanel
        key={`${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        problems={displayedStage.Assignments
          .filter(item => item.groupId === displayedGroup.id && item.active)
          .sort((left, right) => left.orderIndex - right.orderIndex)
          .map(item => ({
            id: item.sessionProblemId,
            orderIndex: item.orderIndex,
            alias: item.alias,
            title: item.SessionProblem.titleSnapshot,
          }))}
        onOpen={setSubmissionDetailId}
      />}

      {effectiveClassroomTab === 'solutions' && <TrainingSolutionPanel
        key={`${sessionKey}:${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
      />}

      {effectiveClassroomTab === 'ranking' && !viewingFutureStage && (ranking ? <TrainingProgressMatrix
        sessionId={sessionId}
        ranking={ranking}
        manager={data.manager}
        currentUserId={data.participant?.userId}
        onSearch={value => {
          setRankingKeyword(value)
        }}
        onPageChange={setRankingPage}
        query={rankingKeyword}
        onOpenCell={(entry, problem) => {
          setSubmissionTarget({
            kind: 'ranking',
            scopeKey: submissionScopeKey,
            userId: entry.user.id,
            userName: entry.user.displayName || entry.user.username,
            problemId: problem.sessionProblemId,
            problemTitle: problem.alias || problem.title,
          })
        }}
        onSelectProblem={problem => {
          setSelectedId(problem.sessionProblemId)
          setClassroomTab('problems')
          navigateActivity({ tab: 'problems', problem: problem.sessionProblemId })
        }}
      /> : <p className={styles.muted}>{rankingError || (data.manager ? '当前阶段没有组内排名。' : '暂无排名。')}</p>)}
    </> : classroomTab !== 'attachments' && data.manager ? <p className={styles.muted}>当前没有可查看的阶段。</p> : null}

    {data.manager && stageEditor?.scope === workspaceScope && <TrainingStageEditorDialog
      sessionId={sessionId}
      workspace={data}
      stageId={stageEditor.stageId}
      saving={busy === 'stage-save'}
      run={run}
      onClose={() => setStageEditor(null)}
    />}

    <FormDialog
      isOpen={Boolean(extendStageId)}
      onClose={() => setExtendStageId('')}
      onSubmit={() => {
        if (!extendValidMinutes) return
        const id = extendStageId
        setExtendStageId('')
        void stageCommand(id, 'EXTEND', { seconds: extendValidMinutes * 60 })
      }}
      title="延长训练时间"
      submitText="确认延时"
      submitDisabled={!extendValidMinutes}
    >
      <div className={styles.stack}>
        {extendCurrentRemaining !== null && (
          <p className={styles.extendPreview}>当前剩余：<strong>{activityDuration(extendCurrentRemaining)}</strong></p>
        )}
        <div className={styles.extendPresets} role="group" aria-label="快捷延时选项">
          {EXTEND_PRESET_MINUTES.map(minutes => (
            <Button
              key={minutes}
              type="button"
              size="sm"
              variant={extendMinutes === minutes ? 'primary' : 'outline'}
              onClick={() => setExtendMinutes(minutes)}
            >
              +{minutes} 分钟
            </Button>
          ))}
        </div>
        <label className={styles.field}>
          自定义增加时间（分钟）
          <Input type="number" min={1} max={10080} value={extendMinutes} onChange={event => setExtendMinutes(Number(event.target.value))} />
        </label>
        {extendCurrentRemaining !== null && extendValidMinutes > 0 && (
          <p className={styles.extendPreview}>调整后剩余：<strong>{activityDuration(extendCurrentRemaining + extendValidMinutes * 60)}</strong></p>
        )}
      </div>
    </FormDialog>

    <FormDialog
      isOpen={Boolean(advanceStageId)}
      onClose={() => setAdvanceStageId('')}
      onSubmit={() => {
        const id = advanceStageId
        const nextId = nextStage?.id
        setAdvanceStageId('')
        if (nextId) void stageCommand(id, 'END_AND_START_NEXT', { nextStageId: nextId })
      }}
      title="切换到下一阶段？"
      description="当前阶段将结束，并立即开始下一阶段。"
      submitText="结束并开始下一阶段"
      submitDisabled={!nextStage}
    >
      {advanceTargetStage && nextStage ? (
        <div className={styles.advanceCompareWrap}>
          <TableRoot className={styles.advanceCompareTable}>
            <TableHead>
              <TableRow>
                <TableHeaderCell scope="col">项目</TableHeaderCell>
                <TableHeaderCell scope="col">当前阶段</TableHeaderCell>
                <TableHeaderCell scope="col">下一阶段</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              <TableRow>
                <TableCell>名称</TableCell>
                <TableCell>{advanceTargetStage.name}</TableCell>
                <TableCell>{nextStage.name}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>时间</TableCell>
                <TableCell>{advanceCurrentRemaining !== null ? `剩余 ${activityDuration(advanceCurrentRemaining)}` : activityDuration(advanceTargetStage.timeLimitSeconds)}</TableCell>
                <TableCell>{activityDuration(nextStage.timeLimitSeconds)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>学生</TableCell>
                <TableCell>{stageStudentCount(advanceTargetStage)} 人</TableCell>
                <TableCell>{stageStudentCount(nextStage)} 人</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>分组</TableCell>
                <TableCell>{advanceTargetStage.Groups.filter(group => group.status === 'active').length} 组</TableCell>
                <TableCell>{nextStage.Groups.filter(group => group.status === 'active').length} 组</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>题目</TableCell>
                <TableCell>{stageDistinctProblemCount(advanceTargetStage)} 题</TableCell>
                <TableCell>{stageDistinctProblemCount(nextStage)} 题</TableCell>
              </TableRow>
            </TableBody>
          </TableRoot>
        </div>
      ) : (
        <p className={styles.muted}>下一阶段不可用。</p>
      )}
    </FormDialog>
    <ConfirmDialog isOpen={Boolean(endStageId)} onClose={() => setEndStageId('')} onConfirm={() => { const id = endStageId; setEndStageId(''); void stageCommand(id, 'END') }} title="结束当前阶段？" message={`结束“${data.session.Rounds.find(stage => stage.id === endStageId)?.name || '当前阶段'}”后将停止接收新提交，训练仍可继续添加后续阶段。`} confirmText="结束阶段" danger />
    <ConfirmDialog isOpen={Boolean(deleteStageId)} onClose={() => setDeleteStageId('')} onConfirm={() => { const id = deleteStageId; setDeleteStageId(''); if (data) void run('stage-delete', () => deleteTrainingStage(sessionId, id, { expectedRevision: data.session.statusRevision }), '阶段已删除') }} title="删除未开始阶段？" message={`删除“${data.session.Rounds.find(stage => stage.id === deleteStageId)?.name || '这个阶段'}”的设置，不影响其他阶段。`} confirmText="删除阶段" danger />

    <FormDialog
      isOpen={focusOpen}
      onClose={() => setFocusOpen(false)}
      onSubmit={() => {
        if (!data || !currentStage) return
        const items = focusGroups.map(group => ({
          groupId: group.id,
          sessionProblemId: focusDraft[group.id] || null,
        }))
        const focusedCount = items.filter(item => item.sessionProblemId).length
        void run('focus', () => executeTrainingFocusCommand(sessionId, {
          type: 'SYNC_GROUP_FOCUSES',
          expectedRevision: data.session.statusRevision,
          stageId: currentStage.id,
          items,
        }), focusedCount > 0 ? '聚焦设置已保存' : '已恢复自由做题')
        setFocusOpen(false)
      }}
      title="聚焦题目"
      description={currentStage ? `${currentStage.name} · ${stageStatusText[currentStage.lifecycle]}` : '当前没有可操作的阶段'}
      submitText="保存"
      submitDisabled={!focusDraftDirty || Boolean(busy)}
    >
      <div className={classroomStyles.focusMatrix}>
        {focusGroups.length > 1 && sharedFocusAssignments.length > 0 && (
          <div className={`${classroomStyles.focusMatrixRow} ${classroomStyles.focusMatrixAll}`}>
            <span className={classroomStyles.focusMatrixGroup}>
              <strong>所有人</strong>
              <small>统一应用到全部分组</small>
            </span>
            <Select
              aria-label="所有人聚焦题目"
              value={focusAllValue}
              onChange={event => {
                const nextValue = event.target.value
                if (nextValue === '__MIXED__') return
                setFocusDraft(Object.fromEntries(focusGroups.map(group => [group.id, nextValue])))
              }}
            >
              {focusAllValue === '__MIXED__' && <option value="__MIXED__" disabled>按分组分别设置</option>}
              <option value="">自由做题</option>
              {sharedFocusAssignments.map(assignment => (
                <option key={assignment.sessionProblemId} value={assignment.sessionProblemId}>
                  {`${activityProblemLabel(assignment.orderIndex)} - ${assignment.alias || assignment.SessionProblem.titleSnapshot}`}
                </option>
              ))}
            </Select>
          </div>
        )}
        {focusGroups.map(group => {
          const groupAssignments = (currentStage?.Assignments || [])
            .filter(item => item.active && item.groupId === group.id)
            .sort((left, right) => left.orderIndex - right.orderIndex)
          const memberCount = (group.Members || []).filter(member =>
            member.status === 'confirmed' && member.Participant?.status === 'active' && !member.Participant?.accessRevokedAt,
          ).length
          return (
            <div className={classroomStyles.focusMatrixRow} key={group.id}>
              <span className={classroomStyles.focusMatrixGroup}>
                <strong>{group.name}</strong>
                <small>{memberCount} 人</small>
              </span>
              <Select
                aria-label={`${group.name}聚焦题目`}
                value={focusDraft[group.id] || ''}
                disabled={!groupAssignments.length}
                onChange={event => {
                  const nextValue = event.target.value
                  setFocusDraft(current => ({ ...current, [group.id]: nextValue }))
                }}
              >
                <option value="">{groupAssignments.length ? '自由做题' : '暂无题目'}</option>
                {groupAssignments.map(assignment => (
                  <option key={assignment.sessionProblemId} value={assignment.sessionProblemId}>
                    {`${activityProblemLabel(assignment.orderIndex)} - ${assignment.alias || assignment.SessionProblem.titleSnapshot}`}
                  </option>
                ))}
              </Select>
            </div>
          )
        })}
      </div>
    </FormDialog>

    {selected && <SubmissionCodeDialog
      isOpen={submitOpen}
      onClose={() => setSubmitOpen(false)}
      title={`提交 · ${selected.alias || selected.Problem.title}`}
      submitLabel="提交评测"
      language={language}
      languageOptions={languageChoices.languageOptions}
      languageMessage={languageChoices.languageMessage}
      onLanguageChange={(value: string) => changeLanguage(value)}
      code={code}
      onCodeChange={changeCode}
      draftKey={`${user?.userId || sessionKey || 'account'}:${data.session.organizationId || 'personal'}:training:${sessionId}:${selected.id}:${language}`}
      editorKey={selected.id}
      onLocalDraftRestore={value => {
        // 完整本地草稿优先，旧编辑器缓存不能覆盖语言对应的代码。
        if (!draftDirtyRef.current) changeCode(value)
      }}
      readOnly={!canEditDraft}
      submitLoading={busy === 'submit'}
      submitDisabled={!canSubmit || languageChoices.blocked}
      onSubmit={() => void submit()}
    />}

    {submissionTarget?.scopeKey === submissionScopeKey && displayedStage && displayedGroup && <TrainingSubmissionDialog
      sessionId={sessionId}
      stageId={displayedStage.id}
      groupId={displayedGroup.id}
      target={submissionTarget}
      onClose={() => setSubmissionTarget(null)}
      onOpen={setSubmissionDetailId}
      onUpdated={() => void refresh(true)}
    />}
  </PageFrame>
}
