'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus, Trash2, UsersRound } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/features/auth'
import { StudentPicker } from '@/features/organization-account'
import { ProblemListEditor, type SelectedProblemReference } from '@/features/problem-selection'
import { createTrainingSession, previewTrainingParticipants } from '../api/trainingSessionApi'
import {
  addTrainingGroup,
  buildTrainingGroupPayload,
  initialTrainingGroups,
  moveTrainingGroupParticipants,
  reconcileTrainingGroupParticipants,
  referencesForTrainingGroup,
  removeEmptyTrainingGroup,
  replaceTrainingGroupProblems,
  validateTrainingGroups,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
} from '../model/trainingSetupState'
import styles from './TrainingEngine.module.css'

type ParticipantTarget = 'team' | 'organization_students' | 'custom_students'
type SubmitAction = 'ready' | 'start'
type SessionType = 'OI' | 'IOI' | 'ACM'

type ParticipantPreview = {
  participantCount: number
  targetName: string
  participants: TrainingSetupParticipant[]
}

type SetupModel = {
  groups: CreateTrainingGroup[]
  catalog: TrainingProblemCatalog
}

export type TrainingSetupTeam = { id: string; name: string }

type Props = {
  isOpen: boolean
  organizationId?: string
  fixedTeamId?: string
  teams: TrainingSetupTeam[]
  onClose: () => void
  onPublished: () => void | Promise<void>
}

function GroupProblemEditor({
  group,
  catalog,
  active,
  onReplace,
  onBlocked,
}: {
  group: CreateTrainingGroup
  catalog: TrainingProblemCatalog
  active: boolean
  onReplace: (groupKey: string, references: SelectedProblemReference[]) => void
  onBlocked: (groupKey: string, blocked: boolean) => void
}) {
  const replace = useCallback((references: SelectedProblemReference[]) => {
    onReplace(group.clientKey, references)
    return { acceptedIds: references.map(reference => reference.problem.id) }
  }, [group.clientKey, onReplace])
  const setBlocked = useCallback((blocked: boolean) => onBlocked(group.clientKey, blocked), [group.clientKey, onBlocked])
  return <div role="tabpanel" hidden={!active} aria-label={`${group.name}第一轮题目`}>
    <ProblemListEditor
      references={referencesForTrainingGroup(group, catalog)}
      onReplace={replace}
      contextKey={`training-create:${group.clientKey}`}
      aliasLabel="别名"
      dataRequirement="training"
      onBlockingChange={setBlocked}
      emptyText={`还没有为“${group.name}”添加题目`}
    />
  </div>
}

export function TrainingSetupDialog({ isOpen, organizationId, fixedTeamId, teams, onClose, onPublished }: Props) {
  const router = useRouter()
  const toast = useToast()
  const { user } = useAuth()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [sessionType, setSessionType] = useState<SessionType>('OI')
  const [durationMinutes, setDurationMinutes] = useState(120)
  const [selectedTeamId, setSelectedTeamId] = useState(fixedTeamId || teams[0]?.id || '')
  const [participantTarget, setParticipantTarget] = useState<ParticipantTarget>('team')
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([])
  const [participantPreview, setParticipantPreview] = useState<ParticipantPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [schoolWideConfirmed, setSchoolWideConfirmed] = useState(false)
  const [setup, setSetup] = useState<SetupModel>({ groups: [], catalog: {} })
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [activeProblemGroupKey, setActiveProblemGroupKey] = useState('')
  const [memberEditorGroupKey, setMemberEditorGroupKey] = useState('')
  const [selectedMoveUserIds, setSelectedMoveUserIds] = useState<string[]>([])
  const [moveDestinationKey, setMoveDestinationKey] = useState('')
  const [submitting, setSubmitting] = useState<SubmitAction>()
  const lastRosterScope = useRef<string | null>(null)

  const groups = setup.groups
  const problemCatalog = setup.catalog
  const targetTeamId = fixedTeamId || selectedTeamId
  const useTeamScope = !organizationId || participantTarget === 'team'
  const scopeReady = useTeamScope
    ? Boolean(targetTeamId)
    : participantTarget === 'custom_students'
      ? selectedStudentIds.length > 0
      : user?.organizationRole === 'school_principal'
  const rosterScopeKey = JSON.stringify([organizationId || 'personal', participantTarget, useTeamScope ? targetTeamId : 'organization'])
  const participantIds = useMemo(() => participantPreview?.participants.map(item => item.userId) || [], [participantPreview])
  const participantById = useMemo(() => new Map((participantPreview?.participants || []).map(item => [item.userId, item])), [participantPreview])
  const groupError = useMemo(() => validateTrainingGroups(groups, participantIds, blockedByGroup), [blockedByGroup, groups, participantIds])
  const creationPayload = useMemo(() => buildTrainingGroupPayload(groups, problemCatalog), [groups, problemCatalog])
  const activeGroups = groups.filter(group => group.userIds.length > 0)
  const canCreate = Boolean(
    title.trim()
    && scopeReady
    && participantPreview?.participantCount
    && !groupError
    && durationMinutes >= 5
    && (participantTarget !== 'organization_students' || schoolWideConfirmed),
  )

  const reset = () => {
    setTitle('')
    setDescription('')
    setSessionType('OI')
    setDurationMinutes(120)
    setSelectedTeamId(fixedTeamId || teams[0]?.id || '')
    setParticipantTarget('team')
    setSelectedStudentIds([])
    setParticipantPreview(null)
    setSchoolWideConfirmed(false)
    setSetup({ groups: [], catalog: {} })
    setBlockedByGroup({})
    setActiveProblemGroupKey('')
    setMemberEditorGroupKey('')
    setSelectedMoveUserIds([])
    setMoveDestinationKey('')
    setSubmitting(undefined)
    lastRosterScope.current = null
  }

  const close = () => {
    if (submitting) return
    reset()
    onClose()
  }

  useEffect(() => {
    if (!fixedTeamId && !selectedTeamId && teams[0]?.id) setSelectedTeamId(teams[0].id)
  }, [fixedTeamId, selectedTeamId, teams])

  useEffect(() => {
    if (!isOpen || !scopeReady) {
      setParticipantPreview(null)
      setPreviewLoading(false)
      setSetup({ groups: [], catalog: {} })
      setBlockedByGroup({})
      setActiveProblemGroupKey('')
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    const timer = window.setTimeout(() => {
      void previewTrainingParticipants({
        organizationId: useTeamScope ? undefined : organizationId,
        teamId: useTeamScope ? targetTeamId : undefined,
        participantTarget,
        participantUserIds: participantTarget === 'custom_students' ? selectedStudentIds : undefined,
      }).then(response => {
        if (cancelled) return
        setPreviewLoading(false)
        if (!response.ok) {
          setParticipantPreview(null)
          setSetup({ groups: [], catalog: {} })
          setBlockedByGroup({})
          setActiveProblemGroupKey('')
          toast.error(response.error.userMessage || '无法确认训练对象')
          return
        }
        const preview = response.data as ParticipantPreview
        const nextParticipantIds = preview.participants.map(item => item.userId)
        const scopeChanged = lastRosterScope.current !== rosterScopeKey
        if (scopeChanged) {
          if (lastRosterScope.current) toast.info('训练对象已更换，分组已重新生成')
          const nextGroups = initialTrainingGroups(nextParticipantIds)
          setSetup({ groups: nextGroups, catalog: {} })
          setBlockedByGroup({})
          setActiveProblemGroupKey(nextGroups[0]?.clientKey || '')
          setMemberEditorGroupKey('')
          setSelectedMoveUserIds([])
          setMoveDestinationKey('')
          lastRosterScope.current = rosterScopeKey
        } else {
          setSetup(current => ({ ...current, groups: reconcileTrainingGroupParticipants(current.groups, nextParticipantIds) }))
        }
        setParticipantPreview(preview)
      })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [isOpen, organizationId, participantTarget, rosterScopeKey, scopeReady, selectedStudentIds, targetTeamId, toast, useTeamScope])

  useEffect(() => {
    if (groups.length && !groups.some(group => group.clientKey === activeProblemGroupKey)) setActiveProblemGroupKey(groups[0].clientKey)
  }, [activeProblemGroupKey, groups])

  const replaceProblems = useCallback((groupKey: string, references: SelectedProblemReference[]) => {
    setSetup(current => replaceTrainingGroupProblems(current.groups, current.catalog, groupKey, references))
  }, [])

  const setGroupBlocked = useCallback((groupKey: string, blocked: boolean) => {
    setBlockedByGroup(current => current[groupKey] === blocked ? current : { ...current, [groupKey]: blocked })
  }, [])

  const create = async (action: SubmitAction) => {
    if (!canCreate || submitting) return
    setSubmitting(action)
    const response = await createTrainingSession({
      title: title.trim(),
      description: description.trim() || null,
      organizationId: useTeamScope ? undefined : organizationId,
      teamId: useTeamScope ? targetTeamId : undefined,
      participantTarget,
      participantUserIds: participantTarget === 'custom_students' ? selectedStudentIds : undefined,
      scheduledStartAt: null,
      sessionType,
      totalDurationSeconds: durationMinutes * 60,
      startImmediately: action === 'start',
      ...creationPayload,
    })
    setSubmitting(undefined)
    if (!response.ok) {
      toast.error(response.error.userMessage || '创建训练失败')
      return
    }
    const sessionPath = `${organizationId ? `/org/${organizationId}` : '/personal'}/training-sessions/${response.data.id}`
    toast.success(action === 'start' ? '训练已创建并开始' : '训练已创建，等待开始')
    reset()
    onClose()
    await onPublished()
    router.push(sessionPath)
  }

  const addGroup = () => {
    const nextGroups = addTrainingGroup(groups)
    const added = nextGroups[nextGroups.length - 1]
    setSetup(current => ({ ...current, groups: nextGroups }))
    setActiveProblemGroupKey(added.clientKey)
  }

  const deleteGroup = (group: CreateTrainingGroup) => {
    if (group.userIds.length) {
      toast.error('请先把组内学生移动到其他组')
      return
    }
    setSetup(current => {
      const nextGroups = removeEmptyTrainingGroup(current.groups, group.clientKey)
      const retained = new Set(nextGroups.flatMap(item => item.problemIds))
      return {
        groups: nextGroups,
        catalog: Object.fromEntries(Object.entries(current.catalog).filter(([problemId]) => retained.has(problemId))),
      }
    })
    setBlockedByGroup(current => {
      const next = { ...current }
      delete next[group.clientKey]
      return next
    })
    setMemberEditorGroupKey('')
  }

  const openMemberEditor = (group: CreateTrainingGroup) => {
    const destinations = groups.filter(item => item.clientKey !== group.clientKey)
    setMemberEditorGroupKey(group.clientKey)
    setSelectedMoveUserIds([])
    setMoveDestinationKey(destinations[0]?.clientKey || '')
  }

  const moveMembers = () => {
    if (!selectedMoveUserIds.length || !moveDestinationKey) return
    setSetup(current => ({ ...current, groups: moveTrainingGroupParticipants(current.groups, selectedMoveUserIds, moveDestinationKey) }))
    setSelectedMoveUserIds([])
  }

  const targetTeamName = teams.find(team => team.id === targetTeamId)?.name || '当前团队'
  const audienceText = participantTarget === 'team'
    ? targetTeamName
    : participantTarget === 'custom_students'
      ? `已选择 ${selectedStudentIds.length} 名学生`
      : '全校有效学生'
  const summaryItems = [
    ['学生', previewLoading ? '正在确认…' : participantPreview ? `${participantPreview.targetName} · ${participantPreview.participantCount} 人` : audienceText],
    ['分组', activeGroups.length ? `${activeGroups.length} 组` : '尚未生成'],
    ['赛制', sessionType],
    ['总时间', `${durationMinutes} 分钟`],
    ['第一轮', creationPayload.problems.length ? `${creationPayload.problems.length} 道不同题目` : '尚未添加'],
  ]

  return <FormDialog
    isOpen={isOpen}
    onClose={close}
    title="创建训练"
    description="设置学生、分组、赛制、总时间和各组第一轮题目。"
    size="wide"
    loading={Boolean(submitting)}
    dirty={Boolean(title || description || selectedStudentIds.length || groups.length > 1 || Object.keys(problemCatalog).length || sessionType !== 'OI' || durationMinutes !== 120)}
    footer={<>
      <Button variant="secondary" onClick={close} disabled={Boolean(submitting)}>取消</Button>
      <Button variant="outline" icon={<Plus size={16} />} onClick={() => void create('ready')} loading={submitting === 'ready'} disabled={!canCreate || Boolean(submitting)}>创建</Button>
      <Button icon={<Play size={16} />} onClick={() => void create('start')} loading={submitting === 'start'} disabled={!canCreate || Boolean(submitting)}>创建并开始</Button>
    </>}
  >
    <div className={styles.trainingSetupLayout}>
      <div className={styles.trainingSetupMain}>
        <section className={styles.setupSection}>
          <div><h3>基本信息</h3><p>名称和说明会显示给参加训练的学生。</p></div>
          <div className={styles.stack}>
            <label className={styles.field}>训练名称<Input autoFocus value={title} maxLength={200} placeholder="例如：图论专项训练" onChange={event => setTitle(event.target.value)} /></label>
            <label className={styles.field}>训练说明（可选）<Textarea rows={2} value={description} onChange={event => setDescription(event.target.value)} /></label>
          </div>
        </section>

        <section className={styles.setupSection}>
          <div><h3>参加学生</h3><p>选择本次一起训练的学生。</p></div>
          <div className={styles.stack}>
            <div className={styles.compactGrid}>
              {organizationId && <label className={styles.field}>训练范围<Select value={participantTarget} onChange={event => { setParticipantTarget(event.target.value as ParticipantTarget); setSchoolWideConfirmed(false) }}><option value="team">团队</option><option value="custom_students">自定义学生</option>{user?.organizationRole === 'school_principal' && <option value="organization_students">全校学生</option>}</Select></label>}
              {(!organizationId && !fixedTeamId || organizationId && participantTarget === 'team') && <label className={styles.field}>学员团队<Select value={selectedTeamId} onChange={event => setSelectedTeamId(event.target.value)}><option value="">请选择可管理团队</option>{teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}</Select></label>}
            </div>
            {organizationId && participantTarget === 'custom_students' && <StudentPicker organizationId={organizationId} teams={teams} selectedIds={selectedStudentIds} onChange={setSelectedStudentIds} />}
            {organizationId && participantTarget === 'organization_students' && participantPreview && <Checkbox label={`我确认向全校 ${participantPreview.participantCount} 名学生发布`} checked={schoolWideConfirmed} onChange={event => setSchoolWideConfirmed(event.target.checked)} />}
            <p className={styles.muted} role="status">{previewLoading ? '正在确认训练对象…' : participantPreview ? `${participantPreview.targetName} · ${participantPreview.participantCount} 人` : scopeReady ? '暂时无法确认训练对象' : '请选择训练对象'}</p>
          </div>
        </section>

        <section className={`${styles.setupSection} ${styles.groupSetupSection}`}>
          <div className={styles.sectionHeadingWithAction}>
            <div><h3>训练分组</h3><p>每名学生只属于一个组；不分层时保留默认“全班”即可。</p></div>
            <Button type="button" variant="secondary" size="sm" icon={<Plus size={15} />} disabled={!participantPreview?.participantCount} onClick={addGroup}>添加分组</Button>
          </div>
          <div className={styles.groupList}>
            {groups.map((group, index) => {
              const members = group.userIds.flatMap(userId => participantById.get(userId) || [])
              const destinations = groups.filter(item => item.clientKey !== group.clientKey)
              const editingMembers = memberEditorGroupKey === group.clientKey
              return <article className={styles.groupCard} key={group.clientKey}>
                <div className={styles.groupCardHeader}>
                  <label className={styles.groupNameField}>第 {index + 1} 组名称<Input aria-label={`第 ${index + 1} 组名称`} value={group.name} maxLength={100} onChange={event => setSetup(current => ({ ...current, groups: current.groups.map(item => item.clientKey === group.clientKey ? { ...item, name: event.target.value } : item) }))} /></label>
                  <span>{group.userIds.length} 人 · {group.problemIds.length} 题</span>
                  <Button type="button" variant="ghost" size="sm" aria-label={`删除${group.name}`} title="删除空组" onClick={() => deleteGroup(group)}><Trash2 size={16} /></Button>
                </div>
                <p className={styles.groupMemberSummary}>{members.length ? members.slice(0, 6).map(member => member.displayName).join('、') + (members.length > 6 ? ` 等 ${members.length} 人` : '') : '暂时没有学生'}</p>
                {destinations.length > 0 && <Button type="button" variant="ghost" size="sm" icon={<UsersRound size={15} />} onClick={() => editingMembers ? setMemberEditorGroupKey('') : openMemberEditor(group)}>{editingMembers ? '收起成员调整' : '调整成员'}</Button>}
                {editingMembers && <div className={styles.memberMovePanel}>
                  <div className={styles.memberChecklist}>
                    {members.length ? members.map(member => <Checkbox key={member.userId} label={member.displayName} description={`@${member.username}`} checked={selectedMoveUserIds.includes(member.userId)} onChange={event => setSelectedMoveUserIds(current => event.target.checked ? [...current, member.userId] : current.filter(id => id !== member.userId))} />) : <p className={styles.muted}>当前组没有可移动的学生。</p>}
                  </div>
                  <div className={styles.memberMoveActions}>
                    <label className={styles.field}>移动到<Select value={moveDestinationKey} onChange={event => setMoveDestinationKey(event.target.value)}>{destinations.map(destination => <option value={destination.clientKey} key={destination.clientKey}>{destination.name}</option>)}</Select></label>
                    <Button type="button" disabled={!selectedMoveUserIds.length || !moveDestinationKey} onClick={moveMembers}>移动所选学生</Button>
                  </div>
                </div>}
              </article>
            })}
            {!groups.length && <p className={styles.muted}>确认参加学生后会自动生成“全班”组。</p>}
          </div>
        </section>

        <section className={styles.setupSection}>
          <div><h3>赛制与总时间</h3><p>三种赛制共享相同课堂流程，仅排名计算不同。</p></div>
          <div className={styles.compactGrid}>
            <label className={styles.field}>赛制<Select value={sessionType} onChange={event => setSessionType(event.target.value as SessionType)}><option value="OI">OI</option><option value="IOI">IOI</option><option value="ACM">ACM</option></Select></label>
            <label className={styles.field}>训练总时间（分钟）<Input type="number" min={5} max={10080} value={durationMinutes} onChange={event => setDurationMinutes(Math.max(5, Math.min(10080, Number(event.target.value) || 120)))} /></label>
          </div>
        </section>

        <section className={`${styles.setupSection} ${styles.problemSetupSection}`}>
          <div><h3>第一轮题目</h3><p>每个分组独立设置题目；同一道题在整场训练中共用一个别名。</p></div>
          {groups.length > 1 && <div className={styles.groupProblemTabs} role="tablist" aria-label="第一轮题目分组">
            {groups.map(group => <Button type="button" variant="ghost" size="sm" role="tab" aria-selected={group.clientKey === activeProblemGroupKey} className={group.clientKey === activeProblemGroupKey ? styles.groupProblemTabActive : ''} key={group.clientKey} onClick={() => setActiveProblemGroupKey(group.clientKey)}>{group.name || '未命名分组'} · {group.problemIds.length} 题</Button>)}
          </div>}
          {groups.map(group => <GroupProblemEditor key={group.clientKey} group={group} catalog={problemCatalog} active={groups.length === 1 || group.clientKey === activeProblemGroupKey} onReplace={replaceProblems} onBlocked={setGroupBlocked} />)}
          {!groups.length && <p className={styles.muted}>请先确认参加学生。</p>}
          {participantPreview && groupError && <p className={styles.setupError} role="alert">{groupError}</p>}
        </section>
      </div>

      <aside className={styles.trainingSetupSummary} aria-label="当前设置">
        <div><strong>本次训练</strong><p>创建后可直接开始，也可以稍后从课堂页开始。</p></div>
        <dl>{summaryItems.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </aside>
    </div>
  </FormDialog>
}
