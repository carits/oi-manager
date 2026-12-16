'use client'

import { activityDuration } from '@/lib/activityTime'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { activityProblemLabel } from '@/features/activity-content'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Trash2, UserMinus, UserPlus } from 'lucide-react'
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

const solutionPolicyLabels: Record<'NEVER' | 'AFTER_STAGE' | 'ALWAYS', string> = {
  NEVER: '不开放',
  AFTER_STAGE: '阶段结束后开放',
  ALWAYS: '始终开放',
}

export function formatStageMemberSummary(
  confirmedCount: number,
  inviteCount: number,
  persisted: boolean,
): string {
  if (confirmedCount + inviteCount === 0) return '暂未添加学生'
  if (!persisted) {
    if (inviteCount > 0 && confirmedCount > 0) return `${confirmedCount} 人拟加入 · ${inviteCount} 人待邀请`
    if (inviteCount > 0) return `${inviteCount} 人待邀请`
    return `${confirmedCount} 人拟加入`
  }
  if (inviteCount > 0 && confirmedCount > 0) return `${confirmedCount} 人已加入 · ${inviteCount} 人待接受`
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
    activeStructureLocked = false, readOnly = false, persisted = false, persistedMemberIds = [], notice, validationMessage, validationGroupKey,
    readOnlyRosterLoading = false, onExpandReadOnlyRoster,
    onStageNameChange, onDurationChange, onVisibilityChange, onGroupsChange, onCatalogChange, onBlockedChange,
  } = props
  const toast = useToast()
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const [activeGroupKey, setActiveGroupKey] = useState(groups[0]?.clientKey || '')
  const [memberPanelOpen, setMemberPanelOpen] = useState(false)
  const [rosterQuery, setRosterQuery] = useState('')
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
    setRosterQuery('')
  }, [activeGroupKey])

  const activeGroup = groups.find(group => group.clientKey === activeGroupKey) || groups[0]
  const assignedGroupByUser = useMemo(
    () => new Map(groups.flatMap(group => group.members.map(member => [member.userId, group.clientKey] as const))),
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
  const displayedRosterMembers = filteredRosterMembers.slice(0, memberDisplayLimit)
  const displayedMembers = activeGroup?.members.slice(0, memberDisplayLimit) || []
  const activeConfirmedCount = activeGroup ? activeGroup.members.filter(member => member.action !== 'INVITE').length : 0
  const activeInviteCount = activeGroup ? activeGroup.members.length - activeConfirmedCount : 0
  const activeHasPending = activeInviteCount > 0
  const summary = useMemo(() => summarizeTrainingStage(groups), [groups])
  const hasCustomRule = visibility.problemIdVisible !== null || visibility.solutionReleasePolicy !== null || visibility.includeAdminInRanking !== null
  const durationHint = Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 10080
    ? (durationMinutes >= 60 ? `相当于 ${activityDuration(durationMinutes * 60)}（最长 7 天）` : '最长 7 天')
    : '请填写 1 至 10080 分钟（最长 7 天）'

  const inheritProblemSourceLabel = !readOnly && sessionDefaults
    ? `继承训练设置（${sessionDefaults.problemIdVisible ? '始终显示' : '阶段结束后显示'}）`
    : '继承训练设置'
  const inheritSolutionLabel = !readOnly && sessionDefaults
    ? `继承训练设置（${solutionPolicyLabels[sessionDefaults.solutionReleasePolicy]}）`
    : '继承训练设置'
  const inheritAdminRankingLabel = !readOnly && sessionDefaults
    ? `继承训练设置（${sessionDefaults.includeAdminInRanking ? '参与' : '不参与'}）`
    : '继承训练设置'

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

      <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
        <div><h3>阶段信息</h3></div>
        <div className={styles.compactGrid}>
          {readOnly
            ? <><div className={styles.readOnlyField}><span>阶段名称</span><strong>{stageName}</strong></div><div className={styles.readOnlyField}><span>训练时长</span><strong>{activityDuration(durationMinutes * 60)}</strong></div></>
            : <><label className={styles.field}>阶段名称<Input value={stageName} maxLength={200} onChange={event => onStageNameChange(event.target.value)} /></label><label className={styles.field}>训练时长（分钟）<Input disabled={activeStructureLocked} type="number" min={1} max={10080} value={durationMinutes} onChange={event => onDurationChange(Number(event.target.value))} /><small>{activeStructureLocked ? '阶段开始后请使用“延时”增加时长。' : durationHint}</small></label></>}
        </div>

        <details className={styles.rulesDetails}>
          <summary className={styles.rulesSummary}>
            <span>训练规则</span>
            <small>{hasCustomRule ? '已自定义规则' : '继承训练设置'}</small>
          </summary>
          <div className={styles.settingsGrid}>
            <label className={styles.field}>题目来源<Select disabled={readOnly} value={visibility.problemIdVisible === null ? 'inherit' : visibility.problemIdVisible ? 'always' : 'after'} onChange={event => onVisibilityChange({ ...visibility, problemIdVisible: event.target.value === 'inherit' ? null : event.target.value === 'always' })}><option value="inherit">{inheritProblemSourceLabel}</option><option value="always">始终显示</option><option value="after">阶段结束后显示</option></Select></label>
            <label className={styles.field}>题解开放<Select disabled={readOnly} value={visibility.solutionReleasePolicy === null ? 'inherit' : visibility.solutionReleasePolicy} onChange={event => onVisibilityChange({ ...visibility, solutionReleasePolicy: event.target.value === 'inherit' ? null : event.target.value as TrainingStageVisibility['solutionReleasePolicy'] })}><option value="inherit">{inheritSolutionLabel}</option><option value="NEVER">不开放</option><option value="AFTER_STAGE">阶段结束后开放</option><option value="ALWAYS">始终开放</option></Select></label>
            <label className={styles.field}>管理员参与排名<Select disabled={readOnly} value={visibility.includeAdminInRanking === null ? 'inherit' : visibility.includeAdminInRanking ? 'include' : 'exclude'} onChange={event => onVisibilityChange({ ...visibility, includeAdminInRanking: event.target.value === 'inherit' ? null : event.target.value === 'include' })}><option value="inherit">{inheritAdminRankingLabel}</option><option value="include">参与</option><option value="exclude">不参与</option></Select></label>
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
            onClick={() => { setActiveGroupKey(group.clientKey); setMemberPanelOpen(false) }}
          >{group.name || '未命名组'}（{group.members.length}）</Button>)}
        </div>}

        {activeGroup && <div className={styles.stageGroupEditor}>
          <div className={styles.compactGrid}>
            {readOnly
              ? <><div className={styles.readOnlyField}><span>分组名称</span><strong>{activeGroup.name}</strong></div><div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div></>
              : <><label className={styles.field}>分组名称<Input value={activeGroup.name} maxLength={100} onChange={event => updateActive({ name: event.target.value })} /></label>{activeStructureLocked ? <div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div> : <label className={styles.field}>赛制<Select value={activeGroup.format} onChange={event => updateActive({ format: event.target.value as TrainingStageFormat })}><option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option></Select></label>}</>}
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
              <strong>本组成员</strong>
              {activeGroup.members.length ? <div className={styles.memberChecklist}>{displayedMembers.map(member => <label className={styles.stageMemberSelection} key={member.userId}>
                <Input type="checkbox" aria-label={`选择${member.displayName}`} checked={selectedMemberIds.includes(String(member.userId))} onChange={event => setSelectedMemberIds(current => event.target.checked ? [...new Set([...current, String(member.userId)])] : current.filter(id => id !== String(member.userId)))} />
                <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
                <span className={styles.stagePersonText}><strong>{member.displayName}</strong><small>{member.username}{member.action === 'INVITE' ? (persisted ? ' · 待接受' : ' · 待邀请') : persisted && !persistedMemberIdSet.has(String(member.userId)) ? ' · 新增' : ''}</small></span>
              </label>)}</div> : <p className={styles.muted}>暂未添加学生。</p>}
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
        <div><dt>时长</dt><dd>{activityDuration(durationMinutes * 60)}</dd></div>
        <div><dt>学生</dt><dd>{formatStageMemberSummary(summary.confirmedCount, summary.inviteCount, persisted)}</dd></div>
        {groups.length === 1 && activeGroup
          ? <>
            <div><dt>赛制</dt><dd>{activeGroup.format}</dd></div>
            <div><dt>题目</dt><dd>{activeGroup.problemIds.length} 题</dd></div>
          </>
          : <>
            <div><dt>分组</dt><dd>{summary.groupCount} 组</dd></div>
            <div><dt>题目</dt><dd>{summary.distinctProblemCount} 题（去重）</dd></div>
          </>}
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
