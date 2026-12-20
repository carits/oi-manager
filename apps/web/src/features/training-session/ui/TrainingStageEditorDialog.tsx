'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import type { TrainingWorkspace } from '@oi-manager/contracts'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { toDateTimeLocalString } from '@/lib/durationClock'
import {
  createTrainingStage,
  updateTrainingStage,
  listAllManagedTrainingTeams,
  listTrainingParticipantCandidates,
} from '../api/trainingSessionApi'
import {
  buildTrainingStagePayload,
  defaultTrainingStageName,
  initialTrainingGroups,
  nextTrainingGroupKey,
  trainingStageDraftFingerprint,
  getTrainingGroupValidation,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
  type TrainingStageVisibility,
} from '../model/trainingSetupState'
import { TrainingStageEditor, type TrainingSessionDefaults, type TrainingStageTeam } from './TrainingStageEditor'

export type StageDialogMode = 'create' | 'edit' | 'view'

type TrainingStage = TrainingWorkspace['session']['Rounds'][number]
const conflictMessage = '训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。'

function problemCatalogFromWorkspace(workspace: TrainingWorkspace, snapshotStage?: TrainingStage): TrainingProblemCatalog {
  const catalog: TrainingProblemCatalog = Object.fromEntries(workspace.session.Problems.map(problem => [problem.Problem.id, {
    problem: {
      id: problem.Problem.id,
      platform: problem.Problem.platform,
      problemId: problem.Problem.problemId,
      title: problem.Problem.title,
      difficulty: problem.Problem.difficulty || undefined,
    },
  }]))
  if (snapshotStage) {
    for (const assignment of snapshotStage.Assignments) {
      if (!assignment.active) continue
      const sp = assignment.SessionProblem
      const snapshotTitle = sp.titleSnapshot?.trim() || sp.Problem.title
      catalog[sp.Problem.id] = {
        problem: {
          id: sp.Problem.id,
          platform: sp.Problem.platform,
          problemId: sp.Problem.problemId,
          title: snapshotTitle,
          difficulty: sp.Problem.difficulty || undefined,
        },
      }
    }
  }
  return catalog
}

function stageGroupsFromWorkspace(stage: TrainingStage, candidates: TrainingSetupParticipant[], inherited: boolean): CreateTrainingGroup[] {
  const candidateMap = new Map(candidates.map(candidate => [candidate.userId, candidate]))
  return stage.Groups
    .filter(group => group.status === 'active')
    .sort((left, right) => left.orderIndex - right.orderIndex)
    .map(group => ({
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

function mergeMemberNames(groups: CreateTrainingGroup[], candidates: TrainingSetupParticipant[]): CreateTrainingGroup[] {
  const candidateMap = new Map(candidates.map(candidate => [candidate.userId, candidate]))
  return groups.map(group => ({
    ...group,
    members: group.members.map(member => {
      const candidate = candidateMap.get(member.userId)
      if (!candidate) return member
      return {
        ...member,
        displayName: candidate.displayName || member.displayName,
        username: candidate.username || member.username,
        avatar: candidate.avatar ?? member.avatar,
        className: candidate.className ?? member.className,
        teamNames: candidate.teamNames.length ? candidate.teamNames : member.teamNames,
      }
    }),
  }))
}

type Props = {
  sessionId: string
  workspace: TrainingWorkspace
  stageId?: string
  saving: boolean
  run: (key: string, work: () => Promise<unknown>, success: string) => Promise<boolean>
  onClose: () => void
}

export function TrainingStageEditorDialog({ sessionId, workspace, stageId, saving, run, onClose }: Props) {
  const toast = useToast()
  // 只在打开时读取已发布配置。后续同步只检查版本，不覆盖正在编辑的草稿。
  const [data] = useState(workspace)
  const stage = data.session.Rounds.find(item => item.id === stageId)
  const mode: StageDialogMode = !stage ? 'create' : stage.lifecycle === 'ENDED' ? 'view' : 'edit'
  const editingStageId = stage?.id
  const stageReadOnly = mode === 'view'
  const activeStageStructureLocked = Boolean(stage && (stage.lifecycle === 'RUNNING' || stage.lifecycle === 'PAUSED'))
  const stageBaseRevision = data.session.statusRevision
  const revisionChanged = !stageReadOnly && workspace.session.statusRevision !== stageBaseRevision
  const sessionDefaults: TrainingSessionDefaults = useMemo(() => ({
    problemIdVisible: data.session.problemIdVisible !== false,
    solutionReleasePolicy: data.session.solutionReleasePolicy || 'ALWAYS',
    includeAdminInRanking: data.session.includeAdminInRanking === true,
  }), [data.session.includeAdminInRanking, data.session.problemIdVisible, data.session.solutionReleasePolicy])

  const initialViewSnapshot = useMemo(() => {
    if (mode !== 'view' || !stage) return null
    const resolvedGroups = stageGroupsFromWorkspace(stage, [], false)
    const nextGroups = resolvedGroups.length ? resolvedGroups : initialTrainingGroups()
    return {
      stageName: stage.name,
      durationMinutes: Math.max(1, Math.round(Number(stage.timeLimitSeconds || 3600) / 60)),
      visibility: {
        problemIdVisible: stage.problemIdVisible ?? null,
        solutionReleasePolicy: stage.solutionReleasePolicy ?? null,
        includeAdminInRanking: stage.includeAdminInRanking ?? null,
      } satisfies TrainingStageVisibility,
      groups: nextGroups,
      catalog: problemCatalogFromWorkspace(data, stage),
    }
  }, [data, mode, stage])

  const [stageRequestKey] = useState(createClientUUID)
  const [ready, setReady] = useState(() => mode === 'view')
  const [loadError, setLoadError] = useState('')
  const [stageName, setStageName] = useState(() => initialViewSnapshot?.stageName || '')
  const [durationMinutes, setDurationMinutes] = useState(() => initialViewSnapshot?.durationMinutes ?? 60)
  const [scheduledStartAt, setScheduledStartAt] = useState('')
  const [stageVisibility, setStageVisibility] = useState<TrainingStageVisibility>(() => initialViewSnapshot?.visibility || { problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
  const [groups, setGroups] = useState<CreateTrainingGroup[]>(() => initialViewSnapshot?.groups || [])
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>(() => initialViewSnapshot?.catalog || {})
  const [stageTeams, setStageTeams] = useState<TrainingStageTeam[]>([])
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [stageBaseline, setStageBaseline] = useState('')
  const [stagePersistedMemberIds, setStagePersistedMemberIds] = useState<string[]>([])
  const [stageNotice, setStageNotice] = useState('')
  const [stageAttempted, setStageAttempted] = useState(false)
  const readOnlyNamesLoadedRef = useRef(false)
  const [readOnlyNamesLoading, setReadOnlyNamesLoading] = useState(false)

  const stageValidationResult = useMemo(() => getTrainingGroupValidation(groups, blockedByGroup, activeStageStructureLocked ? 'start' : 'draft'), [activeStageStructureLocked, blockedByGroup, groups])
  const stageValidation = stageValidationResult.message
  const stageDirty = !stageReadOnly && Boolean(
    trainingStageDraftFingerprint(stageName, durationMinutes, groups, stageVisibility, scheduledStartAt) !== stageBaseline
    || Object.values(blockedByGroup).some(Boolean),
  )

  useEffect(() => {
    if (mode === 'view') return
    let active = true
    const load = async () => {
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
      if (!active) return
      const candidateResponse = candidateResult.status === 'fulfilled' ? candidateResult.value : null
      if (candidateResponse && !candidateResponse.ok) toast.error(candidateResponse.error.userMessage || '学生资料加载失败')
      if (teamResult.status === 'rejected') toast.error('团队筛选暂不可用，仍可搜索学生')
      const nextCandidates = candidateResponse?.ok ? candidateResponse.data.items as TrainingSetupParticipant[] : []
      const nextCatalog = problemCatalogFromWorkspace(data)
      const nextStageName = stage?.name || defaultTrainingStageName((orderedStages.at(-1)?.orderIndex ?? -1) + 2)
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
      const nextScheduledStart = stage?.scheduledStartAt ? toDateTimeLocalString(new Date(stage.scheduledStartAt)) : ''
      setStageName(nextStageName)
      setDurationMinutes(nextDuration)
      setScheduledStartAt(nextScheduledStart)
      setStageVisibility(nextVisibility)
      setGroups(resolvedGroups)
      setCatalog(nextCatalog)
      setStageTeams(visibleTeams)
      setStageNotice('')
      setStageBaseline(trainingStageDraftFingerprint(nextStageName, nextDuration, resolvedGroups, nextVisibility, nextScheduledStart))
      setStagePersistedMemberIds(stage ? memberUserIds : [])
      setReady(true)
    }
    void load().catch(error => {
      if (active) setLoadError(publicErrorMessage(error, '阶段设置加载失败'))
    })
    return () => { active = false }
  }, [data, mode, sessionId, stage, toast])

  // 查看历史阶段时仅在展开学生名单时按需补充学生姓名，避免打开弹窗时触发额外请求。
  const handleExpandReadOnlyRoster = useCallback(() => {
    if (!stageReadOnly || !stage || readOnlyNamesLoadedRef.current) return
    const memberUserIds = [...new Set(stage.Groups.flatMap(group => (group.Members || [])
      .filter(member => member.status === 'confirmed' || member.status === 'pending')
      .flatMap(member => member.Participant?.userId || member.invitedUserId ? [member.Participant?.userId || member.invitedUserId as string] : [])))]
    readOnlyNamesLoadedRef.current = true
    if (!memberUserIds.length) return
    setReadOnlyNamesLoading(true)
    void listTrainingParticipantCandidates({
      sessionId,
      organizationId: data.session.organizationId || undefined,
      teamId: data.session.organizationId ? undefined : data.session.teamId || undefined,
      selectedUserIds: memberUserIds,
    }).then(response => {
      if (response.ok) {
        setGroups(current => mergeMemberNames(current, response.data.items as TrainingSetupParticipant[]))
      }
    }).catch(() => {
      // 姓名补充失败时保留已记录的用户名，不阻断查看
    }).finally(() => {
      setReadOnlyNamesLoading(false)
    })
  }, [data.session.organizationId, data.session.teamId, sessionId, stage, stageReadOnly])

  const saveStage = async (startImmediately = false) => {
    if (saving || stageReadOnly || !ready) return
    setStageAttempted(true)
    const metadataError = !stageName.trim() ? '请填写阶段名称' : !Number.isInteger(durationMinutes) || durationMinutes < 1 ? '请填写有效的训练时长（如 2:00）' : durationMinutes > 525600 ? '阶段时长不能超过 365 天' : ''
    const error = metadataError || getTrainingGroupValidation(groups, blockedByGroup, startImmediately || activeStageStructureLocked ? 'start' : 'draft').message
    if (error) {
      toast.error(error)
      return
    }
    if (startImmediately && !groups.some(group => group.members.some(member => member.action !== 'INVITE'))) {
      toast.error('至少需要一名已确认学生才能开始阶段')
      return
    }
    if (revisionChanged) {
      toast.error(conflictMessage)
      return
    }
    const body = {
      expectedRevision: stageBaseRevision,
      stage: buildTrainingStagePayload(stageName, durationMinutes, groups, catalog, stageVisibility, scheduledStartAt),
      startImmediately: editingStageId ? false : startImmediately,
      idempotencyKey: stageRequestKey,
    }
    const ok = await run('stage-save', () => editingStageId
      ? updateTrainingStage(sessionId, editingStageId, body)
      : createTrainingStage(sessionId, body), editingStageId ? '阶段设置已保存' : startImmediately ? '新阶段已保存并开始' : '新阶段已保存')
    if (ok) {
      onClose()
    } else {
      setStageNotice('')
    }
  }

  const dialogTitle = mode === 'view' ? '查看阶段' : mode === 'edit' ? '设置阶段' : '添加阶段'

  if (!ready) return <FormDialog isOpen onClose={onClose} title={dialogTitle} size="sm">
    {loadError ? <p role="alert">{loadError}</p> : <p role="status">正在读取阶段设置…</p>}
  </FormDialog>
  return <FormDialog
    isOpen
    onClose={onClose}
    title={dialogTitle}
    size="wide"
    dirty={stageDirty}
    loading={saving}
    footer={requestClose => mode === 'view'
      ? <Button variant="secondary" onClick={requestClose}>关闭</Button>
      : <>
        <Button variant="secondary" onClick={requestClose} disabled={saving}>取消</Button>
        <Button variant={mode === 'create' && !data.session.currentRoundId ? 'outline' : 'primary'} onClick={() => void saveStage(false)} disabled={revisionChanged} loading={saving}>保存</Button>
        {mode === 'create' && !data.session.currentRoundId && <Button icon={<Play size={16} />} onClick={() => void saveStage(true)} disabled={revisionChanged} loading={saving}>保存并开始</Button>}
      </>}
  >
    <TrainingStageEditor
      mode={mode}
      stageName={stageName}
      durationMinutes={durationMinutes}
      scheduledStartAt={scheduledStartAt}
      visibility={stageVisibility}
      sessionDefaults={sessionDefaults}
      groups={groups}
      catalog={catalog}
      blockedByGroup={blockedByGroup}
      candidateScope={{ sessionId, organizationId: data.session.organizationId || undefined, fixedTeamId: data.session.teamId || undefined }}
      teams={stageTeams}
      activeStructureLocked={activeStageStructureLocked}
      stageTiming={stage ? {
        lifecycle: stage.lifecycle,
        startedAt: stage.startedAt,
        runningSince: stage.runningSince,
        activeElapsedSeconds: stage.activeElapsedSeconds,
        endedAt: stage.endedAt,
      } : undefined}
      readOnly={stageReadOnly}
      persisted={Boolean(editingStageId)}
      persistedMemberIds={stagePersistedMemberIds}
      notice={revisionChanged ? conflictMessage : stageNotice}
      validationMessage={stageAttempted ? stageValidation : undefined}
      validationGroupKey={stageAttempted ? stageValidationResult.groupKey : undefined}
      readOnlyRosterLoading={readOnlyNamesLoading}
      onExpandReadOnlyRoster={handleExpandReadOnlyRoster}
      onStageNameChange={setStageName}
      onDurationChange={setDurationMinutes}
      onScheduledStartAtChange={setScheduledStartAt}
      onVisibilityChange={setStageVisibility}
      onGroupsChange={setGroups}
      onCatalogChange={setCatalog}
      onBlockedChange={(key, blocked) => setBlockedByGroup(current => current[key] === blocked ? current : { ...current, [key]: blocked })}
    />
  </FormDialog>
}
