'use client'

import { problemSubmissionLanguageUrl, useSubmissionLanguageChoices } from '@/features/problem/api/useSubmissionLanguageChoices'

import { WorkspaceRequestOrder } from '../model/workspace-request-order'

import type { TrainingWorkspace } from '@oi-manager/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Clock3, Edit3, Focus, Pause, Play, Plus, RefreshCw, Square } from 'lucide-react'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { FormDialog, ConfirmDialog, DetailDialog } from '@/components/ui/Dialogs'
import { StatusBadge } from '@/components/ui/Badge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { SubmissionCodeDialog, SubmissionDetailModal } from '@/features/submission'
import { useAuth } from '@/features/auth'
import {
  ActivityContentTabs,
  ActivityMaterialsPanel,
  type ActivityContentTab,
} from '@/features/activity-content'
import {
  createTrainingStage,
  deleteTrainingStage,
  executeTrainingFocusCommand,
  executeTrainingStageCommand,
  getTrainingDraft,
  getTrainingPeerProgress,
  getTrainingWorkspace,
  listAllManagedTrainingTeams,
  listTrainingParticipantCandidates,
  saveTrainingDraft,
  sendTrainingHeartbeat,
  submitTrainingSolution,
  trainingEventStreamUrl,
  updateTrainingStage,
  updateTrainingVisibility,
} from '../api/trainingSessionApi'
import {
  buildTrainingStagePayload,
  initialTrainingGroups,
  nextTrainingGroupKey,
  trainingStageDraftFingerprint,
  getTrainingGroupValidation,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
  type TrainingStageVisibility,
} from '../model/trainingSetupState'
import { clearSavedTrainingLocalDraft, readTrainingLocalDraft, trainingDraftStorage, writeTrainingLocalDraft, type TrainingLocalDraft } from '../model/training-local-draft'
import { TrainingStageEditor, type TrainingStageTeam } from './TrainingStageEditor'
import {
  TrainingProblemPanel,
  TrainingSolutionPanel,
} from './TrainingActivityContent'
import { TrainingProblemList } from './TrainingProblemList'
import { TrainingSubmissionPanel } from './TrainingSubmissionPanel'
import { TrainingProgressMatrix } from './TrainingProgressMatrix'
import { TrainingReportDialog } from './TrainingReportDialog'
import styles from './TrainingEngine.module.css'
import classroomStyles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type SessionProblem = TrainingWorkspace['effectiveProblems'][number]
type TrainingStage = TrainingWorkspace['session']['Rounds'][number]

const stageStatusText: Record<string, string> = { PENDING: '未开始', RUNNING: '进行中', PAUSED: '已暂停', ENDED: '已结束' }

function formatDuration(seconds: number) {
  const value = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const remainder = value % 60
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0') : minutes + ':' + String(remainder).padStart(2, '0')
}

function RuntimeClock({ elapsed, runningSince, limit }: { elapsed: number; runningSince?: string | null; limit?: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!runningSince) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [runningSince])
  const live = elapsed + (runningSince ? Math.max(0, Math.floor((now - new Date(runningSince).getTime()) / 1000)) : 0)
  return <span>{formatDuration(Math.max(0, Number(limit || 0) - live))} 剩余</span>
}

function problemCatalogFromWorkspace(workspace: TrainingWorkspace) {
  return Object.fromEntries(workspace.session.Problems.map(problem => [problem.Problem.id, {
    problem: {
      id: problem.Problem.id,
      platform: problem.Problem.platform,
      problemId: problem.Problem.problemId,
      title: problem.Problem.title,
      difficulty: problem.Problem.difficulty || undefined,
    },
  }]))
}

function stageGroupsFromWorkspace(stage: TrainingStage, candidates: TrainingSetupParticipant[], inherited: boolean): CreateTrainingGroup[] {
  const candidateMap = new Map(candidates.map(candidate => [candidate.userId, candidate]))
  return stage.Groups.filter(group => group.status === 'active').map(group => ({
    ...(inherited ? {} : { id: group.id }),
    clientKey: nextTrainingGroupKey(),
    name: group.name,
    format: group.format,
    members: (group.Members || []).filter(member => ['confirmed', 'pending'].includes(member.status)).flatMap(member => {
      const userId = member.Participant?.userId || member.invitedUserId
      const fallbackUser = member.Participant?.User || member.InvitedUser
      if (!userId) return []
      const candidate = candidateMap.get(userId)
      return [{
        ...(candidate || {
          userId,
          displayName: fallbackUser?.username || '学生',
          username: fallbackUser?.username || userId,
          avatar: fallbackUser?.avatar || null,
          className: null,
          teamNames: [],
          action: 'EXISTING' as const,
        }),
        action: member.status === 'pending' ? 'INVITE' as const : 'EXISTING' as const,
      }]
    }),
    problemIds: stage.Assignments.filter(assignment => assignment.groupId === group.id && assignment.active).sort((a, b) => a.orderIndex - b.orderIndex).map(assignment => assignment.SessionProblem.Problem.id),
    problemAliases: Object.fromEntries(stage.Assignments.filter(assignment => assignment.groupId === group.id && assignment.active).map(assignment => [assignment.SessionProblem.Problem.id, assignment.alias || undefined])),
  }))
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
    .filter(assignment => !groupId || assignment.groupId === groupId)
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
  const [ranking, setRanking] = useState<Ranking>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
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
  const [draftRevision, setDraftRevision] = useState<number>()
  const draftIdentityRef = useRef('')
  const draftDirtyRef = useRef(false)
  const draftMemoryRef = useRef<Record<string, TrainingLocalDraft>>({})
  const [stageOpen, setStageOpen] = useState(false)
  const [editingStageId, setEditingStageId] = useState('')
  const [activeStageStructureLocked, setActiveStageStructureLocked] = useState(false)
  const [stageName, setStageName] = useState('')
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [stageVisibility, setStageVisibility] = useState<TrainingStageVisibility>({ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
  const [defaultVisibility, setDefaultVisibility] = useState<{ problemIdVisible: boolean; solutionReleasePolicy: 'NEVER' | 'AFTER_STAGE' | 'ALWAYS'; includeAdminInRanking: boolean }>({ problemIdVisible: true, solutionReleasePolicy: 'ALWAYS', includeAdminInRanking: false })
  const [groups, setGroups] = useState<CreateTrainingGroup[]>([])
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>({})
  const [stageTeams, setStageTeams] = useState<TrainingStageTeam[]>([])
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [stageBaseline, setStageBaseline] = useState('')
  const [stageBaseRevision, setStageBaseRevision] = useState<number>()
  const [stagePersistedMemberIds, setStagePersistedMemberIds] = useState<string[]>([])
  const [stageNotice, setStageNotice] = useState('')
  const [stageAttempted, setStageAttempted] = useState(false)
  const [stageReadOnly, setStageReadOnly] = useState(false)
  const stageRequestKey = useRef(createClientUUID())
  const stageLoadVersion = useRef(0)
  const [deleteStageId, setDeleteStageId] = useState('')
  const [endStageId, setEndStageId] = useState('')
  const [advanceStageId, setAdvanceStageId] = useState('')
  const [extendStageId, setExtendStageId] = useState('')
  const [extendMinutes, setExtendMinutes] = useState(10)
  const [focusOpen, setFocusOpen] = useState(false)
  const [focusProblemId, setFocusProblemId] = useState('')
  const [focusScope, setFocusScope] = useState<'GROUP' | 'ALL'>('GROUP')
  const [focusGroupId, setFocusGroupId] = useState('')
  const requestedTab = searchParams.get('tab') as ActivityContentTab | null
  const [classroomTab, setClassroomTab] = useState<ActivityContentTab>(
    ['problemList', 'problems', 'submissions', 'solutions', 'attachments', 'ranking'].includes(requestedTab || '')
      ? requestedTab!
      : 'problemList',
  )
  const [submitOpen, setSubmitOpen] = useState(false)
  const submitOpenRef = useRef(false)
  useEffect(() => { submitOpenRef.current = submitOpen }, [submitOpen])
  const [submissionFilter, setSubmissionFilter] = useState<{ userId?: string; sessionProblemId?: string; scopeKey?: string; key: number }>({ key: 0 })
  const [submissionDetailId, setSubmissionDetailId] = useState<number | null>(null)
  const [rankingSubmissionContext, setRankingSubmissionContext] = useState<{ scopeKey: string; userId: string; userName: string; problemId: string; problemTitle: string } | null>(null)
  const [recentSubmission, setRecentSubmission] = useState<{ id: number; sessionProblemId: string }>()

  const stageValidationResult = useMemo(() => getTrainingGroupValidation(groups, blockedByGroup, activeStageStructureLocked ? 'start' : 'draft'), [activeStageStructureLocked, blockedByGroup, groups])
  const stageValidation = stageValidationResult.message
  const stageDirty = Boolean(stageOpen && (
    trainingStageDraftFingerprint(stageName, durationMinutes, groups, stageVisibility) !== stageBaseline
    || Object.values(blockedByGroup).some(Boolean)
  ))

  const navigateActivity = useCallback((
    patch: Partial<{ tab: ActivityContentTab; stage: string; group: string; problem: string }>,
    mode: 'push' | 'replace' = 'push',
  ) => {
    const next = new URLSearchParams(pendingNavigationQuery.current ?? searchParams.toString())
    for (const [key, value] of Object.entries(patch)) {
      if (!value || (key === 'tab' && value === 'problemList')) next.delete(key)
      else next.set(key, value)
    }
    const href = `${pathname}${next.size ? `?${next}` : ''}`
    pendingNavigationQuery.current = next.toString()
    mode === 'push' ? router.push(href, { scroll: false }) : router.replace(href, { scroll: false })
  }, [pathname, router, searchParams])

  const refresh = useCallback(async (quiet = false) => {
    const request = workspaceRequest.current.begin(workspaceScope)
    const current = request.current
    if (!quiet) setLoading(true)
    setLoadError('')
    try {
      const workspace = await getTrainingWorkspace(sessionId)
      if (!request.accept(workspace.session.statusRevision)) return
      setData(workspace)
      const visibleStages = workspace.session.Rounds.filter(stage => workspace.manager || stage.lifecycle !== 'PENDING')
      const fallbackStageId = workspace.session.currentRoundId && visibleStages.some(stage => stage.id === workspace.session.currentRoundId)
        ? workspace.session.currentRoundId
        : visibleStages.at(-1)?.id || ''
      const nextViewStageId = visibleStages.some(stage => stage.id === viewStageIdRef.current) ? viewStageIdRef.current : fallbackStageId
      const nextViewStage = visibleStages.find(stage => stage.id === nextViewStageId)
      const participantGroupId = nextViewStageId === workspace.session.currentRoundId ? workspace.participant?.currentGroupId : undefined
      const fallbackGroupId = participantGroupId && nextViewStage?.Groups.some(group => group.id === participantGroupId)
        ? participantGroupId
        : nextViewStage?.Groups[0]?.id || ''
      const nextViewGroupId = nextViewStage?.Groups.some(group => group.id === viewGroupIdRef.current) ? viewGroupIdRef.current : fallbackGroupId
      viewStageIdRef.current = nextViewStageId
      viewGroupIdRef.current = nextViewGroupId
      setViewStageId(nextViewStageId)
      setViewGroupId(nextViewGroupId)
      const viewedProblems = stageProblems(nextViewStage, nextViewGroupId)
      const activeFocus = Boolean(workspace.participant && workspace.session.Overlays.some(overlay =>
        overlay.type === 'FOCUS_PROBLEM'
        && overlay.status === 'active'
        && overlay.targetType === 'GROUP'
        && overlay.targetId === nextViewGroupId
        && overlay.sessionProblemId))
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
      if (focusJustStarted) setClassroomTab('problems')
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
      if (current()) setLoadError(publicErrorMessage(error, '训练加载失败'))
    } finally {
      if (current()) setLoading(false)
    }
  }, [sessionId, workspaceScope])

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
    const stream = new EventSource(trainingEventStreamUrl(sessionId, organizationId))
    const update = () => void refresh(true)
    stream.addEventListener('training', update)
    stream.addEventListener('resync_required', update)
    return () => stream.close()
  }, [organizationId, refresh, sessionId])

  useEffect(() => {
    if (!stageOpen || stageReadOnly || stageBaseRevision === undefined || !data) return
    if (data.session.statusRevision !== stageBaseRevision) {
      setStageNotice('训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。')
    }
  }, [data, stageBaseRevision, stageOpen, stageReadOnly])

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
  const submissionScopeKey = `${viewStageId}:${viewGroupId}`
  const activeSubmissionFilter: typeof submissionFilter = submissionFilter.scopeKey === submissionScopeKey ? submissionFilter : { key: 0 }
  const activeRankingSubmission = rankingSubmissionContext?.scopeKey === submissionScopeKey ? rankingSubmissionContext : null

  useEffect(() => {
    setSubmissionFilter({ key: 0 })
    setRankingSubmissionContext(null)
  }, [viewStageId, viewGroupId])

  useEffect(() => {
    if (!visibleStages.length) return
    const query = searchParams.toString()
    // 导航完成前不把旧地址写回正在切换的分组，刷新数据也不重复载入地址状态。
    if (pendingNavigationQuery.current !== null && pendingNavigationQuery.current !== query) return
    pendingNavigationQuery.current = null
    if (appliedNavigationQuery.current === query) return
    const firstNavigation = appliedNavigationQuery.current === null
    appliedNavigationQuery.current = query
    const urlTab = searchParams.get('tab')
    const normalizedTab = ['problemList', 'problems', 'submissions', 'solutions', 'attachments', 'ranking'].includes(urlTab || '')
      ? urlTab as ActivityContentTab
      : firstNavigation && activeFocusRef.current ? 'problems' : 'problemList'
    setClassroomTab(normalizedTab)
    const urlStageId = searchParams.get('stage')
    const urlStage = visibleStages.find(stage => stage.id === urlStageId)
    if (urlStage) {
      skipNavigationWrite.current = true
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
        setSubmitOpen(false)
        setSubmissionDetailId(null)
      }
      setSelectedId(current => current === nextProblemId ? current : nextProblemId)
    }
  }, [searchParams, visibleStages])

  useEffect(() => {
    if (pendingNavigationQuery.current !== null) return
    if (skipNavigationWrite.current) {
      skipNavigationWrite.current = false
      return
    }
    if (!data || !viewStageId || !viewGroupId) return
    const next = new URLSearchParams(searchParams.toString())
    next.set('stage', viewStageId)
    next.set('group', viewGroupId)
    if (selectedProblemId) next.set('problem', selectedProblemId)
    else next.delete('problem')
    if (classroomTab === 'problemList') next.delete('tab')
    else next.set('tab', classroomTab)
    if (next.toString() !== searchParams.toString()) {
      pendingNavigationQuery.current = next.toString()
      router.replace(`${pathname}?${next}`, { scroll: false })
    }
  }, [classroomTab, data, pathname, router, searchParams, selectedProblemId, viewGroupId, viewStageId])

  const currentStage = data?.session.currentRound
  const nextStage = currentStage
    ? data?.session.Rounds.find(stage => stage.orderIndex > currentStage.orderIndex && stage.lifecycle === 'PENDING')
    : undefined
  const editingStage = data?.session.Rounds.find(stage => stage.id === editingStageId)
  const selectedPermission = selected ? data?.permissions[selected.id] : undefined
  const viewingCurrentStage = Boolean(displayedStage && displayedStage.id === currentStage?.id)
  const historicalReadOnly = Boolean(data?.participant && !viewingCurrentStage)
  const canEditDraft = Boolean(selected && selectedPermission?.canEdit && !historicalReadOnly)
  const selectedReadOnly = Boolean(data?.participant && selected && !canEditDraft)
  const selectedReadOnlyLabel = historicalReadOnly
    ? '历史阶段只读'
    : displayedStage?.lifecycle === 'PAUSED'
      ? '阶段已暂停'
      : displayedStage?.lifecycle === 'ENDED'
        ? '阶段已结束'
        : selectedPermission && !selectedPermission.canEdit
          ? selectedPermission.reason
          : '当前不可编辑'
  const canSubmit = Boolean(selected && selectedPermission?.canSubmit && viewingCurrentStage && currentStage?.lifecycle === 'RUNNING')
  const focusGroups = useMemo(() => currentStage?.Groups.filter(group => group.status === 'active') || [], [currentStage])
  const focusAssignments = useMemo(() => {
    if (!currentStage) return []
    const targetGroupId = focusGroupId || focusGroups[0]?.id || ''
    if (focusScope === 'GROUP') {
      return currentStage.Assignments
        .filter(item => item.active && item.groupId === targetGroupId)
        .sort((left, right) => left.orderIndex - right.orderIndex)
    }
    const sets = focusGroups.map(group => new Set(currentStage.Assignments
      .filter(item => item.active && item.groupId === group.id)
      .map(item => item.sessionProblemId)))
    if (!sets.length) return []
    return currentStage.Assignments
      .filter(item => item.active && item.groupId === focusGroups[0].id && sets.every(set => set.has(item.sessionProblemId)))
      .sort((left, right) => left.orderIndex - right.orderIndex)
  }, [currentStage, focusGroupId, focusGroups, focusScope])
  const focusAffectedCount = useMemo(() => {
    if (!currentStage) return 0
    const targetGroups = focusScope === 'ALL' ? focusGroups : focusGroups.filter(group => group.id === (focusGroupId || focusGroups[0]?.id))
    return targetGroups.reduce((sum, group) => sum + (group.Members || []).filter(member =>
      member.status === 'confirmed' && member.Participant?.status === 'active' && !member.Participant?.accessRevokedAt).length, 0)
  }, [currentStage, focusGroupId, focusGroups, focusScope])

  useEffect(() => {
    if (!focusOpen) return
    if (!focusAssignments.some(item => item.sessionProblemId === focusProblemId)) {
      setFocusProblemId(focusAssignments[0]?.sessionProblemId || '')
    }
  }, [focusAssignments, focusOpen, focusProblemId])

  useEffect(() => {
    setRanking(current => current?.stageId === displayedStage?.id && current?.groupId === displayedGroup?.id ? current : undefined)
    setRankingError('')
    if (!data || !displayedStage || !displayedGroup) return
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
      setRankingError(publicErrorMessage(error, `${displayedGroup.name}进度暂不可用`))
    })
    return () => { active = false }
  }, [data, displayedGroup, displayedStage, rankingKeyword, rankingPage, sessionId])

  useEffect(() => {
    const identity = !data?.manager && selectedProblemId
      ? `${user?.userId || sessionKey || 'account'}:${data?.session.organizationId || 'personal'}:${sessionId}:${selectedProblemId}`
      : ''
    draftIdentityRef.current = identity
    const cached = identity ? draftMemoryRef.current[identity] || readTrainingLocalDraft(trainingDraftStorage(), identity) : undefined
    if (cached) draftMemoryRef.current[identity] = cached
    draftDirtyRef.current = Boolean(cached)
    setCode(cached?.code || '')
    setLanguage(cached?.language || 'cpp17')
    setDraftRevision(undefined)
    if (!identity) return
    let active = true
    void getTrainingDraft(sessionId, selectedProblemId).then(draft => {
      if (!active || draftIdentityRef.current !== identity) return
      setDraftRevision(draft?.revision)
      if (draftDirtyRef.current) return
      setCode(draft?.code || '')
      setLanguage(draft?.language || 'cpp17')
    }).catch(error => {
      if (active && draftIdentityRef.current === identity) toast.error(publicErrorMessage(error, '代码草稿加载失败'))
    })
    return () => { active = false }
  }, [data?.manager, data?.session.organizationId, selectedProblemId, sessionId, sessionKey, toast, user?.userId])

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

  const openStageEditor = async (stage?: TrainingStage) => {
    if (!data) return
    const editorBaseRevision = data.session.statusRevision
    const loadVersion = ++stageLoadVersion.current
    setBusy('stage-load')
    try {
      const orderedStages = [...data.session.Rounds].sort((left, right) => left.orderIndex - right.orderIndex)
      const source = stage || orderedStages.at(-1)
      const memberUserIds = source
        ? [...new Set(source.Groups.flatMap(group => (group.Members || []).flatMap(member => member.Participant?.userId || member.invitedUserId ? [member.Participant?.userId || member.invitedUserId as string] : [])))]
        : []
      const [candidateResult, teamResult] = await Promise.allSettled([
        memberUserIds.length ? listTrainingParticipantCandidates({
          sessionId,
          organizationId: data.session.organizationId || undefined,
          teamId: data.session.organizationId ? undefined : data.session.teamId || undefined,
          selectedUserIds: memberUserIds,
        }) : Promise.resolve(null),
        listAllManagedTrainingTeams(data.session.organizationId || undefined),
      ])
      if (stageLoadVersion.current !== loadVersion) return
      const candidateResponse = candidateResult.status === 'fulfilled' ? candidateResult.value : null
      if (candidateResponse && !candidateResponse.ok) toast.error(candidateResponse.error.userMessage || '学生资料加载失败')
      if (teamResult.status === 'rejected') toast.error('团队筛选暂不可用，仍可搜索学生')
      const nextCandidates = candidateResponse?.ok ? candidateResponse.data.items as TrainingSetupParticipant[] : []
      const nextCatalog = problemCatalogFromWorkspace(data)
      const nextStageName = stage?.name || '第 ' + ((orderedStages.at(-1)?.orderIndex ?? -1) + 2) + ' 阶段'
      const nextDuration = Math.max(1, Math.round(Number(source?.timeLimitSeconds || 3600) / 60))
      const nextGroups = source ? stageGroupsFromWorkspace(source, nextCandidates, !stage) : initialTrainingGroups()
      const resolvedGroups = nextGroups.length ? nextGroups : initialTrainingGroups()
      const nextVisibility: TrainingStageVisibility = {
        problemIdVisible: source?.problemIdVisible ?? null,
        solutionReleasePolicy: source?.solutionReleasePolicy ?? null,
        includeAdminInRanking: source?.includeAdminInRanking ?? null,
      }
      const managedTeams = teamResult.status === 'fulfilled' ? teamResult.value : []
      const visibleTeams = data.session.organizationId ? managedTeams : managedTeams.filter(team => team.id === data.session.teamId)
      setEditingStageId(stage?.id || '')
      setActiveStageStructureLocked(Boolean(stage && stage.lifecycle !== 'PENDING'))
      setStageReadOnly(stage?.lifecycle === 'ENDED')
      setStageName(nextStageName)
      setDurationMinutes(nextDuration)
      setStageVisibility(nextVisibility)
      setGroups(resolvedGroups)
      setCatalog(nextCatalog)
      setStageTeams(visibleTeams)
      setBlockedByGroup({})
      setStageAttempted(false)
      setStageNotice(!stage && source ? `已沿用“${source.name}”的设置，可直接调整。` : '')
      setStageBaseline(trainingStageDraftFingerprint(nextStageName, nextDuration, resolvedGroups, nextVisibility))
      setStageBaseRevision(editorBaseRevision)
      setStagePersistedMemberIds(stage ? memberUserIds : [])
      stageRequestKey.current = createClientUUID()
      setStageOpen(true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '阶段设置加载失败'))
    } finally {
      if (stageLoadVersion.current === loadVersion) setBusy('')
    }
  }

  const saveStage = async (startImmediately = false) => {
    if (!data || stageReadOnly || stageBaseRevision === undefined) return
    setStageAttempted(true)
    const metadataError = !stageName.trim() ? '请填写阶段名称' : !Number.isFinite(durationMinutes) || durationMinutes < 1 ? '阶段时长至少为 1 分钟' : durationMinutes > 10080 ? '阶段时长不能超过 7 天' : ''
    const error = metadataError || getTrainingGroupValidation(groups, blockedByGroup, startImmediately || activeStageStructureLocked ? 'start' : 'draft').message
    if (error) {
      toast.error(error)
      return
    }
    if (startImmediately && !groups.some(group => group.members.some(member => member.action !== 'INVITE'))) {
      toast.error('至少需要一名已确认学生才能开始阶段')
      return
    }
    if (data.session.statusRevision !== stageBaseRevision) {
      const message = '训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。'
      setStageNotice(message)
      toast.error(message)
      return
    }
    const body = {
      expectedRevision: stageBaseRevision,
      stage: buildTrainingStagePayload(stageName, durationMinutes, groups, catalog, stageVisibility),
      startImmediately: editingStageId ? false : startImmediately,
      idempotencyKey: stageRequestKey.current,
    }
    const ok = await run('stage-save', () => editingStageId
      ? updateTrainingStage(sessionId, editingStageId, body)
      : createTrainingStage(sessionId, body), editingStageId ? '阶段设置已保存' : startImmediately ? '新阶段已保存并开始' : '新阶段已保存')
    if (ok) {
      setStageBaseline(trainingStageDraftFingerprint(stageName, durationMinutes, groups, stageVisibility))
      setStageOpen(false)
    } else {
      setStageNotice('阶段设置未保存，当前输入仍保留在此页面，请核对提示后重试。')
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

  const saveDraft = async () => {
    if (!selected || !canEditDraft) return
    const identity = draftIdentityRef.current
    const sent = { code, language }
    await run('draft', async () => {
      const saved = await saveTrainingDraft(sessionId, selected.id, {
        code: sent.code,
        language: sent.language,
        expectedRevision: draftRevision,
        editorFocused: true,
      })
      if (!saved.ok) throw saved.error
      if (draftIdentityRef.current === identity) {
        setDraftRevision(saved.data.revision)
        const latest = draftMemoryRef.current[identity]
        const unchanged = latest
          && latest.code === sent.code
          && latest.language === sent.language
        if (unchanged) {
          delete draftMemoryRef.current[identity]
          clearSavedTrainingLocalDraft(trainingDraftStorage(), identity, sent)
          draftDirtyRef.current = false
        }
      }
      return saved
    }, '草稿已保存')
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
  if (loadError || !data) return <PageFrame><Section><div className={styles.errorPanel}><p>{loadError || '训练不存在'}</p><Button icon={<RefreshCw size={16} />} onClick={() => void refresh()}>重试</Button></div></Section></PageFrame>

  const openFocus = (problemId?: string) => {
    if (!currentStage || !['RUNNING', 'PAUSED'].includes(currentStage.lifecycle)) {
      toast.error('只能对当前运行中或暂停中的阶段设置聚焦')
      return
    }
    const preferredGroupId = displayedStage?.id === currentStage.id && displayedGroup?.id
      ? displayedGroup.id
      : currentStage.Groups[0]?.id || ''
    setFocusScope('GROUP')
    setFocusGroupId(preferredGroupId)
    const available = currentStage.Assignments
      .filter(item => item.active && item.groupId === preferredGroupId)
      .sort((left, right) => left.orderIndex - right.orderIndex)
    setFocusProblemId(problemId && available.some(item => item.sessionProblemId === problemId)
      ? problemId
      : available[0]?.sessionProblemId || '')
    setFocusOpen(true)
  }

  const hasStartedStage = data.session.Rounds.some(stage => stage.lifecycle !== 'PENDING')
  const controlStage = currentStage || data.session.Rounds.find(stage => stage.lifecycle === 'PENDING')
  const otherStages = data.session.Rounds.filter(stage => stage.id !== controlStage?.id)
  const renderStageControl = (stage: TrainingStage) => <article className={styles.stageTimelineItem} key={stage.id}>
    <div><strong>{stage.name}</strong><span>{stageStatusText[stage.lifecycle]} · {Math.round(Number(stage.timeLimitSeconds || 0) / 60)} 分钟 · {stage.Groups.length} 组</span></div>
    <div className={styles.stageActions}>
      <Button size="sm" variant="outline" icon={<Edit3 size={15} />} onClick={() => void openStageEditor(stage)}>{stage.lifecycle === 'ENDED' ? '查看' : '设置'}</Button>
      {stage.lifecycle === 'PENDING' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(data.session.currentRoundId) || Boolean(busy)} onClick={() => void stageCommand(stage.id, 'START')}>开始</Button>}
      {stage.lifecycle === 'RUNNING' && <Button size="sm" variant="outline" icon={<Pause size={15} />} disabled={Boolean(busy)} onClick={() => void stageCommand(stage.id, 'PAUSE')}>暂停</Button>}
      {stage.lifecycle === 'PAUSED' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(busy)} onClick={() => void stageCommand(stage.id, 'RESUME')}>继续</Button>}
      {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <>
        <Button size="sm" variant="outline" icon={<Clock3 size={15} />} disabled={Boolean(busy)} onClick={() => setExtendStageId(stage.id)}>延时</Button>
        {stage.id === currentStage?.id && nextStage && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(busy)} onClick={() => setAdvanceStageId(stage.id)}>切换到下一阶段</Button>}
        <Button size="sm" variant="danger" icon={<Square size={15} />} disabled={Boolean(busy)} onClick={() => setEndStageId(stage.id)}>结束阶段</Button>
      </>}
      {stage.lifecycle === 'PENDING' && <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => setDeleteStageId(stage.id)}>删除</Button>}
    </div>
  </article>
  const idleStateLabel = hasStartedStage ? '当前无运行阶段' : '第 1 阶段待开始'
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
      description={[currentStage?.name, currentStage ? stageStatusText[currentStage.lifecycle] : '当前没有运行中的阶段'].filter(Boolean).join(' · ')}
      actions={<><StatusBadge variant={data.session.state === 'RUNNING' ? 'success' : data.session.state === 'PAUSED' ? 'warning' : 'neutral'}>{data.session.state === 'IDLE' ? idleStateLabel : data.session.state === 'RUNNING' ? '进行中' : '已暂停'}</StatusBadge>{data.manager && <><Button variant="outline" onClick={() => { setDefaultVisibility({ problemIdVisible: data.session.problemIdVisible !== false, solutionReleasePolicy: data.session.solutionReleasePolicy || 'ALWAYS', includeAdminInRanking: data.session.includeAdminInRanking === true }); setVisibilityOpen(true) }}>训练设置</Button><Button variant="outline" onClick={() => setReportOpen(true)}>查看训练报告</Button></>}<Button variant="outline" icon={<RefreshCw size={16} />} onClick={() => void refresh()}>刷新</Button></>}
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
        setSubmissionFilter({ sessionProblemId: problem.sessionProblemId, userId: entry.user.id, scopeKey: `${reportRanking.stageId}:${reportRanking.groupId}`, key: Date.now() })
        navigateActivity({ stage: reportRanking.stageId, group: reportRanking.groupId, problem: problem.sessionProblemId, tab: 'submissions' })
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
    {data.session.description && <details className={styles.trainingDescription}><summary>训练说明</summary><p>{data.session.description}</p></details>}

    {currentStage && <Section className={styles.runtimeStrip}>
      <div><Clock3 size={18} /><span>正在运行</span><strong>{currentStage.name}</strong><RuntimeClock elapsed={currentStage.activeElapsedSeconds} runningSince={currentStage.runningSince} limit={currentStage.timeLimitSeconds} /></div>
    </Section>}

    {data.manager && <Section title="阶段控制" description="这里控制当前运行状态；下方分组标签统一控制题目和排名的查看范围。" actions={<div className={styles.actions}>{currentStage && <Button variant="outline" icon={<Focus size={16} />} onClick={() => openFocus(selected?.id)}>聚焦题目</Button>}<Button icon={<Plus size={16} />} loading={busy === 'stage-load'} onClick={() => void openStageEditor()}>添加阶段</Button></div>}>
      {controlStage && renderStageControl(controlStage)}
      {Boolean(otherStages.length) && <details className={styles.stageManagement}>
        <summary>其他阶段（{otherStages.length}）</summary>
        <div className={styles.stageTimeline}>
        {otherStages.map(renderStageControl)}
        </div>
      </details>}
    </Section>}

    {!data.manager && !visibleStages.length ? <Section title="等待老师开始阶段" description="老师开始阶段后，这里会显示你的分组、题目和提交入口。无需重复加入训练。">{null}</Section> : <>
    <Section>
      <div className={classroomStyles.scopeBar}>
        <strong>正在查看：{displayedStage?.name || '暂无阶段'} / {displayedGroup?.name || '暂无分组'}</strong>
        {displayedGroup?.format && <span>{displayedGroup.format}{historicalReadOnly ? ' · 只读' : ''}</span>}
      </div>
      {visibleStages.length > 1 && <div className={classroomStyles.scopeTabs} role="tablist" aria-label="训练阶段">
        {visibleStages.map(stage => <Button
          key={stage.id}
          type="button"
          variant={stage.id === displayedStage?.id ? 'primary' : 'text'}
          size="sm"
          role="tab"
          aria-selected={stage.id === displayedStage?.id}
          title={stageStatusText[stage.lifecycle]}
          onClick={() => {
            const nextGroupId = stage.Groups[0]?.id || ''
            const nextProblemId = stageProblems(stage, nextGroupId)[0]?.id || ''
            viewStageIdRef.current = stage.id
            viewGroupIdRef.current = nextGroupId
            setViewStageId(stage.id)
            setViewGroupId(nextGroupId)
            setSelectedId(nextProblemId)
            setRankingPage(1)
            setSubmitOpen(false)
            setSubmissionDetailId(null)
            navigateActivity({ stage: stage.id, group: nextGroupId, problem: nextProblemId })
          }}
        >{stage.name}</Button>)}
      </div>}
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
            setRankingPage(1)
            setSubmitOpen(false)
            setSubmissionDetailId(null)
            navigateActivity({ stage: displayedStage.id, group: group.id, problem: nextProblemId })
          }}
        >{group.name}</Button>)}
      </div>}
    </Section>

    <div className={classroomStyles.classroomTabs}>
      <ActivityContentTabs
        label="训练内容"
        materialsLabel="训练资料"
        problemListVisible
        value={classroomTab}
        onChange={tab => {
          setClassroomTab(tab)
          navigateActivity({ tab })
        }}
      />
    </div>

    </>}

    {classroomTab === 'attachments' && <ActivityMaterialsPanel kind="training" id={sessionId}
      scopeKey={`${sessionKey}:${pathname}`}
      refreshKey={String(data.session.statusRevision)} />}

    {displayedStage && displayedGroup ? <>
      {classroomTab === 'problemList' && <TrainingProblemList
        key={`${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        manager={data.manager}
        contentRevision={data.session.statusRevision}
        progress={ranking?.stageId === displayedStage.id && ranking.groupId === displayedGroup.id ? ranking : undefined}
        progressError={rankingError}
        onRetryProgress={() => void refresh(true)}
        onSelect={problemId => {
          setSelectedId(String(problemId))
          setClassroomTab('problems')
          navigateActivity({ stage: displayedStage.id, group: displayedGroup.id, problem: problemId, tab: 'problems' })
        }}
      />}
      {classroomTab === 'problems' && <TrainingProblemPanel
        key={`${sessionKey}:${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        selectedId={selectedId}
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
          {!data.manager && <Button
            disabled={!canEditDraft}
            onClick={() => setSubmitOpen(true)}
          >提交代码</Button>}
          {data.manager && viewingCurrentStage && <Button
            variant="outline"
            icon={<Focus size={16} />}
            onClick={() => openFocus(problem.sessionProblemId)}
          >聚焦本组</Button>}
          {visibleRecentSubmission?.sessionProblemId === problem.sessionProblemId && <p className={styles.stageEditorNotice}>
            最近提交：{trainingSubmissionStatus(visibleRecentSubmission.status, visibleRecentSubmission.result)} · <Button variant="text" onClick={() => setSubmissionDetailId(visibleRecentSubmission.id)}>查看 #{visibleRecentSubmission.id}</Button>
          </p>}
        </>}
      />}

      {classroomTab === 'submissions' && <TrainingSubmissionPanel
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
        initialProblemId={activeSubmissionFilter.sessionProblemId}
        initialUserId={activeSubmissionFilter.userId}
        resetKey={activeSubmissionFilter.key}
        onOpen={setSubmissionDetailId}
      />}

      {classroomTab === 'solutions' && <TrainingSolutionPanel
        key={`${sessionKey}:${sessionId}:${displayedStage.id}:${displayedGroup.id}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
      />}

      {classroomTab === 'ranking' && (ranking ? <TrainingProgressMatrix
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
          setRankingSubmissionContext({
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
      /> : <p className={styles.muted}>{rankingError || '当前阶段没有组内排名。'}</p>)}
    </> : classroomTab !== 'attachments' && data.manager ? <p className={styles.muted}>当前没有可查看的阶段。</p> : null}

    <FormDialog
      isOpen={stageOpen}
      onClose={() => setStageOpen(false)}
      title={stageReadOnly ? '查看阶段' : editingStageId ? '设置阶段' : '添加阶段'}
      description={stageReadOnly ? '本阶段已结束，以下为保存的历史安排。' : editingStage?.lifecycle === 'PENDING' ? '可先保存不完整安排，补齐学生和题目后才能开始。' : editingStageId ? '保存后应用于本阶段。' : '保存只会建立阶段，不会结束或切换当前阶段。'}
      size="wide"
      dirty={!stageReadOnly && stageDirty}
      loading={busy === 'stage-save'}
      footer={requestClose => stageReadOnly
        ? <Button variant="secondary" onClick={requestClose}>关闭</Button>
        : <>
          <Button variant="secondary" onClick={requestClose} disabled={busy === 'stage-save'}>取消</Button>
          <Button variant="outline" onClick={() => void saveStage(false)} loading={busy === 'stage-save'}>保存</Button>
          {!editingStageId && !data.session.currentRoundId && <Button icon={<Play size={16} />} onClick={() => void saveStage(true)} loading={busy === 'stage-save'}>保存并开始</Button>}
        </>}
    >
      <TrainingStageEditor
        stageName={stageName}
        durationMinutes={durationMinutes}
        visibility={stageVisibility}
        groups={groups}
        catalog={catalog}
        blockedByGroup={blockedByGroup}
        candidateScope={{ sessionId, organizationId: data.session.organizationId || undefined, fixedTeamId: data.session.teamId || undefined }}
        teams={stageTeams}
        activeStructureLocked={activeStageStructureLocked}
        readOnly={stageReadOnly}
        persisted={Boolean(editingStageId)}
        persistedMemberIds={stagePersistedMemberIds}
        notice={stageNotice}
        validationMessage={stageAttempted ? stageValidation : undefined}
        validationGroupKey={stageAttempted ? stageValidationResult.groupKey : undefined}
        onStageNameChange={setStageName}
        onDurationChange={setDurationMinutes}
        onVisibilityChange={setStageVisibility}
        onGroupsChange={setGroups}
        onCatalogChange={setCatalog}
        onBlockedChange={(key, blocked) => setBlockedByGroup(current => current[key] === blocked ? current : { ...current, [key]: blocked })}
      />
    </FormDialog>

    <FormDialog isOpen={Boolean(extendStageId)} onClose={() => setExtendStageId('')} onSubmit={() => { const id = extendStageId; setExtendStageId(''); void stageCommand(id, 'EXTEND', { seconds: extendMinutes * 60 }) }} title="延长阶段时间" submitText="确认延长">
      <label className={styles.field}>增加分钟<Input type="number" min={1} value={extendMinutes} onChange={event => setExtendMinutes(Number(event.target.value))} /></label>
    </FormDialog>
    <ConfirmDialog isOpen={Boolean(advanceStageId)} onClose={() => setAdvanceStageId('')} onConfirm={() => { const id = advanceStageId; const nextId = nextStage?.id; setAdvanceStageId(''); if (nextId) void stageCommand(id, 'END_AND_START_NEXT', { nextStageId: nextId }) }} title="切换到下一阶段？" message={nextStage ? `结束当前阶段，并立即开始“${nextStage.name}”。` : '下一阶段不可用。'} confirmText="确认切换" />
    <ConfirmDialog isOpen={Boolean(endStageId)} onClose={() => setEndStageId('')} onConfirm={() => { const id = endStageId; setEndStageId(''); void stageCommand(id, 'END') }} title="结束当前阶段？" message={`结束“${data.session.Rounds.find(stage => stage.id === endStageId)?.name || '当前阶段'}”后将停止接收新提交，训练仍可继续添加后续阶段。`} confirmText="结束阶段" danger />
    <ConfirmDialog isOpen={Boolean(deleteStageId)} onClose={() => setDeleteStageId('')} onConfirm={() => { const id = deleteStageId; setDeleteStageId(''); if (data) void run('stage-delete', () => deleteTrainingStage(sessionId, id, { expectedRevision: data.session.statusRevision }), '阶段已删除') }} title="删除未开始阶段？" message={`删除“${data.session.Rounds.find(stage => stage.id === deleteStageId)?.name || '这个阶段'}”的设置，不影响其他阶段。`} confirmText="删除阶段" danger />

    <FormDialog
      isOpen={focusOpen}
      onClose={() => setFocusOpen(false)}
      onSubmit={() => {
        if (!data || !currentStage || !focusProblemId) return
        void run('focus', () => executeTrainingFocusCommand(sessionId, {
          type: 'FOCUS_PROBLEM',
          expectedRevision: data.session.statusRevision,
          stageId: currentStage.id,
          targetType: focusScope,
          targetId: focusScope === 'GROUP' ? focusGroupId : null,
          sessionProblemId: focusProblemId,
        }), focusScope === 'ALL' ? '已聚焦本阶段全部分组' : '已聚焦目标分组')
        setFocusOpen(false)
      }}
      title="聚焦题目"
      description={currentStage ? `${currentStage.name} · ${stageStatusText[currentStage.lifecycle]}` : '当前没有可操作的阶段'}
      submitText="开始聚焦"
      submitDisabled={!focusProblemId || focusAffectedCount === 0}
    >
      {focusGroups.length > 1 && <label className={styles.field}>作用范围<Select value={focusScope === 'ALL' ? 'ALL' : focusGroupId} onChange={event => {
        if (event.target.value === 'ALL') {
          setFocusScope('ALL')
          setFocusGroupId('')
        } else {
          setFocusScope('GROUP')
          setFocusGroupId(event.target.value)
        }
      }}>
        {focusGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        <option value="ALL">本阶段全部分组</option>
      </Select></label>}
      {focusGroups.length === 1 && <p className={classroomStyles.focusSummary}>作用范围：{focusGroups[0]?.name}</p>}
      <label className={styles.field}>聚焦题目<Select value={focusProblemId} onChange={event => setFocusProblemId(event.target.value)} disabled={!focusAssignments.length}>
        {focusAssignments.map(assignment => <option key={assignment.sessionProblemId} value={assignment.sessionProblemId}>{assignment.alias || assignment.SessionProblem.titleSnapshot}</option>)}
      </Select></label>
      {focusScope === 'ALL' && !focusAssignments.length && <p className={styles.stageEditorError}>本阶段各组没有共同题目，请选择一个分组进行聚焦。</p>}
      <p className={classroomStyles.focusSummary}>将影响 {focusAffectedCount} 名已确认且仍有训练访问权的学生。聚焦不会改变题目分配、成绩、题解权限或计时。</p>
      {currentStage && data.session.Overlays.some(overlay => overlay.type === 'FOCUS_PROBLEM' && overlay.status === 'active') && <div className={styles.stageCandidateList}>
        {focusGroups.flatMap(group => {
          const overlay = data.session.Overlays.find(item => item.type === 'FOCUS_PROBLEM' && item.status === 'active' && item.targetType === 'GROUP' && item.targetId === group.id)
          if (!overlay) return []
          const problem = currentStage.Assignments.find(item => item.groupId === group.id && item.sessionProblemId === overlay.sessionProblemId)
          return [<div className={styles.stageCandidateRow} key={group.id}>
            <span className={styles.stagePersonText}><strong>{group.name}</strong><small>正在聚焦：{problem?.alias || problem?.SessionProblem.titleSnapshot || '当前题目'}</small></span>
            <Button size="sm" variant="outline" onClick={() => void run(`focus-end:${group.id}`, () => executeTrainingFocusCommand(sessionId, {
              type: 'END_FOCUS',
              expectedRevision: data.session.statusRevision,
              stageId: currentStage.id,
              targetType: 'GROUP',
              targetId: group.id,
              sessionProblemId: null,
            }), `已结束${group.name}的聚焦`)}>结束聚焦</Button>
          </div>]
        })}
      </div>}
    </FormDialog>

    {selected && <SubmissionCodeDialog
      isOpen={submitOpen}
      onClose={() => setSubmitOpen(false)}
      title={`提交 · ${selected.alias || selected.Problem.title}`}
      description="代码只会提交到当前训练题目；提交成功后会自动打开评测详情。"
      submissionHint="提交后会自动打开评测详情；训练草稿会保留在本机和训练草稿中。"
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
      saveDraftLoading={busy === 'draft'}
      saveDraftDisabled={!canEditDraft}
      onSaveDraft={() => void saveDraft()}
      submitLoading={busy === 'submit'}
      submitDisabled={!canSubmit || languageChoices.blocked}
      onSubmit={() => void submit()}
    />}

    <DetailDialog
      isOpen={Boolean(activeRankingSubmission)}
      onClose={() => setRankingSubmissionContext(null)}
      title={activeRankingSubmission ? `${activeRankingSubmission.userName} 在 ${activeRankingSubmission.problemTitle} 的提交记录` : '提交记录'}
      size="xl"
    >
      {activeRankingSubmission && displayedStage && displayedGroup && <TrainingSubmissionPanel
        key={`${submissionScopeKey}:${activeRankingSubmission.userId}:${activeRankingSubmission.problemId}`}
        sessionId={sessionId}
        stageId={displayedStage.id}
        groupId={displayedGroup.id}
        problems={displayedStage.Assignments.filter(item => item.active && item.groupId === displayedGroup.id).map(item => ({
          id: item.sessionProblemId, orderIndex: item.orderIndex, alias: item.alias, title: item.SessionProblem.titleSnapshot,
        }))}
        initialProblemId={activeRankingSubmission.problemId}
        initialUserId={activeRankingSubmission.userId}
        initialHistoryScope="through-stage"
        lockContext
        onOpen={id => {
          setRankingSubmissionContext(null)
          setSubmissionDetailId(id)
        }}
      />}
    </DetailDialog>

    <SubmissionDetailModal
      isOpen={submissionDetailId != null}
      onClose={() => setSubmissionDetailId(null)}
      submissionId={submissionDetailId}
      activity={{ kind: 'training', id: sessionId }}
      onSubmissionUpdated={() => void refresh(true)}
    />
  </PageFrame>
}
