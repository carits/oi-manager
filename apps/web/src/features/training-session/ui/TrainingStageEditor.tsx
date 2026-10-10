'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Search, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { UserAvatar } from '@/components/user/UserAvatar'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Input, Select } from '@/components/ui/FormControls'
import { useToast } from '@/components/ui/Toast'
import { ProblemListEditor, ProblemReferenceLink, type SelectedProblemReference } from '@/features/problem-selection'
import { listTrainingParticipantCandidates } from '../api/trainingSessionApi'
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
} from '../model/trainingSetupState'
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
  onGroupsChange: (groups: CreateTrainingGroup[]) => void
  onCatalogChange: (catalog: TrainingProblemCatalog) => void
  onBlockedChange: (groupKey: string, blocked: boolean) => void
}

export function TrainingStageEditor(props: Props) {
  const {
    stageName, durationMinutes, groups, catalog, blockedByGroup, candidateScope, teams = [],
    activeStructureLocked = false, readOnly = false, persisted = false, persistedMemberIds = [], notice, validationMessage, validationGroupKey,
    onStageNameChange, onDurationChange, onGroupsChange, onCatalogChange, onBlockedChange,
  } = props
  const toast = useToast()
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const mounted = useRef(true)
  const searchRequestVersion = useRef(0)
  const teamRequestVersions = useRef<Record<string, number>>({})
  const [activeGroupKey, setActiveGroupKey] = useState(groups[0]?.clientKey || '')
  const [memberPanelOpen, setMemberPanelOpen] = useState(false)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [moveDestinationKey, setMoveDestinationKey] = useState('')
  const [query, setQuery] = useState('')
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([])
  const [candidates, setCandidates] = useState<TrainingSetupParticipant[]>([])
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [loadingTeamIds, setLoadingTeamIds] = useState<string[]>([])
  const [memberDisplayLimit, setMemberDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [candidateDisplayLimit, setCandidateDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [pendingDeleteGroupKey, setPendingDeleteGroupKey] = useState('')
  const candidateScopeReady = Boolean(candidateScope.organizationId || candidateScope.fixedTeamId)
  const persistedMemberIdSet = useMemo(() => new Set(persistedMemberIds), [persistedMemberIds])

  useEffect(() => () => {
    mounted.current = false
    searchRequestVersion.current++
    teamRequestVersions.current = {}
  }, [])

  useEffect(() => {
    if (!groups.some(group => group.clientKey === activeGroupKey)) setActiveGroupKey(groups[0]?.clientKey || '')
  }, [activeGroupKey, groups])

  useEffect(() => {
    if (validationGroupKey && groups.some(group => group.clientKey === validationGroupKey)) setActiveGroupKey(validationGroupKey)
  }, [groups, validationGroupKey])

  useEffect(() => {
    setMemberDisplayLimit(ROSTER_RENDER_BATCH)
    setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
    setSelectedMemberIds([])
    setMoveDestinationKey('')
  }, [activeGroupKey])

  useEffect(() => {
    if (readOnly || !memberPanelOpen || !candidateScopeReady || !query.trim()) {
      searchRequestVersion.current++
      setLoadingCandidates(false)
      setCandidates([])
      return
    }
    const version = ++searchRequestVersion.current
    setLoadingCandidates(true)
    const timer = window.setTimeout(() => {
      void listTrainingParticipantCandidates({
        sessionId: candidateScope.sessionId,
        organizationId: candidateScope.organizationId,
        teamId: candidateScope.organizationId ? undefined : candidateScope.fixedTeamId || selectedTeamIds[0],
        teamIds: candidateScope.organizationId && selectedTeamIds.length ? selectedTeamIds : undefined,
        query: query.trim(),
      }).then(response => {
        if (!mounted.current || searchRequestVersion.current !== version) return
        setLoadingCandidates(false)
        if (!response.ok) {
          setCandidates([])
          toast.error(response.error.userMessage || '无法读取可参加学生')
          return
        }
        setCandidates(response.data.items as TrainingSetupParticipant[])
        setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
      })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [candidateScope.fixedTeamId, candidateScope.organizationId, candidateScope.sessionId, candidateScopeReady, memberPanelOpen, query, readOnly, selectedTeamIds, toast])

  const activeGroup = groups.find(group => group.clientKey === activeGroupKey) || groups[0]
  const assignedGroupByUser = useMemo(
    () => new Map(groups.flatMap(group => group.members.map(member => [member.userId, group.clientKey] as const))),
    [groups],
  )
  const displayedMembers = activeGroup?.members.slice(0, memberDisplayLimit) || []
  const displayedCandidates = candidates.slice(0, candidateDisplayLimit)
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

  const addTeamToCurrentGroup = async (team: TrainingStageTeam) => {
    if (!activeGroup || readOnly || loadingTeamIds.includes(team.id)) return
    const targetKey = activeGroup.clientKey
    const version = (teamRequestVersions.current[team.id] || 0) + 1
    teamRequestVersions.current[team.id] = version
    setLoadingTeamIds(current => [...new Set([...current, team.id])])
    const response = await listTrainingParticipantCandidates({
      sessionId: candidateScope.sessionId,
      organizationId: candidateScope.organizationId,
      teamId: candidateScope.organizationId ? undefined : candidateScope.fixedTeamId || team.id,
      teamIds: candidateScope.organizationId ? [team.id] : undefined,
    })
    if (!mounted.current || teamRequestVersions.current[team.id] !== version) return
    setLoadingTeamIds(current => current.filter(id => id !== team.id))
    if (!groupsRef.current.some(group => group.clientKey === targetKey)) return
    if (!response.ok) {
      toast.error(response.error.userMessage || '无法读取团队成员')
      return
    }
    const participants = response.data.items as TrainingSetupParticipant[]
    if (!participants.length) {
      toast.error(`“${team.name}”中没有可加入的学生`)
      return
    }
    const result = addTrainingParticipants(groupsRef.current, targetKey, participants)
    commitGroups(result.groups)
    const details = [
      result.alreadyInTarget ? `${result.alreadyInTarget} 人已在本组` : '',
      result.alreadyInOtherGroups ? `${result.alreadyInOtherGroups} 人已在其他组，未移动` : '',
    ].filter(Boolean).join('，')
    toast.success(`已加入 ${result.added} 人${details ? `；${details}` : ''}`)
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
            ? <><div className={styles.readOnlyField}><span>阶段名称</span><strong>{stageName}</strong></div><div className={styles.readOnlyField}><span>时长</span><strong>{durationMinutes} 分钟</strong></div></>
            : <><label className={styles.field}>阶段名称<Input value={stageName} maxLength={200} onChange={event => onStageNameChange(event.target.value)} /></label><label className={styles.field}>时长（分钟）<Input disabled={activeStructureLocked} type="number" min={1} max={10080} value={durationMinutes} onChange={event => onDurationChange(Number(event.target.value))} />{activeStructureLocked && <small>阶段开始后请使用“延时”增加时长。</small>}</label></>}
        </div>
      </section>

      <section className={styles.setupSection + ' ' + styles.groupSetupSection}>
        <div className={styles.sectionHeadingWithAction}>
          <div><h3>分组、学生与赛制</h3><p>每名学生在本阶段只属于一个组。</p></div>
          {!readOnly && <Button type="button" variant="secondary" size="sm" icon={<Plus size={15} />} disabled={groups.length >= 50} title={groups.length >= 50 ? '每个阶段最多设置 50 个分组' : undefined} onClick={addGroup}>添加分组</Button>}
        </div>
        <div className={styles.problemGroupTabs} role="tablist" aria-label="阶段分组">
          {groups.map(group => <Button
            key={group.clientKey}
            type="button"
            role="tab"
            size="sm"
            variant={group.clientKey === activeGroup?.clientKey ? 'primary' : 'secondary'}
            aria-selected={group.clientKey === activeGroup?.clientKey}
            onClick={() => { setActiveGroupKey(group.clientKey); setMemberPanelOpen(false) }}
          >{group.name || '未命名组'} · {group.members.length}人 · {group.format} · {group.problemIds.length}题</Button>)}
        </div>

        {activeGroup && <div className={styles.stageGroupEditor}>
          <div className={styles.compactGrid}>
            {readOnly
              ? <><div className={styles.readOnlyField}><span>组名</span><strong>{activeGroup.name}</strong></div><div className={styles.readOnlyField}><span>赛制</span><strong>{activeGroup.format}</strong></div></>
              : <><label className={styles.field}>组名<Input value={activeGroup.name} maxLength={100} onChange={event => updateActive({ name: event.target.value })} /></label><label className={styles.field}>赛制<Select disabled={activeStructureLocked && Boolean(activeGroup.id)} value={activeGroup.format} onChange={event => updateActive({ format: event.target.value as TrainingStageFormat })}><option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option></Select></label></>}
          </div>

          <div className={styles.stageMemberHeader}>
            <strong>{activeGroup.name}学生</strong>
            <span>{persisted
              ? `${activeGroup.members.filter(member => persistedMemberIdSet.has(String(member.userId))).length} 人已安排 · ${activeGroup.members.filter(member => !persistedMemberIdSet.has(String(member.userId))).length} 人本次新增`
              : `${activeGroup.members.filter(member => member.action !== 'INVITE').length} 人拟加入 · ${activeGroup.members.filter(member => member.action === 'INVITE').length} 人保存后邀请`}</span>
            {!readOnly && <Button type="button" size="sm" variant="ghost" icon={<UserPlus size={15} />} onClick={() => setMemberPanelOpen(value => !value)}>{memberPanelOpen ? '收起管理' : '管理学生'}</Button>}
            {!readOnly && <Button type="button" size="sm" variant="ghost" aria-label={'删除' + activeGroup.name} title={groups.length === 1 ? '至少保留一个分组' : activeGroup.members.length ? '请先移动或移除组内学生' : '删除空组'} disabled={groups.length === 1 || Boolean(activeGroup.members.length)} onClick={deleteActiveGroup}><Trash2 size={16} /></Button>}
          </div>

          {!memberPanelOpen && <div className={styles.stageMemberList}>
            {displayedMembers.map(member => <div className={styles.stageMemberChip} key={member.userId}>
              <UserAvatar className={styles.stagePersonAvatar} avatar={member.avatar} username={member.username} name={member.displayName} size="sm" decorative />
              <span className={styles.stagePersonText}><strong>{member.displayName}</strong><small>@{member.username}{member.action === 'INVITE' ? ' · 保存后邀请' : ''}</small></span>
            </div>)}
            {!activeGroup.members.length && <p className={styles.muted}>本组还没有学生。</p>}
            {activeGroup.members.length > memberDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setMemberDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多成员（剩余 {activeGroup.members.length - memberDisplayLimit} 人）</Button>}
          </div>}

          {memberPanelOpen && !readOnly && <div className={styles.stageStudentManager}>
            {teams.length > 0 && <div className={styles.trainingAudienceBlock}>
              <strong>按团队添加学生</strong>
              <div className={styles.trainingAudienceList}>{teams.map(team => {
                const filtered = selectedTeamIds.includes(team.id)
                const loading = loadingTeamIds.includes(team.id)
                const toggleFilter = () => setSelectedTeamIds(current => filtered
                  ? current.filter(id => id !== team.id)
                  : candidateScope.organizationId ? [...new Set([...current, team.id])] : [team.id])
                return <div className={styles.trainingTeamRow} key={team.id}>
                  <Button type="button" variant="text" className={styles.trainingAudienceRow} disabled={loading} onClick={() => void addTeamToCurrentGroup(team)}>
                    <UserAvatar className={styles.stagePersonAvatar} avatar={team.avatar} name={team.name} size="sm" decorative />
                    <span className={styles.trainingAudienceText}><strong>{team.name}</strong><small>{team._count?.members ?? 0} 名成员</small></span>
                    <span>{loading ? '正在加入…' : `加入${activeGroup.name}`}</span>
                  </Button>
                  <Button type="button" size="sm" variant={filtered ? 'primary' : 'ghost'} aria-pressed={filtered} onClick={toggleFilter}>{filtered ? '已筛选' : '筛选'}</Button>
                </div>
              })}</div>
              <p className={styles.muted}>点击团队卡片会把团队成员加入当前组；“筛选”只限制下方学生搜索范围。</p>
            </div>}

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

            <label className={styles.field}>搜索学生<div className={styles.searchField}><Search size={16} /><Input value={query} disabled={!candidateScopeReady} placeholder={candidateScopeReady ? '输入姓名或用户名' : '请先选择训练团队'} maxLength={100} onChange={event => setQuery(event.target.value)} /></div></label>
            <div className={styles.stageCandidateList}>
              {!candidateScopeReady ? <p className={styles.muted}>请先选择训练团队，再添加学生。</p>
                : !query.trim() ? <p className={styles.muted}>输入姓名或用户名后显示匹配学生。</p>
                : loadingCandidates ? <p className={styles.muted}>正在搜索学生…</p>
                  : displayedCandidates.length ? displayedCandidates.map(candidate => {
                    const assignedKey = assignedGroupByUser.get(candidate.userId)
                    const assignedName = groups.find(group => group.clientKey === assignedKey)?.name
                    const inTarget = assignedKey === activeGroup.clientKey
                    return <div className={styles.stageCandidateRow} key={candidate.userId}>
                      <UserAvatar className={styles.stagePersonAvatar} avatar={candidate.avatar} username={candidate.username} name={candidate.displayName} size="sm" decorative />
                      <span className={styles.stagePersonText}><strong>{candidate.displayName}</strong><small>@{candidate.username}{assignedName ? ` · 当前在${assignedName}` : candidate.action === 'INVITE' ? ' · 保存后发送邀请' : ' · 可直接加入'}</small></span>
                      <Button type="button" size="sm" variant={inTarget ? 'secondary' : 'outline'} disabled={inTarget} onClick={() => addOrMoveCandidate(candidate)}>{inTarget ? '已在本组' : assignedKey ? '移入本组' : candidate.action === 'INVITE' ? '邀请加入本组' : '加入本组'}</Button>
                    </div>
                  }) : <p className={styles.muted}>没有匹配的学生。</p>}
              {!loadingCandidates && candidates.length > candidateDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setCandidateDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多学生（剩余 {candidates.length - candidateDisplayLimit} 人）</Button>}
            </div>
          </div>}
        </div>}
      </section>

      {activeGroup && <section className={styles.setupSection + ' ' + styles.problemSetupSection}>
        <div><h3>{activeGroup.name}题目</h3><p>题序和别名只属于当前分组，切换分组不会覆盖其他组。</p></div>
        {readOnly ? <div role="tabpanel" aria-label={activeGroup.name + '题目'} className={styles.stageReadOnlyProblems}>
          {referencesForTrainingGroup(activeGroup, catalog).map((reference, index) => <div key={reference.problem.id}><span>{index + 1}</span><span className={styles.stageReadOnlyProblemContent}>{reference.alias ? <><strong>{reference.alias}</strong><ProblemReferenceLink problem={reference.problem} showIdentity={false} /></> : <ProblemReferenceLink problem={reference.problem} showIdentity={false} />}</span></div>)}
          {!activeGroup.problemIds.length && <p className={styles.muted}>本组没有保存的题目。</p>}
        </div> : groups.map(group => <div key={group.clientKey} role="tabpanel" aria-label={group.name + '题目'} hidden={group.clientKey !== activeGroup.clientKey}>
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
        <div><dt>阶段</dt><dd>{stageName || '未命名'} · {durationMinutes || 0} 分钟</dd></div>
        <div><dt>分组</dt><dd>{summary.groupCount} 组</dd></div>
        <div><dt>题目</dt><dd>{summary.distinctProblemCount} 道不同题目</dd></div>
      </dl>
      <div className={styles.stageSummaryGroups}>{groups.map(group => <Button type="button" variant="text" key={group.clientKey} onClick={() => setActiveGroupKey(group.clientKey)}><strong>{group.name || '未命名组'}</strong><span>{group.members.filter(member => member.action !== 'INVITE').length} 人{group.members.some(member => member.action === 'INVITE') ? `，${group.members.filter(member => member.action === 'INVITE').length} 人${persisted ? '待接受' : '保存后邀请'}` : ''} · {group.format} · {group.problemIds.length} 题</span></Button>)}</div>
      {validationMessage && <p className={styles.validationError}>{validationMessage}</p>}
    </aside>
  </div><ConfirmDialog isOpen={Boolean(pendingDeleteGroupKey)} onClose={() => setPendingDeleteGroupKey('')} onConfirm={() => removeGroup(pendingDeleteGroupKey)} title="删除这个空分组？" message="该分组尚未保存的题目安排会一并丢弃。" confirmText="删除分组" danger /></>
}
