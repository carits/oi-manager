'use client'

import type { TrainingCoachDashboard, TrainingWorkspace } from '@oi-manager/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Clock3, Edit3, Focus, Layers3, Pause, Play, Plus, RefreshCw, Square, Users } from 'lucide-react'
import { UserAvatar } from '@/components/user/UserAvatar'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { FormDialog, ConfirmDialog } from '@/components/ui/Dialogs'
import { StatusBadge } from '@/components/ui/Badge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { ProblemReferenceLink } from '@/features/problem-selection'
import { resourceHref } from '@/features/workspace/model/workspaceRouting'
import { SubmissionCodeEditor, SubmissionIoFields, type SubmissionIoValue } from '@/features/submission'
import {
  createTrainingStage,
  deleteTrainingStage,
  executeTrainingFocusCommand,
  executeTrainingStageCommand,
  getTrainingCoachDashboard,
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
} from '../model/trainingSetupState'
import { TrainingStageEditor, type TrainingStageTeam } from './TrainingStageEditor'
import styles from './TrainingEngine.module.css'

type Dashboard = TrainingCoachDashboard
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
  const toast = useToast()
  const [data, setData] = useState<TrainingWorkspace>()
  const [dashboard, setDashboard] = useState<Dashboard>()
  const [ranking, setRanking] = useState<Ranking>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('')
  const [viewStageId, setViewStageId] = useState('')
  const [viewGroupId, setViewGroupId] = useState('')
  const viewStageIdRef = useRef('')
  const viewGroupIdRef = useRef('')
  const [rankingError, setRankingError] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [code, setCode] = useState('')
  const [language, setLanguage] = useState('cpp17')
  const [draftRevision, setDraftRevision] = useState<number>()
  const draftIdentityRef = useRef('')
  const draftDirtyRef = useRef(false)
  const [io, setIo] = useState<SubmissionIoValue>({ inputFilename: null, outputFilename: null })
  const [stageOpen, setStageOpen] = useState(false)
  const [editingStageId, setEditingStageId] = useState('')
  const [activeStageStructureLocked, setActiveStageStructureLocked] = useState(false)
  const [stageName, setStageName] = useState('')
  const [durationMinutes, setDurationMinutes] = useState(60)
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
  const stageRequestKey = useRef(crypto.randomUUID())
  const stageLoadVersion = useRef(0)
  const [deleteStageId, setDeleteStageId] = useState('')
  const [endStageId, setEndStageId] = useState('')
  const [advanceStageId, setAdvanceStageId] = useState('')
  const [extendStageId, setExtendStageId] = useState('')
  const [extendMinutes, setExtendMinutes] = useState(10)
  const [focusOpen, setFocusOpen] = useState(false)
  const [focusProblemId, setFocusProblemId] = useState('')
  const [recentSubmission, setRecentSubmission] = useState<{ id: number; sessionProblemId: string }>()

  const stageValidationResult = useMemo(() => getTrainingGroupValidation(groups, blockedByGroup), [blockedByGroup, groups])
  const stageValidation = stageValidationResult.message
  const stageDirty = Boolean(stageOpen && (
    trainingStageDraftFingerprint(stageName, durationMinutes, groups) !== stageBaseline
    || Object.values(blockedByGroup).some(Boolean)
  ))

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setLoadError('')
    try {
      const workspace = await getTrainingWorkspace(sessionId)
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
      setSelectedId(current => viewedProblems.some(problem => problem.id === current)
        ? current
        : nextViewStageId === workspace.session.currentRoundId && workspace.participant?.currentSessionProblemId
          ? workspace.participant.currentSessionProblemId
          : viewedProblems[0]?.id || '')
      const coach = await Promise.allSettled([
        workspace.manager ? getTrainingCoachDashboard(sessionId) : Promise.resolve(undefined),
      ])
      if (coach[0].status === 'fulfilled' && coach[0].value) setDashboard(coach[0].value)
      else setDashboard(undefined)
    } catch (error) {
      setLoadError(publicErrorMessage(error, '训练加载失败'))
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [sessionId])

  useEffect(() => { void refresh() }, [refresh])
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

  useEffect(() => {
    setRanking(undefined)
    setRankingError('')
    if (!data || !displayedStage || !displayedGroup) return
    let active = true
    void getTrainingPeerProgress(sessionId, displayedStage.id, displayedGroup.id).then(result => {
      if (!active) return
      setRanking(result)
    }).catch(error => {
      if (!active) return
      setRanking(undefined)
      setRankingError(publicErrorMessage(error, `${displayedGroup.name}进度暂不可用`))
    })
    return () => { active = false }
  }, [data, displayedGroup, displayedStage, sessionId])

  useEffect(() => {
    const identity = !data?.manager && selectedProblemId ? `${sessionId}:${selectedProblemId}` : ''
    draftIdentityRef.current = identity
    draftDirtyRef.current = false
    setCode('')
    setLanguage('cpp17')
    setDraftRevision(undefined)
    setIo({ inputFilename: null, outputFilename: null })
    if (!identity) return
    let active = true
    void getTrainingDraft(sessionId, selectedProblemId).then(draft => {
      if (!active || draftIdentityRef.current !== identity) return
      setDraftRevision(draft?.revision)
      if (draftDirtyRef.current) return
      setCode(draft?.code || '')
      setLanguage(draft?.language || 'cpp17')
      setIo({ inputFilename: draft?.inputFilename || null, outputFilename: draft?.outputFilename || null })
    }).catch(error => {
      if (active && draftIdentityRef.current === identity) toast.error(publicErrorMessage(error, '代码草稿加载失败'))
    })
    return () => { active = false }
  }, [data?.manager, selectedProblemId, sessionId, toast])

  const changeCode = (value: string) => {
    draftDirtyRef.current = true
    setCode(value)
  }
  const changeLanguage = (value: string) => {
    draftDirtyRef.current = true
    setLanguage(value)
  }
  const changeIo = (value: SubmissionIoValue) => {
    draftDirtyRef.current = true
    setIo(value)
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
      const managedTeams = teamResult.status === 'fulfilled' ? teamResult.value : []
      const visibleTeams = data.session.organizationId ? managedTeams : managedTeams.filter(team => team.id === data.session.teamId)
      setEditingStageId(stage?.id || '')
      setActiveStageStructureLocked(Boolean(stage && stage.lifecycle !== 'PENDING'))
      setStageReadOnly(stage?.lifecycle === 'ENDED')
      setStageName(nextStageName)
      setDurationMinutes(nextDuration)
      setGroups(resolvedGroups)
      setCatalog(nextCatalog)
      setStageTeams(visibleTeams)
      setBlockedByGroup({})
      setStageAttempted(false)
      setStageNotice(!stage && source ? `已沿用“${source.name}”的设置，可直接调整。` : '')
      setStageBaseline(trainingStageDraftFingerprint(nextStageName, nextDuration, resolvedGroups))
      setStageBaseRevision(editorBaseRevision)
      setStagePersistedMemberIds(stage ? memberUserIds : [])
      stageRequestKey.current = crypto.randomUUID()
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
    const error = metadataError || stageValidation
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
      stage: buildTrainingStagePayload(stageName, durationMinutes, groups, catalog),
      startImmediately: editingStageId ? false : startImmediately,
      idempotencyKey: stageRequestKey.current,
    }
    const ok = await run('stage-save', () => editingStageId
      ? updateTrainingStage(sessionId, editingStageId, body)
      : createTrainingStage(sessionId, body), editingStageId ? '阶段设置已保存' : startImmediately ? '新阶段已保存并开始' : '新阶段已保存')
    if (ok) {
      setStageBaseline(trainingStageDraftFingerprint(stageName, durationMinutes, groups))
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
    await run('draft', async () => {
      const saved = await saveTrainingDraft(sessionId, selected.id, {
        code, language, inputFilename: io.inputFilename, outputFilename: io.outputFilename,
        expectedRevision: draftRevision, editorFocused: true,
      })
      if (!saved.ok) throw saved.error
      setDraftRevision(saved.data.revision)
      draftDirtyRef.current = false
      return saved
    }, '草稿已保存')
  }

  const submit = async () => {
    if (!selected || !canSubmit || busy === 'submit') return
    setBusy('submit')
    try {
      const response = await submitTrainingSolution(sessionId, {
        sessionProblemId: selected.id, code, language, inputFilename: io.inputFilename, outputFilename: io.outputFilename,
      })
      if (!response.ok) throw response.error
      setRecentSubmission({ id: response.data.id, sessionProblemId: selected.id })
      toast.success('提交已进入评测队列')
      await refresh(true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '提交失败'))
    } finally {
      setBusy('')
    }
  }

  if (loading) return <PageFrame><Section><p className={styles.muted}>正在加载训练…</p></Section></PageFrame>
  if (loadError || !data) return <PageFrame><Section><div className={styles.errorPanel}><p>{loadError || '训练不存在'}</p><Button icon={<RefreshCw size={16} />} onClick={() => void refresh()}>重试</Button></div></Section></PageFrame>

  const submissionHref = (submissionId: number) => resourceHref('submission', data.session.organizationId
    ? { workspace: 'organization', organizationId: data.session.organizationId, accountRole: 'user' }
    : { workspace: 'personal', accountRole: 'user' }, submissionId)
  const focusProblems = currentStage?.Assignments.filter(item => item.active).map(item => item.SessionProblem).filter((problem, index, items) => items.findIndex(item => item.id === problem.id) === index) || []
  const hasStartedStage = data.session.Rounds.some(stage => stage.lifecycle !== 'PENDING')
  const idleStateLabel = hasStartedStage ? '当前无运行阶段' : '第 1 阶段待开始'
  const persistedRecentSubmission = data.recentSubmissions.find(item => item.sessionProblemId === selected?.id)
  const localRecentSubmission = recentSubmission && selected?.id === recentSubmission.sessionProblemId
    ? { ...recentSubmission, status: 'QUEUED', result: null }
    : undefined
  const visibleRecentSubmission = persistedRecentSubmission && (!localRecentSubmission || persistedRecentSubmission.id === localRecentSubmission.id)
    ? persistedRecentSubmission
    : localRecentSubmission || persistedRecentSubmission
  const recentSubmissionHref = visibleRecentSubmission ? submissionHref(visibleRecentSubmission.id) : null

  return <PageFrame>
    <PageHeader
      title={data.session.title}
      description={[currentStage?.name, currentStage ? stageStatusText[currentStage.lifecycle] : '当前没有运行中的阶段'].filter(Boolean).join(' · ')}
      actions={<><StatusBadge variant={data.session.state === 'RUNNING' ? 'success' : data.session.state === 'PAUSED' ? 'warning' : 'neutral'}>{data.session.state === 'IDLE' ? idleStateLabel : data.session.state === 'RUNNING' ? '进行中' : '已暂停'}</StatusBadge><Button variant="outline" icon={<RefreshCw size={16} />} onClick={() => void refresh()}>刷新</Button></>}
    />

    {data.session.description && <details className={styles.trainingDescription}><summary>训练说明</summary><p>{data.session.description}</p></details>}

    {currentStage && <Section className={styles.runtimeStrip}>
      <div><Clock3 size={18} /><span>正在运行</span><strong>{currentStage.name}</strong><RuntimeClock elapsed={currentStage.activeElapsedSeconds} runningSince={currentStage.runningSince} limit={currentStage.timeLimitSeconds} /></div>
      <div><Layers3 size={18} /><span>{currentStage.Groups.map(group => group.name + ' · ' + group.format).join(' / ')}</span></div>
    </Section>}

    {data.manager && <Section title="阶段控制" description="这里控制当前运行状态；下方标签只用于查看某个阶段的题目和进度。" actions={<div className={styles.actions}>{currentStage && focusProblems.length > 0 && <Button variant="outline" icon={<Focus size={16} />} onClick={() => { setFocusProblemId(focusProblems[0]?.id || ''); setFocusOpen(true) }}>聚焦题目（全体）</Button>}<Button icon={<Plus size={16} />} loading={busy === 'stage-load'} onClick={() => void openStageEditor()}>添加阶段</Button></div>}>
      <div className={styles.stageTimeline}>
        {data.session.Rounds.map(stage => <article className={styles.stageTimelineItem} key={stage.id}>
          <div><strong>{stage.name}</strong><span>{stageStatusText[stage.lifecycle]} · {Math.round(Number(stage.timeLimitSeconds || 0) / 60)} 分钟 · {stage.Groups.length} 组</span></div>
          <div className={styles.stageActions}>
            <Button size="sm" variant="outline" icon={<Edit3 size={15} />} onClick={() => void openStageEditor(stage)}>{stage.lifecycle === 'ENDED' ? '查看' : '设置'}</Button>
            {stage.lifecycle === 'PENDING' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(data.session.currentRoundId)} onClick={() => void stageCommand(stage.id, 'START')}>开始</Button>}
            {stage.lifecycle === 'RUNNING' && <Button size="sm" variant="outline" icon={<Pause size={15} />} onClick={() => void stageCommand(stage.id, 'PAUSE')}>暂停</Button>}
            {stage.lifecycle === 'PAUSED' && <Button size="sm" icon={<Play size={15} />} onClick={() => void stageCommand(stage.id, 'RESUME')}>继续</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <Button size="sm" variant="outline" icon={<Clock3 size={15} />} onClick={() => setExtendStageId(stage.id)}>延时</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && stage.id === currentStage?.id && nextStage && <Button size="sm" icon={<Play size={15} />} onClick={() => setAdvanceStageId(stage.id)}>切换到下一阶段</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <Button size="sm" variant="danger" icon={<Square size={15} />} onClick={() => setEndStageId(stage.id)}>结束阶段</Button>}
            {stage.lifecycle === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => setDeleteStageId(stage.id)}>删除</Button>}
          </div>
        </article>)}
      </div>
    </Section>}

    {data.manager && dashboard && currentStage && <Section title="当前运行阶段课堂概览" description={`${currentStage.name} · 当前阶段已确认成员`}>
      <div className={styles.dashboardSummary}><div><Users size={18} /><strong>{dashboard.summary.total}</strong><span>学生</span></div><div><strong>{dashboard.summary.working}</strong><span>进行中</span></div><div><strong>{dashboard.summary.completed}</strong><span>已完成</span></div></div>
      <div className={styles.stageCandidateList}>{dashboard.participants.slice(0, 100).map(participant => <div className={styles.stageCandidateRow} key={participant.id}>
        <UserAvatar avatar={participant.user.avatar} username={participant.user.username} name={participant.user.displayName} size="sm" decorative />
        <span className={styles.stagePersonText}><strong>{participant.user.displayName}</strong><small>@{participant.user.username} · {participant.online ? '在线' : '离线'}</small></span>
        <span className={styles.dashboardParticipantResult}><span>{participant.completed} / {participant.total} 题</span>{participant.latestSubmission && <Link href={submissionHref(participant.latestSubmission.id)!}>查看提交 #{participant.latestSubmission.id}</Link>}</span>
      </div>)}</div>
      {dashboard.participants.length > 100 && <p className={styles.muted}>当前仅展示前 100 名学生，请按分组查看更具体的进度。</p>}
    </Section>}

    <div className={styles.workspaceGrid}>
      <Section title={displayedStage ? `${displayedStage.name}题目` : '题目'} description={displayedProblems.length ? `${displayedGroup?.name || '当前分组'} · ${stageStatusText[displayedStage?.lifecycle || 'PENDING']}${historicalReadOnly ? ' · 历史内容只读' : ''}` : '当前查看范围没有可见题目'}>
        {visibleStages.length > 1 && <div className={styles.stageViewTabs} role="tablist" aria-label="训练阶段">
          {visibleStages.map(stage => <Button
            key={stage.id}
            type="button"
            variant="text"
            size="sm"
            role="tab"
            aria-selected={stage.id === displayedStage?.id}
            className={stage.id === displayedStage?.id ? styles.stageViewTabActive : undefined}
            onClick={() => {
              const nextGroupId = stage.Groups[0]?.id || ''
              viewStageIdRef.current = stage.id
              viewGroupIdRef.current = nextGroupId
              setViewStageId(stage.id)
              setViewGroupId(nextGroupId)
              setSelectedId(stageProblems(stage, nextGroupId)[0]?.id || '')
            }}
          >{stage.name}<span>{stageStatusText[stage.lifecycle]}</span></Button>)}
        </div>}
        {displayedStage && displayedStage.Groups.length > 1 && <div className={styles.stageViewTabs} role="tablist" aria-label="阶段分组">
          {displayedStage.Groups.map(group => <Button key={group.id} type="button" variant="text" size="sm" role="tab" aria-selected={group.id === displayedGroup?.id} className={group.id === displayedGroup?.id ? styles.stageViewTabActive : undefined} onClick={() => {
            viewGroupIdRef.current = group.id
            setViewGroupId(group.id)
            setSelectedId(stageProblems(displayedStage, group.id)[0]?.id || '')
          }}>{group.name}<span>{group.format}</span></Button>)}
        </div>}
        <div className={styles.problemTabs}>
          {displayedProblems.map(problem => <Button key={problem.id} size="sm" variant={selectedId === problem.id ? 'primary' : 'secondary'} onClick={() => setSelectedId(problem.id)}>{problem.alias || problem.Problem.title}</Button>)}
        </div>
        {selected ? <div className={styles.problemWorkspace}>
          <div className={styles.problemWorkspaceHeader}>{selected.alias ? <><strong>{selected.alias}</strong><ProblemReferenceLink problem={selected.Problem} showIdentity={false} /></> : <ProblemReferenceLink problem={selected.Problem} showIdentity={false} />}{selectedReadOnly && <StatusBadge variant="neutral">{selectedReadOnlyLabel}</StatusBadge>}</div>
          {data.manager ? <p className={styles.muted}>教师可通过题目名称查看题面，并从课堂概览的学生行进入最近提交详情。</p> : <><label className={styles.field}>语言<Select disabled={!canEditDraft} value={language} onChange={event => changeLanguage(event.target.value)}><option value="cpp17">C++ 17</option><option value="python3">Python 3</option></Select></label>
          <SubmissionCodeEditor value={code} language={language} draftKey={'training:' + sessionId + ':' + selected.id} onChange={changeCode} readOnly={!canEditDraft} />
          <SubmissionIoFields value={io} onChange={changeIo} disabled={!canEditDraft} />
          {canEditDraft && <div className={styles.workspaceActions}><Button variant="outline" onClick={() => void saveDraft()} loading={busy === 'draft'}>保存草稿</Button><Button onClick={() => void submit()} disabled={!canSubmit} loading={busy === 'submit'}>提交评测</Button></div>}{recentSubmissionHref && visibleRecentSubmission && <p className={styles.stageEditorNotice}>最近提交：{trainingSubmissionStatus(visibleRecentSubmission.status, visibleRecentSubmission.result)} · <Link href={recentSubmissionHref}>查看提交 #{visibleRecentSubmission.id}</Link></p>}</>}
        </div> : <p className={styles.muted}>{displayedStage ? '当前分组没有题目。' : data.manager ? '当前没有可查看的阶段。' : '等待教师开始包含你的阶段。'}</p>}
      </Section>

      <Section title={`${displayedGroup?.name || '组内'}进度`} description={ranking ? `${displayedStage?.name || '当前阶段'} · ${ranking.format} 赛制` : rankingError || '当前查看范围暂无可见进度'}>
        {ranking ? <ol className={styles.rankingList}>{ranking.entries.map(entry => <li key={entry.user.id}><span>{entry.rank}</span><strong>{entry.user.displayName}</strong><span>{ranking.format === 'ACM' ? entry.completed + ' 题 · ' + (entry.penaltyMinutes || 0) + ' 分钟' : (entry.score || 0) + ' 分'}</span></li>)}</ol> : <p className={styles.muted}>{rankingError || '当前阶段没有组内排名。'}</p>}
      </Section>
    </div>

    <FormDialog
      isOpen={stageOpen}
      onClose={() => setStageOpen(false)}
      title={stageReadOnly ? '查看阶段' : editingStageId ? '设置阶段' : '添加阶段'}
      description={stageReadOnly ? '本阶段已结束，以下为保存的历史安排。' : editingStage?.lifecycle === 'PENDING' ? '保存后，本阶段仍保持未开始。' : editingStageId ? '保存后应用于本阶段。' : '保存只会建立阶段，不会结束或切换当前阶段。'}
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

    <FormDialog isOpen={focusOpen} onClose={() => setFocusOpen(false)} onSubmit={() => { if (!data || !focusProblemId) return; void run('focus', () => executeTrainingFocusCommand(sessionId, { type: 'FOCUS_PROBLEM', expectedRevision: data.session.statusRevision, targetType: 'ALL', targetId: null, payload: { sessionProblemId: focusProblemId } }), '已聚焦题目'); setFocusOpen(false) }} title="聚焦题目" description="本操作会影响当前阶段的全部学生。" submitText="开始聚焦">
      <label className={styles.field}>题目<Select value={focusProblemId} onChange={event => setFocusProblemId(event.target.value)}>{focusProblems.map(problem => <option key={problem.id} value={problem.id}>{problem.alias || problem.Problem.title}</option>)}</Select></label>
    </FormDialog>
  </PageFrame>
}
