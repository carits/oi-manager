'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Trash2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select } from '@/components/ui/FormControls'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import {
  addTrainingGroup,
  moveTrainingGroupParticipants,
  referencesForTrainingGroup,
  removeEmptyTrainingGroup,
  replaceTrainingGroupProblems,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
  type TrainingStageFormat,
} from '../model/trainingSetupState'
import styles from './TrainingEngine.module.css'

const ROSTER_RENDER_BATCH = 100

type Props = {
  stageName: string
  durationMinutes: number
  groups: CreateTrainingGroup[]
  catalog: TrainingProblemCatalog
  candidates: TrainingSetupParticipant[]
  blockedByGroup: Record<string, boolean>
  activeStructureLocked?: boolean
  onStageNameChange: (value: string) => void
  onDurationChange: (value: number) => void
  onGroupsChange: (groups: CreateTrainingGroup[]) => void
  onCatalogChange: (catalog: TrainingProblemCatalog) => void
  onBlockedChange: (groupKey: string, blocked: boolean) => void
}

function Avatar({ participant }: { participant: TrainingSetupParticipant }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [participant.avatar])
  return participant.avatar && !failed
    ? <img className={styles.stageMemberAvatar} src={participant.avatar} alt="" onError={() => setFailed(true)} />
    : <span className={styles.stageMemberAvatarFallback} aria-hidden="true">{participant.displayName.slice(0, 1).toUpperCase()}</span>
}

export function TrainingStageEditor(props: Props) {
  const {
    stageName, durationMinutes, groups, catalog, candidates, blockedByGroup, activeStructureLocked = false,
    onStageNameChange, onDurationChange, onGroupsChange, onCatalogChange, onBlockedChange,
  } = props
  const [activeGroupKey, setActiveGroupKey] = useState(groups[0]?.clientKey || '')
  const [memberPanelOpen, setMemberPanelOpen] = useState(false)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [moveDestinationKey, setMoveDestinationKey] = useState('')
  const [memberDisplayLimit, setMemberDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [candidateDisplayLimit, setCandidateDisplayLimit] = useState(ROSTER_RENDER_BATCH)

  useEffect(() => {
    setMemberDisplayLimit(ROSTER_RENDER_BATCH)
    setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
  }, [activeGroupKey])

  const activeGroup = groups.find(group => group.clientKey === activeGroupKey) || groups[0]
  const assignedGroupByUser = useMemo(() => new Map(groups.flatMap(group => group.members.map(member => [member.userId, group.clientKey] as const))), [groups])
  const candidateById = useMemo(() => new Map([...groups.flatMap(group => group.members), ...candidates].map(item => [item.userId, item])), [candidates, groups])
  const displayedMembers = activeGroup?.members.slice(0, memberDisplayLimit) || []
  const displayedCandidates = candidates.slice(0, candidateDisplayLimit)

  const replaceProblems = useCallback((references: SelectedProblemReference[]) => {
    if (!activeGroup) return { acceptedIds: [] }
    const next = replaceTrainingGroupProblems(groups, catalog, activeGroup.clientKey, references)
    onGroupsChange(next.groups)
    onCatalogChange(next.catalog)
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }, [activeGroup, catalog, groups, onCatalogChange, onGroupsChange])

  const updateActive = (patch: Partial<CreateTrainingGroup>) => {
    if (!activeGroup) return
    onGroupsChange(groups.map(group => group.clientKey === activeGroup.clientKey ? { ...group, ...patch } : group))
  }

  const addGroup = () => {
    const next = addTrainingGroup(groups, activeGroup?.clientKey)
    const created = next[next.length - 1]
    onGroupsChange(next)
    setActiveGroupKey(created.clientKey)
    setMemberPanelOpen(true)
  }

  const deleteActiveGroup = () => {
    if (!activeGroup || activeGroup.members.length) return
    const next = removeEmptyTrainingGroup(groups, activeGroup.clientKey)
    onGroupsChange(next)
    setActiveGroupKey(next[0]?.clientKey || '')
    setMemberPanelOpen(false)
  }

  const addOrMoveCandidate = (userId: string) => {
    if (!activeGroup) return
    const participant = candidateById.get(userId)
    if (!participant) return
    const without = groups.map(group => ({ ...group, members: group.members.filter(member => member.userId !== userId) }))
    onGroupsChange(without.map(group => group.clientKey === activeGroup.clientKey ? { ...group, members: [...group.members, participant] } : group))
  }

  const moveSelected = () => {
    if (!selectedMemberIds.length || !moveDestinationKey) return
    onGroupsChange(moveTrainingGroupParticipants(groups, selectedMemberIds, moveDestinationKey))
    setSelectedMemberIds([])
  }

  if (!activeGroup) return <section className={styles.setupSection}>
    <div><h3>阶段设置</h3><p>先选择至少一名学生，再设置阶段分组。</p></div>
  </section>

  return <div className={styles.stageEditor}>
    <section className={styles.setupSection}>
      <div><h3>阶段</h3><p>阶段按明确时长运行，到时由服务端自动结束。</p></div>
      <div className={styles.compactGrid}>
        <label className={styles.field}>阶段名称<Input value={stageName} maxLength={200} onChange={event => onStageNameChange(event.target.value)} /></label>
        <label className={styles.field}>时长（分钟）<Input disabled={activeStructureLocked} type="number" min={1} max={10080} value={durationMinutes} onChange={event => onDurationChange(Number(event.target.value))} />{activeStructureLocked && <small>阶段开始后请使用“延时”增加时长。</small>}</label>
      </div>
    </section>

    <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
      <div className={styles.sectionHeadingWithAction}>
        <div><h3>分组、学生与赛制</h3><p>每名学生在本阶段只属于一个组；邀请未接受前不计入正式人数。</p></div>
        <Button type="button" variant="secondary" size="sm" icon={<Plus size={15} />} onClick={addGroup}>添加分组</Button>
      </div>
      {groups.length > 1 && <div className={styles.problemGroupTabs} role="tablist" aria-label="阶段分组">
        {groups.map(group => <Button
          key={group.clientKey}
          type="button"
          role="tab"
          size="sm"
          variant={group.clientKey === activeGroup.clientKey ? 'primary' : 'secondary'}
          aria-selected={group.clientKey === activeGroup.clientKey}
          onClick={() => { setActiveGroupKey(group.clientKey); setMemberPanelOpen(false); setSelectedMemberIds([]) }}
        >{group.name || '未命名组'} · {group.members.filter(member => member.action !== 'INVITE').length}人 · {group.format}</Button>)}
      </div>}

      <div className={styles.stageGroupEditor}>
        <div className={styles.compactGrid}>
          <label className={styles.field}>组名<Input value={activeGroup.name} maxLength={100} onChange={event => updateActive({ name: event.target.value })} /></label>
          <label className={styles.field}>赛制<Select disabled={activeStructureLocked && Boolean(activeGroup.id)} value={activeGroup.format} onChange={event => updateActive({ format: event.target.value as TrainingStageFormat })}>
            <option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option>
          </Select></label>
        </div>

        <div className={styles.stageMemberHeader}>
          <strong>成员</strong>
          <span>{activeGroup.members.filter(member => member.action !== 'INVITE').length} 人已加入 · {activeGroup.members.filter(member => member.action === 'INVITE').length} 人待接受</span>
          <Button type="button" size="sm" variant="ghost" icon={<UserPlus size={15} />} onClick={() => setMemberPanelOpen(value => !value)}>{memberPanelOpen ? '收起' : '添加或调整'}</Button>
          <Button type="button" size="sm" variant="ghost" aria-label={'删除' + activeGroup.name} title={activeGroup.members.length ? '请先移动组内学生' : '删除空组'} disabled={Boolean(activeGroup.members.length)} onClick={deleteActiveGroup}><Trash2 size={16} /></Button>
        </div>

        <div className={styles.stageMemberList}>
          {displayedMembers.map(member => <div className={styles.stageMemberChip} key={member.userId}>
            <Avatar participant={member} />
            <span><strong>{member.displayName}</strong><small>@{member.username}{member.action === 'INVITE' ? ' · 等待接受' : ''}</small></span>
          </div>)}
          {activeGroup.members.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {activeGroup.members.length - memberDisplayLimit} 人）</Button>}
        </div>

        {memberPanelOpen && <div className={styles.memberMovePanel}>
          <div className={styles.stageCandidateList}>
            {displayedCandidates.map(candidate => {
              const assignedKey = assignedGroupByUser.get(candidate.userId)
              const assignedName = groups.find(group => group.clientKey === assignedKey)?.name
              return <div className={styles.stageCandidateRow} key={candidate.userId}>
                <Avatar participant={candidate} />
                <span><strong>{candidate.displayName}</strong><small>@{candidate.username}{assignedName ? ' · 当前在' + assignedName : ''}{candidate.action === 'INVITE' ? ' · 需接受邀请' : ''}</small></span>
                <Button type="button" size="sm" variant={assignedKey === activeGroup.clientKey ? 'secondary' : 'outline'} disabled={assignedKey === activeGroup.clientKey} onClick={() => addOrMoveCandidate(candidate.userId)}>{assignedKey ? '移入本组' : '加入本组'}</Button>
              </div>
            })}
            {candidates.length > candidateDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setCandidateDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多学生（剩余 {candidates.length - candidateDisplayLimit} 人）</Button>}
          </div>
          {activeGroup.members.length > 0 && groups.length > 1 && <div className={styles.stageBatchMove}>
            <div>{displayedMembers.map(member => <Checkbox key={member.userId} label={member.displayName} checked={selectedMemberIds.includes(member.userId)} onChange={event => setSelectedMemberIds(current => event.target.checked ? [...current, member.userId] : current.filter(id => id !== member.userId))} />)}</div>
            <label className={styles.field}>移动到<Select value={moveDestinationKey} onChange={event => setMoveDestinationKey(event.target.value)}><option value="">选择目标组</option>{groups.filter(group => group.clientKey !== activeGroup.clientKey).map(group => <option key={group.clientKey} value={group.clientKey}>{group.name}</option>)}</Select></label>
            <Button type="button" disabled={!selectedMemberIds.length || !moveDestinationKey} onClick={moveSelected}>移动所选学生</Button>
          </div>}
        </div>}
      </div>
    </section>

    <section className={styles.setupSection}>
      <div><h3>题目</h3><p>当前编辑“{activeGroup.name}”；切换分组不会丢失尚未完成的输入。</p></div>
      <div role="tabpanel" aria-label={activeGroup.name + '题目'}>
        <ProblemListEditor
          references={referencesForTrainingGroup(activeGroup, catalog)}
          onReplace={replaceProblems}
          contextKey={'training-stage:' + activeGroup.clientKey}
          aliasLabel="别名"
          dataRequirement="training"
          onBlockingChange={blocked => onBlockedChange(activeGroup.clientKey, blocked)}
          emptyText={'还没有为“' + activeGroup.name + '”添加题目'}
        />
      </div>
      {blockedByGroup[activeGroup.clientKey] && <p className={styles.validationError}>请完成当前组中尚未解析的题目。</p>}
    </section>
  </div>
}
