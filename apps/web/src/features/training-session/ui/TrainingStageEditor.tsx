'use client'

import { activityDuration } from '@/lib/activityTime'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { UserAvatar } from '@/components/user/UserAvatar'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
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

type Props = {
  stageName: string
  durationMinutes: number
  visibility: TrainingStageVisibility
  groups: CreateTrainingGroup[]
  catalog: TrainingProblemCatalog
  blockedByGroup: Record<string, boolean>
  candidateScope: TrainingStageCandidateScope
  teams?: TrainingStageTeam[]
  activeStructureLocked?: boolean
  readOnly?: boolean
  persisted?: boolean
  persistedMemberIds?: string[]
  notice?: string
  validationMessage?: string
  validationGroupKey?: string
  onStageNameChange: (value: string) => void
  onDurationChange: (value: number) => void
  onVisibilityChange: (value: TrainingStageVisibility) => void
  onGroupsChange: (groups: CreateTrainingGroup[]) => void
  onCatalogChange: (catalog: TrainingProblemCatalog) => void
  onBlockedChange: (groupKey: string, blocked: boolean) => void
}

export function TrainingStageEditor(props: Props) {
  const {
    stageName, durationMinutes, visibility, groups, catalog, blockedByGroup, candidateScope, teams = [],
    activeStructureLocked = false, readOnly = false, persisted = false, persistedMemberIds = [], notice, validationMessage, validationGroupKey,
    onStageNameChange, onDurationChange, onVisibilityChange, onGroupsChange, onCatalogChange, onBlockedChange,
  } = props
  const toast = useToast()
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const [activeGroupKey, setActiveGroupKey] = useState(groups[0]?.clientKey || '')
  const [memberPanelOpen, setMemberPanelOpen] = useState(false)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [moveDestinationKey, setMoveDestinationKey] = useState('')
  const [memberDisplayLimit, setMemberDisplayLimit] = useState(ROSTER_RENDER_BATCH)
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
    setSelectedMemberIds([])
    setMoveDestinationKey('')
  }, [activeGroupKey])

  const activeGroup = groups.find(group => group.clientKey === activeGroupKey) || groups[0]
  const assignedGroupByUser = useMemo(
    () => new Map(groups.flatMap(group => group.members.map(member => [member.userId, group.clientKey] as const))),
    [groups],
  )
  const displayedMembers = activeGroup?.members.slice(0, memberDisplayLimit) || []
  const summary = useMemo(() => summarizeTrainingStage(groups), [groups])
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
    if (activeStructureLocked && patch.format !== undefined) return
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
    toast.success(`已沿用“${activeGroup?.name || '上一组'}”的赛制与题目`)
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
    const assignedKey = groupsRef.current.find(group => group.members.some(member => member.userId === participant.userId))?.clientKey
    if (assignedKey && assignedKey !== activeGroup.clientKey) {
      commitGroups(moveTrainingGroupParticipants(groupsRef.current, [participant.userId], activeGroup.clientKey))
      return
    }
    const result = addTrainingParticipants(groupsRef.current, activeGroup.clientKey, [participant])
    commitGroups(result.groups)
  }

  const addTeamParticipants = (_team: TrainingParticipantPickerTeam, participants: TrainingSetupParticipant[]) => {
    if (!activeGroup || readOnly) return
    const result = addTrainingParticipants(groupsRef.current, activeGroup.clientKey, participants)
    commitGroups(result.groups)
    const details = [
      result.alreadyInTarget ? String(result.alreadyInTarget) + ' 人已在本组' : '',
      result.alreadyInOtherGroups ? String(result.alreadyInOtherGroups) + ' 人已在其他组，未移动' : '',
    ].filter(Boolean).join('，')
    toast.success('已加入 ' + result.added + ' 人' + (details ? '；' + details : ''))
  }

  const moveSelected = () => {
    if (!selectedMemberIds.length || !moveDestinationKey || readOnly) return
    commitGroups(moveTrainingGroupParticipants(groupsRef.current, selectedMemberIds, moveDestinationKey))
    setSelectedMemberIds([])
  }

  const removeSelected = () => {
    if (!selectedMemberIds.length || readOnly) return
    commitGroups(removeTrainingGroupParticipants(groupsRef.current, selectedMemberIds))
    setSelectedMemberIds([])
  }

  return <><div className={styles.trainingSetupLayout}>
    <div className={styles.trainingSetupMain}>
      {notice && <p className={styles.stageEditorNotice}>{notice}</p>}
      <section className={styles.setupSection}>
        <div><h3>阶段设置</h3><p>时间到后，阶段自动结束。</p></div>
        <div className={styles.compactGrid}>
          {readOnly
            ? <><div className={styles.readOnlyField}><span>阶段名称</span><strong>{stageName}</strong></div><div className={styles.readOnlyField}><span>时长</span><strong>{activityDuration(durationMinutes * 60)}</strong></div></>
            : <><label className={styles.field}>阶段名称<Input value={stageName} maxLength={200} onChange={event => onStageNameChange(event.target.value)} /></label><label className={styles.field}>时长（分钟）<Input disabled={activeStructureLocked} type="number" min={1} max={10080} value={durationMinutes} onChange={event => onDurationChange(Number(event.target.value))} /><small>{activeStructureLocked ? '阶段开始后请使用“延时”增加时长。' : '最长 7 天'}</small></label></>}
        </div>
      </section>

      <section className={styles.setupSection}>
        <div><h3>本阶段可见性</h3></div>
        <div className={styles.settingsGrid}>
          <label className={styles.field}>题目来源显示<Select disabled={readOnly} value={visibility.problemIdVisible === null ? 'inherit' : visibility.problemIdVisible ? 'always' : 'after'} onChange={event => onVisibilityChange({ ...visibility, problemIdVisible: event.target.value === 'inherit' ? null : event.target.value === 'always' })}><option value="inherit">继承训练设置</option><option value="always">始终显示</option><option value="after">阶段结束后显示</option></Select></label>
          <label className={styles.field}>题解显示<Select disabled={readOnly} value={visibility.solutionReleasePolicy === null ? 'inherit' : visibility.solutionReleasePolicy} onChange={event => onVisibilityChange({ ...visibility, solutionReleasePolicy: event.target.value === 'inherit' ? null : event.target.value as TrainingStageVisibility['solutionReleasePolicy'] })}><option value="inherit">继承训练设置</option><option value="NEVER">不开放</option><option value="AFTER_STAGE">阶段结束后显示</option><option value="ALWAYS">始终显示</option></Select></label>
          <label className={styles.field}>管理员排名<Select disabled={readOnly} value={visibility.includeAdminInRanking === null ? 'inherit' : visibility.includeAdminInRanking ? 'include' : 'exclude'} onChange={event => onVisibilityChange({ ...visibility, includeAdminInRanking: event.target.value === 'inherit' ? null : event.target.value === 'include' })}><option value="inherit">继承训练设置</option><option value="exclude">不包含管理员</option><option value="include">包含管理员</option></Select></label>
        </div>
      </section>

      <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
        <div className={styles.sectionHeadingWithAction}>
          <div><h3>分组、学生与赛制</h3><p>每名学生在本阶段只属于一个组。</p></div>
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
            onClick={() => { setActiveGroupKey(group.clientKey); setMemberPanelOpen(false) }}
          >{group.name || '未命名组'} · {group.members.length}人 · {group.format} · {group.problemIds.length}题</Button>)}
        </div>}

        {activeGroup && <div className={styles.stageGroupEditor}>
          <div className={styles.compactGrid}>
            {readOnly
              ? <><div className={styles.readOnlyField}><span>组名</span><strong>{activeGroup.name}</strong></div><div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div></>
              : <><label className={styles.field}>组名<Input value={activeGroup.name} maxLength={100} onChange={event => updateActive({ name: event.target.value })} /></label>{activeStructureLocked ? <div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div> : <label className={styles.field}>赛制<Select value={activeGroup.format} onChange={event => updateActive({ format: event.target.value as TrainingStageFormat })}><option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option></Select></label>}</>}
          </div>

          <div className={styles.stageMemberHeader}>
            <strong>学生名单</strong>
            <span>{persisted
              ? `${activeGroup.members.filter(member => persistedMemberIdSet.has(String(member.userId))).length} 人已安排 · ${activeGroup.members.filter(member => !persistedMemberIdSet.has(String(member.userId))).length} 人本次新增`
              : `${activeGroup.members.filter(member => member.action !== 'INVITE').length} 人拟加入 · ${activeGroup.members.filter(member => member.action === 'INVITE').length} 人保存后邀请`}</span>
            {!readOnly && <Button type="button" size="sm" variant="ghost" icon={<UserPlus size={15} />} onClick={() => setMemberPanelOpen(value => !value)}>{memberPanelOpen ? '收起管理' : '管理学生'}</Button>}
            {!readOnly && <Button type="button" size="sm" variant="ghost" aria-label={'删除' + activeGroup.name} title={groups.length === 1 ? '至少保留一个分组' : activeGroup.members.length ? '请先移动或移除组内学生' : '删除空组'} disabled={groups.length === 1 || Boolean(activeGroup.members.length)} onClick={deleteActiveGroup}><Trash2 size={16} /></Button>}
          </div>

          {!memberPanelOpen && !activeGroup.members.length && <p className={styles.muted}>本组还没有学生。</p>}
          {!memberPanelOpen && activeGroup.members.length > 0 && <details key={activeGroup.clientKey}>
            <summary>查看名单（{activeGroup.members.length} 人）</summary>
            <div className={styles.stageMemberList}>
            {displayedMembers.map(member => <div className={styles.stageMemberChip} key={member.userId}>
              <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
              <span className={styles.stagePersonText}><strong>{member.displayName}</strong><small>@{member.username}{member.action === 'INVITE' ? ' · 保存后邀请' : ''}</small></span>
            </div>)}
            {activeGroup.members.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {activeGroup.members.length - memberDisplayLimit} 人）</Button>}
            </div>
          </details>}

          {memberPanelOpen && !readOnly && <div className={styles.stageStudentManager}>
            <div className={styles.stageManagedMembers}>
              <strong>本组成员</strong>
              {activeGroup.members.length ? <div className={styles.memberChecklist}>{displayedMembers.map(member => <label className={styles.stageMemberSelection} key={member.userId}>
                <Input type="checkbox" aria-label={`选择${member.displayName}`} checked={selectedMemberIds.includes(String(member.userId))} onChange={event => setSelectedMemberIds(current => event.target.checked ? [...new Set([...current, String(member.userId)])] : current.filter(id => id !== String(member.userId)))} />
                <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
                <span className={styles.stagePersonText}><strong>{member.displayName}</strong><small>@{member.username}{member.action === 'INVITE' ? ' · 保存后邀请' : persisted && !persistedMemberIdSet.has(String(member.userId)) ? ' · 本次新增' : ''}</small></span>
              </label>)}</div> : <p className={styles.muted}>本组还没有学生。</p>}
              {activeGroup.members.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {activeGroup.members.length - memberDisplayLimit} 人）</Button>}
              {selectedMemberIds.length > 0 && <div className={styles.stageBatchMove}>
                {groups.length > 1 && <><label className={styles.field}>移到<Select value={moveDestinationKey} onChange={event => setMoveDestinationKey(event.target.value)}><option value="">选择目标组</option>{groups.filter(group => group.clientKey !== activeGroup.clientKey).map(group => <option key={group.clientKey} value={group.clientKey}>{group.name}</option>)}</Select></label><Button type="button" disabled={!moveDestinationKey} onClick={moveSelected}>移动所选学生</Button></>}
                <Button type="button" variant="danger" icon={<UserMinus size={15} />} onClick={removeSelected}>从本阶段移除</Button>
              </div>}
            </div>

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
                const assignedKey = assignedGroupByUser.get(candidate.userId)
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
          </div>}
        </div>}
      </section>

      {activeGroup && <section className={styles.setupSection + ' ' + styles.problemSetupSection}>
        <div><h3>训练题目</h3></div>
        {readOnly ? <div role={groups.length > 1 ? 'tabpanel' : 'region'} aria-label={activeGroup.name + ' · 训练题目'} className={styles.stageReadOnlyProblems}>
          {referencesForTrainingGroup(activeGroup, catalog).map((reference, index) => <div key={reference.problem.id}><span>{index + 1}</span><span className={styles.stageReadOnlyProblemContent}>{reference.alias && reference.alias.trim() !== reference.problem.title.trim() ? <><strong>{reference.alias}</strong><ProblemReferenceLink problem={reference.problem} showIdentity={false} /></> : <ProblemReferenceLink problem={reference.problem} showIdentity={false} />}</span></div>)}
          {!activeGroup.problemIds.length && <p className={styles.muted}>本组没有保存的题目。</p>}
        </div> : groups.map(group => <div key={group.clientKey} role={groups.length > 1 ? 'tabpanel' : 'region'} aria-label={group.name + ' · 训练题目'} hidden={group.clientKey !== activeGroup.clientKey}>
          <ProblemListEditor
            references={referencesForTrainingGroup(group, catalog)}
            onReplace={references => replaceProblems(group.clientKey, references)}
            contextKey={'training-stage:' + group.clientKey}
            aliasLabel="别名"
            dataRequirement="training"
            onBlockingChange={blocked => onBlockedChange(group.clientKey, blocked)}
            emptyText={`还没有为“${group.name}”添加题目`}
          />
        </div>)}
        {blockedByGroup[activeGroup.clientKey] && <p className={styles.validationError}>请完成当前组中尚未解析的题目。</p>}
      </section>}
    </div>

    <aside className={styles.trainingSetupSummary}>
      <h3>本阶段安排</h3>
      <dl>
        <div><dt>学生</dt><dd>{summary.confirmedCount} 人{persisted ? '已安排' : '拟加入'}{summary.inviteCount ? `，${summary.inviteCount} 人${persisted ? '待接受邀请' : '保存后邀请'}` : ''}</dd></div>
        <div><dt>阶段</dt><dd>{stageName || '未命名'} · {activityDuration(durationMinutes * 60)}</dd></div>
        <div><dt>分组</dt><dd>{summary.groupCount} 组</dd></div>
        <div><dt>题目</dt><dd>{summary.distinctProblemCount} 题{groups.length > 1 && '（去重）'}</dd></div>
      </dl>
      {groups.length > 1 && <div className={styles.stageSummaryGroups}>{groups.map(group => <Button type="button" variant="text" key={group.clientKey} onClick={() => setActiveGroupKey(group.clientKey)}><strong>{group.name || '未命名组'}</strong><span>{group.members.filter(member => member.action !== 'INVITE').length} 人{group.members.some(member => member.action === 'INVITE') ? `，${group.members.filter(member => member.action === 'INVITE').length} 人${persisted ? '待接受' : '保存后邀请'}` : ''} · {group.format} · {group.problemIds.length} 题</span></Button>)}</div>}
      {validationMessage && <p className={styles.validationError}>{validationMessage}</p>}
    </aside>
  </div><ConfirmDialog isOpen={Boolean(pendingDeleteGroupKey)} onClose={() => setPendingDeleteGroupKey('')} onConfirm={() => removeGroup(pendingDeleteGroupKey)} title="删除这个空分组？" message="该分组尚未保存的题目安排会一并丢弃。" confirmText="删除分组" danger /></>
}
