'use client'

import { activityDuration } from '@/lib/activityTime'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { activityProblemLabel } from '@/features/activity-content'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, Plus, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { UserAvatar } from '@/components/user/UserAvatar'
import { UserIdentityLink } from '@/features/user-profile'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
import { TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import { ProblemListEditor, ProblemReferenceLink, type SelectedProblemReference } from '@/features/problem-selection'
import {
  addTrainingGroup,
  addTrainingParticipants,
  moveTrainingGroupParticipants,
  referencesForTrainingGroup,
  removeEmptyTrainingGroup,
  removeTrainingGroupParticipants,
  replaceTrainingGroupProblems,
  summarizeTrainingStage,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
  type TrainingStageFormat,
  type TrainingStageVisibility,
} from '../model/trainingSetupState'
import { TrainingParticipantPicker, type TrainingParticipantPickerTeam } from './TrainingParticipantPicker'
import styles from './TrainingEngine.module.css'

const ROSTER_RENDER_BATCH = 100

export type TrainingStageTeam = {
  id: string
  name: string
  avatar?: string | null
  _count?: { members: number }
}

export type TrainingStageCandidateScope = {
  sessionId?: string
  organizationId?: string
  fixedTeamId?: string
}

export type TrainingSessionDefaults = {
  problemIdVisible: boolean
  solutionReleasePolicy: 'NEVER' | 'AFTER_STAGE' | 'ALWAYS'
  includeAdminInRanking: boolean
}

export type TrainingStageTiming = {
  lifecycle: 'PENDING' | 'RUNNING' | 'PAUSED' | 'ENDED'
  startedAt?: string | null
  runningSince?: string | null
  activeElapsedSeconds?: number
  endedAt?: string | null
}

type DurationUnit = 'minute' | 'hour' | 'day'

const DURATION_UNIT_MINUTES: Record<DurationUnit, number> = {
  minute: 1,
  hour: 60,
  day: 1440,
}

function inferDurationUnit(minutes: number): DurationUnit {
  if (minutes >= 1440 && minutes % 1440 === 0) return 'day'
  if (minutes >= 60 && minutes % 60 === 0) return 'hour'
  return 'minute'
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function formatStageDateTime(value?: string | Date | null, short = false): string {
  if (!value) return '—'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const datePart = short
    ? `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  return `${datePart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function toDateTimeLocalValue(date: Date): string {
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function formatStageMemberSummary(
  confirmedCount: number,
  inviteCount: number,
  persisted: boolean,
): string {
  if (confirmedCount + inviteCount === 0) return '暂未添加学生'
  if (!persisted) {
    if (inviteCount > 0 && confirmedCount > 0) return `${confirmedCount} 人 · ${inviteCount} 人待邀请`
    if (inviteCount > 0) return `${inviteCount} 人待邀请`
    return `${confirmedCount} 人`
  }
  if (inviteCount > 0 && confirmedCount > 0) return `${confirmedCount} 人 · ${inviteCount} 人待接受`
  if (inviteCount > 0) return `${inviteCount} 人待接受`
  return `${confirmedCount} 人`
}

type Props = {
  mode?: 'create' | 'edit' | 'view'
  stageName: string
  durationMinutes: number
  visibility: TrainingStageVisibility
  sessionDefaults?: TrainingSessionDefaults
  groups: CreateTrainingGroup[]
  catalog: TrainingProblemCatalog
  blockedByGroup: Record<string, boolean>
  candidateScope: TrainingStageCandidateScope
  teams?: TrainingStageTeam[]
  activeStructureLocked?: boolean
  stageTiming?: TrainingStageTiming
  readOnly?: boolean
  persisted?: boolean
  persistedMemberIds?: string[]
  notice?: string
  validationMessage?: string
  validationGroupKey?: string
  readOnlyRosterLoading?: boolean
  onExpandReadOnlyRoster?: () => void
  onStageNameChange: (value: string) => void
  onDurationChange: (value: number) => void
  onVisibilityChange: (value: TrainingStageVisibility) => void
  onGroupsChange: (groups: CreateTrainingGroup[]) => void
  onCatalogChange: (catalog: TrainingProblemCatalog) => void
  onBlockedChange: (groupKey: string, blocked: boolean) => void
}

export function TrainingStageEditor(props: Props) {
  const {
    stageName, durationMinutes, visibility, sessionDefaults, groups, catalog, blockedByGroup, candidateScope, teams = [],
    stageTiming, readOnly = false, persisted = false, persistedMemberIds = [], notice, validationMessage, validationGroupKey,
    readOnlyRosterLoading = false, onExpandReadOnlyRoster,
    onStageNameChange, onDurationChange, onVisibilityChange, onGroupsChange, onCatalogChange, onBlockedChange,
  } = props
  const [durationUnit, setDurationUnit] = useState<DurationUnit>(() => inferDurationUnit(durationMinutes))
  useEffect(() => {
    if (durationMinutes > 0 && durationMinutes % DURATION_UNIT_MINUTES[durationUnit] !== 0) {
      setDurationUnit(inferDurationUnit(durationMinutes))
    }
  }, [durationMinutes, durationUnit])
  const toast = useToast()
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const [activeGroupKey, setActiveGroupKey] = useState(groups[0]?.clientKey || '')
  const [memberPanelOpen, setMemberPanelOpen] = useState(false)
  const [rosterQuery, setRosterQuery] = useState('')
  const [manageMemberQuery, setManageMemberQuery] = useState('')
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [moveDestinationKey, setMoveDestinationKey] = useState('')
  const [otherSourceGroupKey, setOtherSourceGroupKey] = useState('')
  const [otherMemberQuery, setOtherMemberQuery] = useState('')
  const [selectedOtherMemberIds, setSelectedOtherMemberIds] = useState<string[]>([])
  const [memberDisplayLimit, setMemberDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [otherMemberDisplayLimit, setOtherMemberDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [pendingDeleteGroupKey, setPendingDeleteGroupKey] = useState('')
  const persistedMemberIdSet = useMemo(() => new Set(persistedMemberIds), [persistedMemberIds])

  useEffect(() => {
    if (!groups.some(group => group.clientKey === activeGroupKey)) setActiveGroupKey(groups[0]?.clientKey || '')
  }, [activeGroupKey, groups])

  useEffect(() => {
    if (validationGroupKey && groups.some(group => group.clientKey === validationGroupKey)) setActiveGroupKey(validationGroupKey)
  }, [groups, validationGroupKey])

  useEffect(() => {
    setMemberDisplayLimit(ROSTER_RENDER_BATCH)
    setOtherMemberDisplayLimit(ROSTER_RENDER_BATCH)
    setSelectedMemberIds([])
    setSelectedOtherMemberIds([])
    setMoveDestinationKey('')
    setOtherSourceGroupKey('')
    setRosterQuery('')
    setManageMemberQuery('')
    setOtherMemberQuery('')
  }, [activeGroupKey])

  const activeGroup = groups.find(group => group.clientKey === activeGroupKey) || groups[0]
  const otherGroups = useMemo(
    () => groups.filter(group => group.clientKey !== activeGroup?.clientKey),
    [activeGroup?.clientKey, groups],
  )
  const effectiveMoveDestinationKey = useMemo(() => {
    if (moveDestinationKey && otherGroups.some(group => group.clientKey === moveDestinationKey)) return moveDestinationKey
    return otherGroups.length === 1 ? otherGroups[0].clientKey : ''
  }, [moveDestinationKey, otherGroups])
  const assignedGroupByUser = useMemo(
    () => new Map(groups.flatMap(group => group.members.map(member => [String(member.userId), group.clientKey] as const))),
    [groups],
  )
  const filteredRosterMembers = useMemo(() => {
    const members = activeGroup?.members || []
    const q = rosterQuery.trim().toLowerCase()
    if (!q) return members
    return members.filter(member =>
      (member.displayName || '').toLowerCase().includes(q)
      || (member.username || '').toLowerCase().includes(q),
    )
  }, [activeGroup?.members, rosterQuery])
  const filteredManagedMembers = useMemo(() => {
    const members = activeGroup?.members || []
    const q = manageMemberQuery.trim().toLowerCase()
    if (!q) return members
    return members.filter(member =>
      (member.displayName || '').toLowerCase().includes(q)
      || (member.username || '').toLowerCase().includes(q),
    )
  }, [activeGroup?.members, manageMemberQuery])
  const otherGroupMembers = useMemo(
    () => otherGroups.flatMap(group => group.members.map(member => ({
      member,
      sourceGroupKey: group.clientKey,
      sourceGroupName: group.name || '未命名组',
    }))),
    [otherGroups],
  )
  const filteredOtherMembers = useMemo(() => {
    const q = otherMemberQuery.trim().toLowerCase()
    return otherGroupMembers.filter(item => {
      if (otherSourceGroupKey && item.sourceGroupKey !== otherSourceGroupKey) return false
      if (!q) return true
      return (item.member.displayName || '').toLowerCase().includes(q)
        || (item.member.username || '').toLowerCase().includes(q)
        || item.sourceGroupName.toLowerCase().includes(q)
    })
  }, [otherGroupMembers, otherMemberQuery, otherSourceGroupKey])
  const displayedRosterMembers = filteredRosterMembers.slice(0, memberDisplayLimit)
  const displayedMembers = filteredManagedMembers.slice(0, memberDisplayLimit)
  const displayedOtherMembers = filteredOtherMembers.slice(0, otherMemberDisplayLimit)
  const activeConfirmedCount = activeGroup ? activeGroup.members.filter(member => member.action !== 'INVITE').length : 0
  const activeInviteCount = activeGroup ? activeGroup.members.length - activeConfirmedCount : 0
  const activeHasPending = activeInviteCount > 0
  const summary = useMemo(() => summarizeTrainingStage(groups), [groups])
  const effectiveProblemIdVisible = visibility.problemIdVisible ?? sessionDefaults?.problemIdVisible ?? true
  const effectiveSolutionReleasePolicy = visibility.solutionReleasePolicy ?? sessionDefaults?.solutionReleasePolicy ?? 'ALWAYS'
  const effectiveIncludeAdminInRanking = visibility.includeAdminInRanking ?? sessionDefaults?.includeAdminInRanking ?? false
  const durationHint = Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 10080
    ? ''
    : '请填写 1 至 10080 分钟'

  const commitGroups = useCallback((next: CreateTrainingGroup[]) => {
    groupsRef.current = next
    onGroupsChange(next)
  }, [onGroupsChange])

  const replaceProblems = useCallback((groupKey: string, references: SelectedProblemReference[]) => {
    if (!groupsRef.current.some(group => group.clientKey === groupKey)) return { acceptedIds: [] }
    const next = replaceTrainingGroupProblems(groupsRef.current, catalogRef.current, groupKey, references)
    groupsRef.current = next.groups
    catalogRef.current = next.catalog
    onGroupsChange(next.groups)
    onCatalogChange(next.catalog)
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }, [onCatalogChange, onGroupsChange])

  const updateActive = (patch: Partial<CreateTrainingGroup>) => {
    if (!activeGroup || readOnly) return
    commitGroups(groupsRef.current.map(group => group.clientKey === activeGroup.clientKey ? { ...group, ...patch } : group))
  }

  const addGroup = () => {
    if (readOnly) return
    if (groups.length >= 50) {
      toast.error('每个阶段最多设置 50 个分组')
      return
    }
    const next = addTrainingGroup(groupsRef.current, activeGroup?.clientKey)
    const created = next[next.length - 1]
    commitGroups(next)
    setActiveGroupKey(created.clientKey)
    setMemberPanelOpen(true)
  }

  const removeGroup = (groupKey: string) => {
    const next = removeEmptyTrainingGroup(groupsRef.current, groupKey)
    onBlockedChange(groupKey, false)
    const retainedProblemIds = new Set(next.flatMap(group => group.problemIds))
    const nextCatalog = Object.fromEntries(Object.entries(catalogRef.current).filter(([problemId]) => retainedProblemIds.has(problemId)))
    catalogRef.current = nextCatalog
    onCatalogChange(nextCatalog)
    commitGroups(next)
    setActiveGroupKey(next[0]?.clientKey || '')
    setMemberPanelOpen(false)
    setPendingDeleteGroupKey('')
  }

  const deleteActiveGroup = () => {
    if (!activeGroup || activeGroup.members.length || groups.length === 1 || readOnly) return
    if (activeGroup.problemIds.length) {
      setPendingDeleteGroupKey(activeGroup.clientKey)
      return
    }
    removeGroup(activeGroup.clientKey)
  }

  const addOrMoveCandidate = (participant: TrainingSetupParticipant) => {
    if (!activeGroup || readOnly) return
    const assignedKey = groupsRef.current.find(group => group.members.some(member => String(member.userId) === String(participant.userId)))?.clientKey
    if (assignedKey && assignedKey !== activeGroup.clientKey) {
      commitGroups(moveTrainingGroupParticipants(groupsRef.current, [participant.userId], activeGroup.clientKey))
      return
    }
    const result = addTrainingParticipants(groupsRef.current, activeGroup.clientKey, [participant])
    commitGroups(result.groups)
  }

  const addTeamParticipants = (_team: TrainingParticipantPickerTeam, participants: TrainingSetupParticipant[]) => {
    if (!activeGroup || readOnly) return
    const result = addTrainingParticipants(groupsRef.current, activeGroup.clientKey, participants, { moveFromOtherGroups: true })
    commitGroups(result.groups)
    const actions = [
      result.added ? `新加入 ${result.added} 人` : '',
      result.movedFromOtherGroups ? `从其他组移入 ${result.movedFromOtherGroups} 人` : '',
    ].filter(Boolean)
    if (!actions.length) {
      toast.success(`该团队成员已全部在本组（${result.alreadyInTarget} 人）`)
      return
    }
    const suffix = result.alreadyInTarget ? `；${result.alreadyInTarget} 人已在本组` : ''
    toast.success(`已${actions.join('，')}${suffix}`)
  }

  const moveSelected = () => {
    if (!selectedMemberIds.length || !effectiveMoveDestinationKey || readOnly) return
    const targetName = groupsRef.current.find(group => group.clientKey === effectiveMoveDestinationKey)?.name || '目标组'
    const count = selectedMemberIds.length
    commitGroups(moveTrainingGroupParticipants(groupsRef.current, selectedMemberIds, effectiveMoveDestinationKey))
    setSelectedMemberIds([])
    toast.success(`已将 ${count} 人移至“${targetName}”`)
  }

  const pullFromOtherGroups = (userIds: Array<string | number>, singleName?: string) => {
    if (!activeGroup || !userIds.length || readOnly) return
    const movingIdSet = new Set(userIds.map(String))
    commitGroups(moveTrainingGroupParticipants(groupsRef.current, userIds, activeGroup.clientKey))
    setSelectedOtherMemberIds(current => current.filter(id => !movingIdSet.has(id)))
    const targetName = activeGroup.name || '本组'
    toast.success(singleName ? `已将“${singleName}”移入“${targetName}”` : `已将 ${userIds.length} 人移入“${targetName}”`)
  }

  const removeSelected = () => {
    if (!selectedMemberIds.length || readOnly) return
    commitGroups(removeTrainingGroupParticipants(groupsRef.current, selectedMemberIds))
    setSelectedMemberIds([])
  }

  const unitMinutes = DURATION_UNIT_MINUTES[durationUnit]
  const unitMax = Math.floor(10080 / unitMinutes)
  const durationUnitValue = durationMinutes > 0 ? Math.max(1, Math.round(durationMinutes / unitMinutes)) : ''
  const isRunningStage = stageTiming?.lifecycle === 'RUNNING'
  const isPausedStage = stageTiming?.lifecycle === 'PAUSED'
  const isEndedStage = stageTiming?.lifecycle === 'ENDED'
  const runningBaseMs = useMemo(() => {
    if (!isRunningStage || !stageTiming) return null
    const anchorMs = stageTiming.runningSince ? new Date(stageTiming.runningSince).getTime() : Date.now()
    if (Number.isNaN(anchorMs)) return null
    return anchorMs - (stageTiming.activeElapsedSeconds || 0) * 1000
  }, [isRunningStage, stageTiming])
  const estimatedEndDate = useMemo(() => {
    if (runningBaseMs === null || !Number.isInteger(durationMinutes) || durationMinutes < 1) return null
    return new Date(runningBaseMs + durationMinutes * 60_000)
  }, [durationMinutes, runningBaseMs])
  const pausedRemainingSeconds = isPausedStage && stageTiming
    ? Math.max(0, durationMinutes * 60 - (stageTiming.activeElapsedSeconds || 0))
    : null
  const handleDurationValueChange = (raw: string) => {
    const parsed = Number(raw)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onDurationChange(0)
      return
    }
    onDurationChange(Math.round(parsed * unitMinutes))
  }
  const handleDurationUnitChange = (nextUnit: DurationUnit) => {
    setDurationUnit(nextUnit)
    const nextFactor = DURATION_UNIT_MINUTES[nextUnit]
    const nextMax = Math.floor(10080 / nextFactor)
    if (durationMinutes > 0) {
      const converted = Math.max(1, Math.min(nextMax, Math.round(durationMinutes / nextFactor)))
      onDurationChange(converted * nextFactor)
    }
  }
  const handleEstimatedEndChange = (raw: string) => {
    if (!raw || runningBaseMs === null) return
    const nextEnd = new Date(raw)
    if (Number.isNaN(nextEnd.getTime())) return
    const nextMinutes = Math.max(1, Math.min(10080, Math.round((nextEnd.getTime() - runningBaseMs) / 60_000)))
    setDurationUnit(inferDurationUnit(nextMinutes))
    onDurationChange(nextMinutes)
  }

  return <><div className={styles.trainingSetupLayout}>
    <div className={styles.trainingSetupMain}>
      {notice && <p className={styles.stageEditorNotice}>{notice}</p>}

      <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
        <div><h3>阶段信息</h3></div>
        <div className={styles.compactGrid}>
          {readOnly
            ? <><div className={styles.readOnlyField}><span>阶段名称</span><strong>{stageName}</strong></div><div className={styles.readOnlyField}><span>训练时长</span><strong>{activityDuration(durationMinutes * 60)}</strong></div></>
            : <>
              <label className={styles.field}>阶段名称<Input value={stageName} maxLength={200} onChange={event => onStageNameChange(event.target.value)} /></label>
              <div className={styles.field}>
                <span>训练时长</span>
                <div className={styles.durationInputGroup}>
                  <Input aria-label="训练时长数值" type="number" min={1} max={unitMax} value={durationUnitValue} onChange={event => handleDurationValueChange(event.target.value)} />
                  <Select aria-label="训练时长单位" value={durationUnit} onChange={event => handleDurationUnitChange(event.target.value as DurationUnit)}>
                    <option value="minute">分钟</option>
                    <option value="hour">小时</option>
                    <option value="day">天</option>
                  </Select>
                </div>
                {durationHint && <small>{durationHint}</small>}
              </div>
            </>}
        </div>
        {(isRunningStage || isPausedStage || (isEndedStage && (stageTiming?.startedAt || stageTiming?.endedAt))) && (
          <div className={styles.compactGrid}>
            <div className={styles.readOnlyField}>
              <span>开始时间</span>
              <strong>{formatStageDateTime(stageTiming?.startedAt)}</strong>
            </div>
            {isRunningStage && !readOnly && estimatedEndDate ? (
              <label className={styles.field}>
                预计结束时间
                <Input
                  type="datetime-local"
                  value={toDateTimeLocalValue(estimatedEndDate)}
                  onChange={event => handleEstimatedEndChange(event.target.value)}
                />
              </label>
            ) : isPausedStage ? (
              <div className={styles.readOnlyField}>
                <span>剩余时长</span>
                <strong>{activityDuration(pausedRemainingSeconds ?? 0)}</strong>
              </div>
            ) : (
              <div className={styles.readOnlyField}>
                <span>结束时间</span>
                <strong>{formatStageDateTime(stageTiming?.endedAt)}</strong>
              </div>
            )}
          </div>
        )}

        <details className={styles.rulesDetails} open={!readOnly}>
          <summary className={styles.rulesSummary}>
            <span>训练规则</span>
          </summary>
          <div className={styles.settingsGrid}>
            <label className={styles.field}>题目来源<Select disabled={readOnly} value={effectiveProblemIdVisible ? 'always' : 'after'} onChange={event => onVisibilityChange({ ...visibility, problemIdVisible: event.target.value === 'always' })}><option value="always">始终显示</option><option value="after">阶段结束后显示</option></Select></label>
            <label className={styles.field}>题解开放<Select disabled={readOnly} value={effectiveSolutionReleasePolicy} onChange={event => onVisibilityChange({ ...visibility, solutionReleasePolicy: event.target.value as TrainingStageVisibility['solutionReleasePolicy'] })}><option value="NEVER">不开放</option><option value="AFTER_STAGE">阶段结束后开放</option><option value="ALWAYS">始终开放</option></Select></label>
            <label className={styles.field}>管理员参与排名<Select disabled={readOnly} value={effectiveIncludeAdminInRanking ? 'include' : 'exclude'} onChange={event => onVisibilityChange({ ...visibility, includeAdminInRanking: event.target.value === 'include' })}><option value="include">参与</option><option value="exclude">不参与</option></Select></label>
          </div>
        </details>
      </section>

      <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
        <div className={styles.sectionHeadingWithAction}>
          <div><h3>分组、学生与赛制</h3></div>
          {!readOnly && <Button type="button" variant="secondary" size="sm" icon={<Plus size={15} />} disabled={groups.length >= 50} title={groups.length >= 50 ? '每个阶段最多设置 50 个分组' : undefined} onClick={addGroup}>添加分组</Button>}
        </div>

        {groups.length > 1 && <div className={styles.problemGroupTabs} role="tablist" aria-label="阶段分组">
          {groups.map(group => <Button
            key={group.clientKey}
            type="button"
            role="tab"
            size="sm"
            variant={group.clientKey === activeGroup?.clientKey ? 'primary' : 'secondary'}
            aria-selected={group.clientKey === activeGroup?.clientKey}
            onClick={() => setActiveGroupKey(group.clientKey)}
          >{group.name || '未命名组'}（{group.members.length}）</Button>)}
        </div>}

        {activeGroup && <div className={styles.stageGroupEditor}>
          <div className={styles.compactGrid}>
            {readOnly
              ? <><div className={styles.readOnlyField}><span>分组名称</span><strong>{activeGroup.name}</strong></div><div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div></>
              : <><label className={styles.field}>分组名称<Input value={activeGroup.name} maxLength={100} onChange={event => updateActive({ name: event.target.value })} /></label><label className={styles.field}>赛制<Select value={activeGroup.format} onChange={event => updateActive({ format: event.target.value as TrainingStageFormat })}><option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option></Select></label></>}
          </div>

          <div className={styles.stageMemberHeader}>
            <strong>学生名单</strong>
            <span>{formatStageMemberSummary(activeConfirmedCount, activeInviteCount, persisted)}</span>
            {!readOnly && <Button type="button" size="sm" variant="ghost" icon={<UserPlus size={15} />} onClick={() => setMemberPanelOpen(value => !value)}>{memberPanelOpen ? '收起管理' : '管理学生'}</Button>}
            {!readOnly && groups.length > 1 && <Button type="button" size="sm" variant="ghost" aria-label={'删除' + activeGroup.name} title={activeGroup.members.length ? '请先移动或移除组内学生' : '删除空组'} disabled={Boolean(activeGroup.members.length)} onClick={deleteActiveGroup}><Trash2 size={16} /></Button>}
          </div>

          {!memberPanelOpen && !activeGroup.members.length && <p className={styles.muted}>暂未添加学生。</p>}
          {!memberPanelOpen && activeGroup.members.length > 0 && <details key={activeGroup.clientKey} className={styles.rosterDetails} onToggle={event => {
            if (event.currentTarget.open && readOnly) onExpandReadOnlyRoster?.()
          }}>
            <summary className={styles.rosterSummary}>查看名单（{activeGroup.members.length} 人）</summary>
            <div className={styles.rosterPanel}>
              <Input
                aria-label="搜索学生姓名或用户名"
                placeholder="搜索姓名或用户名……"
                value={rosterQuery}
                onChange={event => { setRosterQuery(event.target.value); setMemberDisplayLimit(ROSTER_RENDER_BATCH) }}
              />
              {readOnlyRosterLoading && <p className={styles.muted} role="status">正在补充学生姓名…</p>}
              {displayedRosterMembers.length ? <div className={styles.rosterTableWrap}>
                <TableRoot className={styles.rosterTable}>
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell scope="col">姓名</TableHeaderCell>
                      <TableHeaderCell scope="col">用户名</TableHeaderCell>
                      {activeHasPending && <TableHeaderCell scope="col">状态</TableHeaderCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {displayedRosterMembers.map(member => (
                      <TableRow key={member.userId}>
                        <TableCell>
                          <span className={styles.rosterPerson}>
                            <UserIdentityLink
                              id={member.userId}
                              userType="student"
                              name={member.displayName || member.username}
                              username={member.username}
                              avatar={member.avatar}
                              avatarOnly
                              size={28}
                              openInNewTab
                            />
                            <UserIdentityLink id={member.userId} userType="student" name={member.displayName || member.username} openInNewTab />
                          </span>
                        </TableCell>
                        <TableCell className={styles.rosterUsername}>
                          <UserIdentityLink id={member.userId} userType="student" name={member.username} openInNewTab />
                        </TableCell>
                        {activeHasPending && <TableCell>{member.action === 'INVITE' ? (persisted ? '待接受' : '待邀请') : '已加入'}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </TableRoot>
              </div> : <p className={styles.muted}>{rosterQuery.trim() ? '未找到匹配的学生。' : '暂未添加学生。'}</p>}
              {filteredRosterMembers.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {filteredRosterMembers.length - memberDisplayLimit} 人）</Button>}
            </div>
          </details>}

          {memberPanelOpen && !readOnly && <div className={styles.stageStudentManager}>
            <div className={styles.stageManagedMembers}>
              <div className={styles.memberBlockHeader}>
                <strong>本组成员（{activeGroup.members.length} 人）</strong>
                {filteredManagedMembers.length > 0 && (
                  <div className={styles.memberBlockActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const visibleIds = filteredManagedMembers.map(member => String(member.userId))
                        const allSelected = visibleIds.every(id => selectedMemberIds.includes(id))
                        setSelectedMemberIds(current => allSelected
                          ? current.filter(id => !visibleIds.includes(id))
                          : [...new Set([...current, ...visibleIds])])
                      }}
                    >
                      {filteredManagedMembers.every(member => selectedMemberIds.includes(String(member.userId))) ? '取消全选' : '全选当前'}
                    </Button>
                    {selectedMemberIds.length > 0 && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedMemberIds([])}>清空已选</Button>
                    )}
                  </div>
                )}
              </div>
              {activeGroup.members.length > 0 && (
                <Input
                  aria-label="筛选本组成员"
                  placeholder="搜索本组学生姓名或用户名……"
                  value={manageMemberQuery}
                  onChange={event => { setManageMemberQuery(event.target.value); setMemberDisplayLimit(ROSTER_RENDER_BATCH) }}
                />
              )}
              {displayedMembers.length ? <div className={styles.memberChecklist}>{displayedMembers.map(member => <label className={styles.stageMemberSelection} key={member.userId}>
                <Input type="checkbox" aria-label={`选择${member.displayName}`} checked={selectedMemberIds.includes(String(member.userId))} onChange={event => setSelectedMemberIds(current => event.target.checked ? [...new Set([...current, String(member.userId)])] : current.filter(id => id !== String(member.userId)))} />
                <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
                <span className={styles.stagePersonText}><strong>{member.displayName}</strong><small>{member.username}{member.action === 'INVITE' ? (persisted ? ' · 待接受' : ' · 待邀请') : persisted && !persistedMemberIdSet.has(String(member.userId)) ? ' · 新增' : ''}</small></span>
              </label>)}</div> : <p className={styles.muted}>{manageMemberQuery.trim() ? '本组未找到匹配的学生。' : '暂未添加学生。'}</p>}
              {filteredManagedMembers.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {filteredManagedMembers.length - memberDisplayLimit} 人）</Button>}
              {selectedMemberIds.length > 0 && <div className={styles.stageBatchMove}>
                <div className={styles.stageBatchBar}>
                  <span className={styles.batchCount}>已选 {selectedMemberIds.length} 人</span>
                  {otherGroups.length > 0 && <>
                    <Select aria-label="选择目标组" value={effectiveMoveDestinationKey} onChange={event => setMoveDestinationKey(event.target.value)}>
                      {otherGroups.length > 1 && <option value="">选择目标组</option>}
                      {otherGroups.map(group => <option key={group.clientKey} value={group.clientKey}>{group.name || '未命名组'}（{group.members.length}）</option>)}
                    </Select>
                    <Button type="button" size="sm" icon={<ArrowRightLeft size={14} />} disabled={!effectiveMoveDestinationKey} onClick={moveSelected}>
                      {effectiveMoveDestinationKey
                        ? `移到“${otherGroups.find(group => group.clientKey === effectiveMoveDestinationKey)?.name || '目标组'}”`
                        : '移动所选学生'}
                    </Button>
                  </>}
                  <Button type="button" size="sm" variant="danger" icon={<UserMinus size={14} />} onClick={removeSelected}>从本阶段移除</Button>
                </div>
              </div>}
            </div>

            {otherGroups.length > 0 && <div className={styles.stageTransferIn}>
              <div className={styles.memberBlockHeader}>
                <strong>从其他组调入本组（{otherGroupMembers.length} 人）</strong>
                {filteredOtherMembers.length > 0 && (
                  <div className={styles.memberBlockActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const visibleIds = filteredOtherMembers.map(item => String(item.member.userId))
                        const allSelected = visibleIds.every(id => selectedOtherMemberIds.includes(id))
                        setSelectedOtherMemberIds(current => allSelected
                          ? current.filter(id => !visibleIds.includes(id))
                          : [...new Set([...current, ...visibleIds])])
                      }}
                    >
                      {filteredOtherMembers.every(item => selectedOtherMemberIds.includes(String(item.member.userId))) ? '取消全选' : '全选当前'}
                    </Button>
                    {selectedOtherMemberIds.length > 0 && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedOtherMemberIds([])}>清空已选</Button>
                    )}
                  </div>
                )}
              </div>
              {otherGroupMembers.length > 0 ? <>
                <div className={styles.memberFilterRow}>
                  {otherGroups.length > 1 && (
                    <Select
                      aria-label="按原分组筛选"
                      value={otherSourceGroupKey}
                      onChange={event => { setOtherSourceGroupKey(event.target.value); setOtherMemberDisplayLimit(ROSTER_RENDER_BATCH) }}
                    >
                      <option value="">全部其他组（{otherGroupMembers.length}）</option>
                      {otherGroups.map(group => <option key={group.clientKey} value={group.clientKey}>{group.name || '未命名组'}（{group.members.length}）</option>)}
                    </Select>
                  )}
                  <Input
                    aria-label="筛选其他组成员"
                    placeholder="搜索其他组学生姓名或用户名……"
                    value={otherMemberQuery}
                    onChange={event => { setOtherMemberQuery(event.target.value); setOtherMemberDisplayLimit(ROSTER_RENDER_BATCH) }}
                  />
                </div>
                {displayedOtherMembers.length ? <div className={styles.memberChecklist}>
                  {displayedOtherMembers.map(({ member, sourceGroupName }) => {
                    const memberId = String(member.userId)
                    return (
                      <div className={styles.stageOtherMemberRow} key={memberId}>
                        <label className={styles.stageOtherMemberCheck}>
                          <Input
                            type="checkbox"
                            aria-label={`选择调入${member.displayName}`}
                            checked={selectedOtherMemberIds.includes(memberId)}
                            onChange={event => setSelectedOtherMemberIds(current => event.target.checked
                              ? [...new Set([...current, memberId])]
                              : current.filter(id => id !== memberId))}
                          />
                          <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
                          <span className={styles.stagePersonText}>
                            <strong>{member.displayName}</strong>
                            <small>{member.username} · 来自 {sourceGroupName}</small>
                          </span>
                        </label>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => pullFromOtherGroups([member.userId], member.displayName || member.username)}
                        >
                          移入
                        </Button>
                      </div>
                    )
                  })}
                </div> : <p className={styles.muted}>未找到符合条件的其他组成员。</p>}
                {filteredOtherMembers.length > otherMemberDisplayLimit && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOtherMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>
                    显示更多成员（剩余 {filteredOtherMembers.length - otherMemberDisplayLimit} 人）
                  </Button>
                )}
                {selectedOtherMemberIds.length > 0 && <div className={styles.stageBatchMove}>
                  <div className={styles.stageBatchBar}>
                    <span className={styles.batchCount}>已选 {selectedOtherMemberIds.length} 人</span>
                    <Button
                      type="button"
                      size="sm"
                      icon={<ArrowRightLeft size={14} />}
                      onClick={() => pullFromOtherGroups(selectedOtherMemberIds)}
                    >
                      移入“{activeGroup.name || '本组'}”（{selectedOtherMemberIds.length} 人）
                    </Button>
                  </div>
                </div>}
              </> : <p className={styles.muted}>其他分组当前没有可调入的学生。</p>}
            </div>}

            <div className={styles.stageAddExternal}>
              <strong>添加新学生</strong>
              <TrainingParticipantPicker
                key={activeGroup.clientKey}
                candidateScope={candidateScope}
                teams={teams}
                selectedUserIds={activeGroup.members.map(member => String(member.userId))}
                targetLabel={activeGroup.name}
                readOnly={readOnly}
                onCandidate={addOrMoveCandidate}
                onTeamParticipants={addTeamParticipants}
                getCandidateState={candidate => {
                  const assignedKey = assignedGroupByUser.get(String(candidate.userId))
                  const assignedName = groups.find(group => group.clientKey === assignedKey)?.name
                  const inTarget = assignedKey === activeGroup.clientKey
                  return {
                    disabled: inTarget,
                    variant: inTarget ? 'secondary' : 'outline',
                    label: inTarget ? '已在本组' : assignedKey ? '移入本组' : candidate.action === 'INVITE' ? '邀请加入本组' : '加入本组',
                    detail: assignedName || (candidate.action === 'INVITE' ? '保存后发送邀请' : '可直接加入'),
                  }
                }}
              />
            </div>
          </div>}
        </div>}
      </section>

      {activeGroup && <section className={styles.setupSection + ' ' + styles.problemSetupSection}>
        <div><h3>训练题目（{activeGroup.problemIds.length}）</h3></div>
        {readOnly ? <div role={groups.length > 1 ? 'tabpanel' : 'region'} aria-label="训练题目" className={styles.readOnlyProblemTableWrap}>
          {activeGroup.problemIds.length ? <TableRoot className={styles.readOnlyProblemTable}>
            <TableHead>
              <TableRow>
                <TableHeaderCell scope="col">序号</TableHeaderCell>
                <TableHeaderCell scope="col">来源</TableHeaderCell>
                <TableHeaderCell scope="col">题号</TableHeaderCell>
                <TableHeaderCell scope="col">题目</TableHeaderCell>
                <TableHeaderCell scope="col">别名</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {referencesForTrainingGroup(activeGroup, catalog).map((reference, index) => {
                const trimmedAlias = reference.alias?.trim() || ''
                const trimmedTitle = reference.problem.title.trim()
                const distinctAlias = trimmedAlias && trimmedAlias !== trimmedTitle ? trimmedAlias : ''
                return (
                  <TableRow key={reference.problem.id}>
                    <TableCell className={styles.readOnlyProblemIndex}>{activityProblemLabel(index)}</TableCell>
                    <TableCell>{ojPlatformDisplayName(reference.problem.platform)}</TableCell>
                    <TableCell className={styles.readOnlyProblemCode}>{reference.problem.problemId}</TableCell>
                    <TableCell><ProblemReferenceLink problem={reference.problem} showIdentity={false} /></TableCell>
                    <TableCell className={styles.readOnlyProblemAlias}>{distinctAlias || '—'}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TableRoot> : <p className={styles.muted}>本组没有保存的题目。</p>}
        </div> : groups.map(group => <div key={group.clientKey} role={groups.length > 1 ? 'tabpanel' : 'region'} aria-label="训练题目" hidden={group.clientKey !== activeGroup.clientKey}>
          <ProblemListEditor
            references={referencesForTrainingGroup(group, catalog)}
            onReplace={references => replaceProblems(group.clientKey, references)}
            contextKey={'training-stage:' + group.clientKey}
            aliasLabel="别名"
            dataRequirement="training"
            onBlockingChange={blocked => onBlockedChange(group.clientKey, blocked)}
            emptyText="暂未添加训练题目"
          />
        </div>)}
        {blockedByGroup[activeGroup.clientKey] && <p className={styles.validationError}>请完成当前组中尚未解析的题目。</p>}
      </section>}
    </div>

    <aside className={styles.trainingSetupSummary}>
      <h3>本阶段安排</h3>
      <dl>
        {stageTiming?.startedAt && <div><dt>开始时间</dt><dd>{formatStageDateTime(stageTiming.startedAt, true)}</dd></div>}
        {isRunningStage && estimatedEndDate && <div><dt>预计结束</dt><dd>{formatStageDateTime(estimatedEndDate, true)}</dd></div>}
        {isPausedStage && pausedRemainingSeconds !== null && <div><dt>剩余时长</dt><dd>{activityDuration(pausedRemainingSeconds)}</dd></div>}
        {isEndedStage && stageTiming?.endedAt && <div><dt>结束时间</dt><dd>{formatStageDateTime(stageTiming.endedAt, true)}</dd></div>}
        <div><dt>时长</dt><dd>{activityDuration(durationMinutes * 60)}</dd></div>
        <div><dt>学生</dt><dd>{formatStageMemberSummary(summary.confirmedCount, summary.inviteCount, persisted)}</dd></div>
        {groups.length === 1 && activeGroup
          ? <>
            <div><dt>赛制</dt><dd>{activeGroup.format}</dd></div>
            <div><dt>题目</dt><dd>{activeGroup.problemIds.length} 题</dd></div>
          </>
          : <div><dt>分组</dt><dd>{summary.groupCount} 组</dd></div>}
      </dl>
      {groups.length > 1 && <div className={styles.stageSummaryGroups}>
        <p className={styles.summaryGroupsHeading}>分组安排</p>
        {groups.map(group => {
          const isCurrent = group.clientKey === activeGroup?.clientKey
          return (
            <Button
              type="button"
              variant="text"
              key={group.clientKey}
              className={isCurrent ? styles.summaryGroupActive : undefined}
              onClick={() => setActiveGroupKey(group.clientKey)}
            >
              <strong>{group.name || '未命名组'}</strong>
              <span>{group.members.length} 人 · {group.format} · {group.problemIds.length} 题</span>
            </Button>
          )
        })}
      </div>}
      {validationMessage && <p className={styles.validationError}>{validationMessage}</p>}
    </aside>
  </div><ConfirmDialog isOpen={Boolean(pendingDeleteGroupKey)} onClose={() => setPendingDeleteGroupKey('')} onConfirm={() => removeGroup(pendingDeleteGroupKey)} title="删除这个空分组？" message="该分组尚未保存的题目安排会一并丢弃。" confirmText="删除分组" danger /></>
}
