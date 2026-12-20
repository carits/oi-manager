'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { UserAvatar } from '@/components/user/UserAvatar'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { useToast } from '@/components/ui/Toast'
import { createClientUUID } from '@/lib/uuid'
import { createTrainingSession, listTrainingParticipantCandidates } from '../api/trainingSessionApi'
import {
  buildTrainingStagePayload,
  defaultTrainingStageName,
  initialTrainingGroups,
  reconcileTrainingGroupParticipants,
  summarizeTrainingStage,
  trainingStageDraftFingerprint,
  getTrainingGroupValidation,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingStageVisibility,
} from '../model/trainingSetupState'
import { TrainingStageEditor, type TrainingStageTeam } from './TrainingStageEditor'
import styles from './TrainingEngine.module.css'

type SubmitAction = 'save' | 'start'
export type TrainingSetupTeam = TrainingStageTeam

type Props = {
  isOpen: boolean
  organizationId?: string
  fixedTeamId?: string
  teams: TrainingSetupTeam[]
  fromOverview?: boolean
  onClose: () => void
  onPublished: () => void | Promise<void>
}

function createInitialGroups() {
  return initialTrainingGroups()
}

export function TrainingSetupDialog({ isOpen, organizationId, fixedTeamId, teams, fromOverview, onClose, onPublished }: Props) {
  const router = useRouter()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [scopeTeamId, setScopeTeamId] = useState(fixedTeamId || '')
  const [loadingScopeTeamId, setLoadingScopeTeamId] = useState('')
  const [pendingScopeTeam, setPendingScopeTeam] = useState<TrainingSetupTeam>()
  const [description, setDescription] = useState('')
  const [stageName, setStageName] = useState(() => defaultTrainingStageName(1))
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [scheduledStartAt, setScheduledStartAt] = useState('')
  const [problemIdVisible, setProblemIdVisible] = useState(true)
  const [solutionReleasePolicy, setSolutionReleasePolicy] = useState<'NEVER' | 'AFTER_STAGE' | 'ALWAYS'>('ALWAYS')
  const [includeAdminInRanking, setIncludeAdminInRanking] = useState(false)
  const [stageVisibility, setStageVisibility] = useState<TrainingStageVisibility>({ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
  const [groups, setGroups] = useState<CreateTrainingGroup[]>(createInitialGroups)
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>({})
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [submitting, setSubmitting] = useState<SubmitAction>()
  const [attempted, setAttempted] = useState(false)
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const baselineRef = useRef(trainingStageDraftFingerprint(defaultTrainingStageName(1), 60, groups))
  const idempotencyKeyRef = useRef(createClientUUID())
  const scopeRequestVersionRef = useRef(0)
  const fixedTeamLoadedRef = useRef('')
  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen

  const groupValidation = useMemo(() => getTrainingGroupValidation(groups, blockedByGroup, 'draft'), [blockedByGroup, groups])
  const groupError = groupValidation.message
  const stagePayload = useMemo(() => buildTrainingStagePayload(stageName, durationMinutes, groups, catalog, stageVisibility, scheduledStartAt), [catalog, durationMinutes, groups, scheduledStartAt, stageName, stageVisibility])
  const summary = useMemo(() => summarizeTrainingStage(groups), [groups])
  const currentFingerprint = trainingStageDraftFingerprint(stageName, durationMinutes, groups, stageVisibility, scheduledStartAt)
  const dirty = Boolean(title || description || scopeTeamId !== (fixedTeamId || '') || currentFingerprint !== baselineRef.current || Object.values(blockedByGroup).some(Boolean))

  useEffect(() => {
    if (!isOpen || !fixedTeamId || fixedTeamLoadedRef.current === fixedTeamId) return
    fixedTeamLoadedRef.current = fixedTeamId
    const version = ++scopeRequestVersionRef.current
    setLoadingScopeTeamId(fixedTeamId)
    void listTrainingParticipantCandidates({ teamId: fixedTeamId }).then(response => {
      if (!isOpenRef.current || scopeRequestVersionRef.current !== version) return
      setLoadingScopeTeamId('')
      if (!response.ok) {
        fixedTeamLoadedRef.current = ''
        toast.error(response.error.userMessage || '无法读取团队成员')
        return
      }
      const nextGroups = initialTrainingGroups(response.data.items)
      groupsRef.current = nextGroups
      setGroups(nextGroups)
      baselineRef.current = trainingStageDraftFingerprint(stageName, durationMinutes, nextGroups, stageVisibility)
    })
  }, [durationMinutes, fixedTeamId, isOpen, stageName, stageVisibility, toast])

  const reset = () => {
    const nextGroups = createInitialGroups()
    scopeRequestVersionRef.current++
    fixedTeamLoadedRef.current = ''
    setTitle('')
    setScopeTeamId(fixedTeamId || '')
    setLoadingScopeTeamId('')
    setPendingScopeTeam(undefined)
    setDescription('')
    setStageName(defaultTrainingStageName(1))
    setDurationMinutes(60)
    setScheduledStartAt('')
    setProblemIdVisible(true)
    setSolutionReleasePolicy('ALWAYS')
    setIncludeAdminInRanking(false)
    setStageVisibility({ problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
    groupsRef.current = nextGroups
    setGroups(nextGroups)
    setCatalog({})
    setBlockedByGroup({})
    setSubmitting(undefined)
    setAttempted(false)
    baselineRef.current = trainingStageDraftFingerprint(defaultTrainingStageName(1), 60, nextGroups, { problemIdVisible: null, solutionReleasePolicy: null, includeAdminInRanking: null })
    idempotencyKeyRef.current = createClientUUID()
  }

  const close = () => {
    if (submitting) return
    reset()
    onClose()
  }

  const selectScopeTeam = async (team: TrainingSetupTeam, resetGroups = false) => {
    if (loadingScopeTeamId || team.id === scopeTeamId) return
    const version = ++scopeRequestVersionRef.current
    setLoadingScopeTeamId(team.id)
    const response = await listTrainingParticipantCandidates({ teamId: team.id })
    if (!isOpenRef.current || scopeRequestVersionRef.current !== version) return
    setLoadingScopeTeamId('')
    if (!response.ok) {
      toast.error(response.error.userMessage || '无法读取团队成员')
      return
    }
    const nextGroups = resetGroups
      ? initialTrainingGroups(response.data.items)
      : reconcileTrainingGroupParticipants(groupsRef.current, response.data.items)
    setScopeTeamId(team.id)
    groupsRef.current = nextGroups
    setGroups(nextGroups)
    if (resetGroups) {
      setCatalog({})
      setBlockedByGroup({})
    }
    baselineRef.current = trainingStageDraftFingerprint(stageName, durationMinutes, nextGroups)
    if (response.data.items.length) toast.success(`已将“${team.name}”的 ${response.data.items.length} 名学生放入第 1 组`)
    else toast.error(`“${team.name}”中没有可加入的学生`)
  }

  const requestScopeTeam = (team: TrainingSetupTeam) => {
    if (scopeTeamId && scopeTeamId !== team.id) {
      setPendingScopeTeam(team)
      return
    }
    void selectScopeTeam(team)
  }

  const create = async (action: SubmitAction) => {
    if (submitting) return
    setAttempted(true)
    const metadataError = !title.trim() ? '请填写训练名称' : !organizationId && !scopeTeamId ? '请选择训练团队' : !stageName.trim() ? '请填写阶段名称' : !Number.isInteger(durationMinutes) || durationMinutes < 1 ? '请填写有效的训练时长（如 2:00）' : durationMinutes > 525600 ? '阶段时长不能超过 365 天' : ''
    const error = metadataError || getTrainingGroupValidation(groups, blockedByGroup, action === 'start' ? 'start' : 'draft').message
    if (error) {
      toast.error(error)
      return
    }
    if (action === 'start' && summary.confirmedCount < 1) {
      toast.error('至少需要一名可直接加入的学生才能开始阶段')
      return
    }
    setSubmitting(action)
    const response = await createTrainingSession({
      title: title.trim(),
      description: description.trim() || null,
      ...(organizationId ? { organizationId } : { teamId: scopeTeamId }),
      problemIdVisible,
      solutionReleasePolicy,
      includeAdminInRanking,
      stage: stagePayload,
      startImmediately: action === 'start',
      idempotencyKey: idempotencyKeyRef.current,
    })
    setSubmitting(undefined)
    if (!response.ok) {
      toast.error(response.error.userMessage || '创建训练失败')
      return
    }
    const sessionPath = `${organizationId ? `/org/${organizationId}` : '/personal'}/training-sessions/${response.data.id}`
    toast.success(action === 'start' ? '训练与第 1 阶段已开始' : '训练与第 1 阶段已保存')
    reset()
    if (fromOverview) router.replace(sessionPath)
    else router.push(sessionPath)
    void Promise.resolve(onPublished()).catch(() => toast.error('训练已创建，列表刷新失败'))
  }

  return <><FormDialog
    isOpen={isOpen}
    onClose={close}
    title="创建训练"
    size="wide"
    loading={Boolean(submitting)}
    dirty={dirty}
    footer={requestClose => <>
      <Button variant="secondary" onClick={requestClose} disabled={Boolean(submitting)}>取消</Button>
      <Button variant="outline" icon={<Plus size={16} />} onClick={() => void create('save')} loading={submitting === 'save'} disabled={Boolean(submitting)}>保存</Button>
      <Button icon={<Play size={16} />} onClick={() => void create('start')} loading={submitting === 'start'} disabled={Boolean(submitting)}>保存并开始</Button>
    </>}
  >
    <div className={styles.trainingSetupMain}>
      <section className={styles.setupSection}>
        <div><h3>训练信息</h3></div>
        <div className={styles.stack}>
          <label className={styles.field}>训练名称<Input autoFocus value={title} maxLength={200} placeholder="例如：图论专项训练" onChange={event => setTitle(event.target.value)} /></label>
          <label className={styles.field}>公告<Textarea rows={2} maxLength={5000} placeholder="训练公告（可选）" value={description} onChange={event => setDescription(event.target.value)} /></label>
          <div className={styles.compactGrid}>
            <label className={styles.field}>题目来源显示<Select value={problemIdVisible ? 'always' : 'after'} onChange={event => setProblemIdVisible(event.target.value === 'always')}><option value="always">始终显示</option><option value="after">阶段结束后显示</option></Select></label>
            <label className={styles.field}>题解显示<Select value={solutionReleasePolicy} onChange={event => setSolutionReleasePolicy(event.target.value as 'NEVER' | 'AFTER_STAGE' | 'ALWAYS')}><option value="NEVER">不开放</option><option value="AFTER_STAGE">阶段结束后显示</option><option value="ALWAYS">始终显示</option></Select></label>
            <label className={styles.field}>管理员排名<Select value={includeAdminInRanking ? 'include' : 'exclude'} onChange={event => setIncludeAdminInRanking(event.target.value === 'include')}><option value="exclude">不包含管理员</option><option value="include">包含管理员</option></Select></label>
          </div>
        </div>
      </section>

      {!organizationId && !fixedTeamId && <section className={styles.setupSection}>
        <div><h3>训练团队</h3></div>
        <div className={styles.trainingAudienceList}>
          {teams.map(team => <Button
            type="button"
            variant="text"
            key={team.id}
            className={`${styles.trainingAudienceRow} ${scopeTeamId === team.id ? styles.trainingAudienceRowSelected : ''}`}
            aria-pressed={scopeTeamId === team.id}
            disabled={Boolean(loadingScopeTeamId)}
            onClick={() => requestScopeTeam(team)}
          >
            <UserAvatar className={styles.stagePersonAvatar} avatar={team.avatar} name={team.name} size="sm" decorative />
            <span className={styles.trainingAudienceText}><strong>{team.name}</strong><small>{team._count?.members ?? 0} 名成员</small></span>
            <span>{loadingScopeTeamId === team.id ? '正在读取成员…' : scopeTeamId === team.id ? '已选择' : '选择'}</span>
          </Button>)}
        </div>
      </section>}

      <TrainingStageEditor
        mode="create"
        stageName={stageName}
        durationMinutes={durationMinutes}
        scheduledStartAt={scheduledStartAt}
        visibility={stageVisibility}
        sessionDefaults={{ problemIdVisible, solutionReleasePolicy, includeAdminInRanking }}
        groups={groups}
        catalog={catalog}
        blockedByGroup={blockedByGroup}
        candidateScope={{ organizationId, fixedTeamId: fixedTeamId || scopeTeamId }}
        teams={organizationId ? teams : teams.filter(team => team.id === (fixedTeamId || scopeTeamId))}
        validationMessage={attempted ? groupError : undefined}
        validationGroupKey={attempted ? groupValidation.groupKey : undefined}
        onStageNameChange={setStageName}
        onDurationChange={setDurationMinutes}
        onScheduledStartAtChange={setScheduledStartAt}
        onVisibilityChange={setStageVisibility}
        onGroupsChange={setGroups}
        onCatalogChange={setCatalog}
        onBlockedChange={(key, blocked) => setBlockedByGroup(current => current[key] === blocked ? current : { ...current, [key]: blocked })}
      />
    </div>
  </FormDialog><ConfirmDialog isOpen={Boolean(pendingScopeTeam)} onClose={() => setPendingScopeTeam(undefined)} onConfirm={() => { const team = pendingScopeTeam; setPendingScopeTeam(undefined); if (team) void selectScopeTeam(team, true) }} title="更换训练团队？" message="更换后会清空当前分组、学生和题目安排，并重新建立第 1 组。" confirmText="确认更换" danger /></>
}
