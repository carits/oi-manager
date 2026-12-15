'use client'

import { useEffect, useMemo, useState } from 'react'
import { Play } from 'lucide-react'
import type { TrainingWorkspace } from '@oi-manager/contracts'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import {
  createTrainingStage,
  updateTrainingStage,
  listAllManagedTrainingTeams,
  listTrainingParticipantCandidates,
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
import { TrainingStageEditor, type TrainingStageTeam } from './TrainingStageEditor'

type TrainingStage = TrainingWorkspace['session']['Rounds'][number]
const conflictMessage = '训练设置已在其他页面更新。当前输入已保留，请重新打开阶段后核对。'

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
  const editingStageId = stage?.id
  const stageReadOnly = stage?.lifecycle === 'ENDED'
  const activeStageStructureLocked = Boolean(stage && stage.lifecycle !== 'PENDING')
  const stageBaseRevision = data.session.statusRevision
  const revisionChanged = !stageReadOnly && workspace.session.statusRevision !== stageBaseRevision
  const [stageRequestKey] = useState(createClientUUID)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [stageName, setStageName] = useState('')
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [stageVisibility, setStageVisibility] = useState<TrainingStageVisibility>({ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
  const [groups, setGroups] = useState<CreateTrainingGroup[]>([])
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>({})
  const [stageTeams, setStageTeams] = useState<TrainingStageTeam[]>([])
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [stageBaseline, setStageBaseline] = useState('')
  const [stagePersistedMemberIds, setStagePersistedMemberIds] = useState<string[]>([])
  const [stageNotice, setStageNotice] = useState('')
  const [stageAttempted, setStageAttempted] = useState(false)

  const stageValidationResult = useMemo(() => getTrainingGroupValidation(groups, blockedByGroup, activeStageStructureLocked ? 'start' : 'draft'), [activeStageStructureLocked, blockedByGroup, groups])
  const stageValidation = stageValidationResult.message
  const stageDirty = Boolean(
    trainingStageDraftFingerprint(stageName, durationMinutes, groups, stageVisibility) !== stageBaseline
    || Object.values(blockedByGroup).some(Boolean)
  )

  useEffect(() => {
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
      setStageName(nextStageName)
      setDurationMinutes(nextDuration)
      setStageVisibility(nextVisibility)
      setGroups(resolvedGroups)
      setCatalog(nextCatalog)
      setStageTeams(visibleTeams)
      setStageNotice(!stage && source ? `已沿用“${source.name}”的设置，可直接调整。` : '')
      setStageBaseline(trainingStageDraftFingerprint(nextStageName, nextDuration, resolvedGroups, nextVisibility))
      setStagePersistedMemberIds(stage ? memberUserIds : [])
      setReady(true)
    }
    void load().catch(error => {
      if (active) setLoadError(publicErrorMessage(error, '阶段设置加载失败'))
    })
    return () => { active = false }
  }, [data, sessionId, stage, toast])

  const saveStage = async (startImmediately = false) => {
    if (saving || stageReadOnly || !ready) return
    setStageAttempted(true)
    const metadataError = !stageName.trim() ? '请填写阶段名称' : !Number.isInteger(durationMinutes) || durationMinutes < 1 ? '阶段时长请填写正整数（分钟）' : durationMinutes > 10080 ? '阶段时长不能超过 7 天' : ''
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
      stage: buildTrainingStagePayload(stageName, durationMinutes, groups, catalog, stageVisibility),
      startImmediately: editingStageId ? false : startImmediately,
      idempotencyKey: stageRequestKey,
    }
    const ok = await run('stage-save', () => editingStageId
      ? updateTrainingStage(sessionId, editingStageId, body)
      : createTrainingStage(sessionId, body), editingStageId ? '阶段设置已保存' : startImmediately ? '新阶段已保存并开始' : '新阶段已保存')
    if (ok) {
      onClose()
    } else {
      setStageNotice('阶段设置未保存，当前输入仍保留在此页面，请核对提示后重试。')
    }
  }

  if (!ready) return <FormDialog isOpen onClose={onClose} title={stageReadOnly ? '查看阶段' : stageId ? '设置阶段' : '添加阶段'} size="sm">
    {loadError ? <p role="alert">{loadError}</p> : <p role="status">正在读取阶段设置…</p>}
  </FormDialog>
  return <FormDialog
    isOpen
    onClose={onClose}
    title={stageReadOnly ? '查看阶段' : editingStageId ? '设置阶段' : '添加阶段'}
    description={stageReadOnly ? '本阶段已结束，以下为保存的历史安排。' : stage?.lifecycle === 'PENDING' ? '可先保存不完整安排，补齐学生和题目后才能开始。' : editingStageId ? undefined : data.session.currentRoundId ? '保存不会影响当前进行中的阶段。' : undefined}
    size="wide"
    dirty={!stageReadOnly && stageDirty}
    loading={saving}
    footer={requestClose => stageReadOnly
      ? <Button variant="secondary" onClick={requestClose}>关闭</Button>
      : <>
        <Button variant="secondary" onClick={requestClose} disabled={saving}>取消</Button>
        <Button variant="outline" onClick={() => void saveStage(false)} disabled={revisionChanged} loading={saving}>保存</Button>
        {!editingStageId && !data.session.currentRoundId && <Button icon={<Play size={16} />} onClick={() => void saveStage(true)} disabled={revisionChanged} loading={saving}>保存并开始</Button>}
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
      notice={revisionChanged ? conflictMessage : stageNotice}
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
}
