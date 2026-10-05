'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Plus, Search } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { UserAvatar } from '@/components/user/UserAvatar'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { useToast } from '@/components/ui/Toast'
import { createTrainingSession, listTrainingParticipantCandidates } from '../api/trainingSessionApi'
import {
  buildTrainingStagePayload,
  initialTrainingGroups,
  reconcileTrainingGroupParticipants,
  validateTrainingGroups,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
} from '../model/trainingSetupState'
import { TrainingStageEditor } from './TrainingStageEditor'
import styles from './TrainingEngine.module.css'

type SubmitAction = 'save' | 'start'
const ROSTER_RENDER_BATCH = 100
export type TrainingSetupTeam = { id: string; name: string; avatar?: string | null; _count?: { members: number } }

type Props = {
  isOpen: boolean
  organizationId?: string
  fixedTeamId?: string
  teams: TrainingSetupTeam[]
  onClose: () => void
  onPublished: () => void | Promise<void>
}

export function TrainingSetupDialog({ isOpen, organizationId, fixedTeamId, teams, onClose, onPublished }: Props) {
  const router = useRouter()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [stageName, setStageName] = useState('第 1 阶段')
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<TrainingSetupParticipant[]>([])
  const [selectedParticipants, setSelectedParticipants] = useState<TrainingSetupParticipant[]>([])
  const [groups, setGroups] = useState<CreateTrainingGroup[]>([])
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>({})
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [loadingTeamIds, setLoadingTeamIds] = useState<string[]>([])
  const [candidateDisplayLimit, setCandidateDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const [submitting, setSubmitting] = useState<SubmitAction>()
  const teamRequestVersions = useRef<Record<string, number>>({})

  const groupError = useMemo(() => validateTrainingGroups(groups, blockedByGroup), [blockedByGroup, groups])
  const stagePayload = useMemo(() => buildTrainingStagePayload(stageName, durationMinutes, groups, catalog), [catalog, durationMinutes, groups, stageName])
  const confirmedCount = selectedParticipants.filter(item => item.action !== 'INVITE').length
  const inviteCount = selectedParticipants.filter(item => item.action === 'INVITE').length
  const canSave = Boolean(title.trim() && stageName.trim() && durationMinutes > 0 && !groupError && selectedParticipants.length)
  const canStart = canSave && confirmedCount > 0
  const displayedCandidates = candidates.slice(0, candidateDisplayLimit)

  const reset = () => {
    setTitle('')
    setDescription('')
    setStageName('第 1 阶段')
    setDurationMinutes(60)
    setSelectedTeamIds([])
    setQuery('')
    setCandidates([])
    setSelectedParticipants([])
    setGroups([])
    setCatalog({})
    setBlockedByGroup({})
    setLoadingCandidates(false)
    setLoadingTeamIds([])
    setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
    setSubmitting(undefined)
    teamRequestVersions.current = {}
  }

  const close = () => {
    if (submitting) return
    reset()
    onClose()
  }

  useEffect(() => {
    if (!isOpen) {
      setLoadingCandidates(false)
      return
    }
    if (!query.trim() || !organizationId && !fixedTeamId && !selectedTeamIds.length) {
      setLoadingCandidates(false)
      setCandidates([])
      return
    }
    let cancelled = false
    setLoadingCandidates(true)
    const timer = window.setTimeout(() => {
      void listTrainingParticipantCandidates({
        organizationId,
        teamId: !organizationId ? fixedTeamId || selectedTeamIds[0] : undefined,
        teamIds: organizationId && selectedTeamIds.length ? selectedTeamIds : undefined,
        query: query.trim(),
      }).then(response => {
        if (cancelled) return
        setLoadingCandidates(false)
        if (!response.ok) {
          setCandidates([])
          toast.error(response.error.userMessage || '无法读取可参加学生')
          return
        }
        const items = response.data.items as TrainingSetupParticipant[]
        setCandidates(items)
        setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
        setSelectedParticipants(current => {
          const byUser = new Map(items.map(item => [item.userId, item]))
          return current.map(item => byUser.get(item.userId) || item)
        })
      })
    }, 250)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [fixedTeamId, isOpen, organizationId, query, selectedTeamIds, toast])

  useEffect(() => {
    setGroups(current => current.length ? reconcileTrainingGroupParticipants(current, selectedParticipants) : initialTrainingGroups(selectedParticipants))
  }, [selectedParticipants])

  const toggleParticipant = (participant: TrainingSetupParticipant, checked: boolean) => {
    setSelectedParticipants(current => checked
      ? current.some(item => item.userId === participant.userId) ? current : [...current, participant]
      : current.filter(item => item.userId !== participant.userId))
  }

  const toggleTeam = async (teamId: string, checked: boolean) => {
    setCandidates([])
    setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
    if (!checked) {
      teamRequestVersions.current[teamId] = (teamRequestVersions.current[teamId] || 0) + 1
      setSelectedTeamIds(current => current.filter(id => id !== teamId))
      if (!organizationId && !fixedTeamId) {
        setSelectedParticipants([])
        setGroups([])
        setCatalog({})
        setBlockedByGroup({})
      }
      return
    }
    if (!organizationId && !fixedTeamId) {
      setSelectedParticipants([])
      setGroups([])
      setCatalog({})
      setBlockedByGroup({})
      setSelectedTeamIds([teamId])
    } else {
      setSelectedTeamIds(current => [...new Set([...current, teamId])])
    }
    const requestVersion = (teamRequestVersions.current[teamId] || 0) + 1
    teamRequestVersions.current[teamId] = requestVersion
    setLoadingTeamIds(current => [...new Set([...current, teamId])])
    const response = await listTrainingParticipantCandidates({
      organizationId,
      teamId: organizationId ? undefined : fixedTeamId || teamId,
      teamIds: organizationId ? [teamId] : undefined,
    })
    if (teamRequestVersions.current[teamId] !== requestVersion) return
    setLoadingTeamIds(current => current.filter(id => id !== teamId))
    if (!response.ok) {
      setSelectedTeamIds(current => current.filter(id => id !== teamId))
      toast.error(response.error.userMessage || '无法读取团队成员')
      return
    }
    const members = response.data.items as TrainingSetupParticipant[]
    setSelectedParticipants(current => [...new Map([...current, ...members].map(item => [item.userId, item])).values()])
    toast.success(`已加入 ${members.length} 名团队学生`)
  }

  const create = async (action: SubmitAction) => {
    if ((!canSave || action === 'start' && !canStart) || submitting) return
    setSubmitting(action)
    const response = await createTrainingSession({
      title: title.trim(),
      description: description.trim() || null,
      ...(organizationId ? { organizationId } : { teamId: fixedTeamId || selectedTeamIds[0] }),
      stage: stagePayload,
      startImmediately: action === 'start',
      idempotencyKey: crypto.randomUUID(),
    })
    setSubmitting(undefined)
    if (!response.ok) {
      toast.error(response.error.userMessage || '创建训练失败')
      return
    }
    const sessionPath = `${organizationId ? `/org/${organizationId}` : '/personal'}/training-sessions/${response.data.id}`
    toast.success(action === 'start' ? '训练与第一阶段已开始' : '训练与第一阶段已保存')
    reset()
    onClose()
    await onPublished()
    router.push(sessionPath)
  }

  return <FormDialog
    isOpen={isOpen}
    onClose={close}
    title="创建训练"
    description="填写训练信息，并用同一张阶段表单设置时长、分组、学生、赛制和题目。"
    size="wide"
    loading={Boolean(submitting)}
    dirty={Boolean(title || description || selectedParticipants.length || Object.keys(catalog).length)}
    footer={<>
      <Button variant="secondary" onClick={close} disabled={Boolean(submitting)}>取消</Button>
      <Button variant="outline" icon={<Plus size={16} />} onClick={() => void create('save')} loading={submitting === 'save'} disabled={!canSave || Boolean(submitting)}>保存</Button>
      <Button icon={<Play size={16} />} onClick={() => void create('start')} loading={submitting === 'start'} disabled={!canStart || Boolean(submitting)}>保存并开始</Button>
    </>}
  >
    <div className={styles.trainingSetupLayout}>
      <div className={styles.trainingSetupMain}>
        <section className={styles.setupSection}>
          <div><h3>基本信息</h3><p>训练持续承载历史阶段和做题记录。</p></div>
          <div className={styles.stack}>
            <label className={styles.field}>训练名称<Input autoFocus value={title} maxLength={200} placeholder="例如：图论专项训练" onChange={event => setTitle(event.target.value)} /></label>
            <label className={styles.field}>训练说明（可选）<Textarea rows={2} value={description} onChange={event => setDescription(event.target.value)} /></label>
          </div>
        </section>

        <section className={styles.setupSection}>
          <div><h3>参加学生</h3><p>可按团队缩小搜索范围，也可直接搜索学生；保存后名单保持不变。</p></div>
          <div className={styles.stack}>
            {teams.length > 0 && <div className={styles.trainingAudienceBlock}>
              <strong>团队范围</strong>
              <div className={styles.trainingAudienceList}>{teams.map(team => {
                const checked = selectedTeamIds.includes(team.id)
                return <label className={`${styles.trainingAudienceRow} ${checked ? styles.trainingAudienceRowSelected : ''}`} key={team.id}>
                  <input type="checkbox" checked={checked} disabled={loadingTeamIds.includes(team.id)} onChange={event => void toggleTeam(team.id, event.target.checked)} />
                  <UserAvatar avatar={team.avatar} name={team.name} size="sm" decorative />
                  <span className={styles.trainingAudienceText}><strong>{team.name}</strong><small>{loadingTeamIds.includes(team.id) ? '正在加入学生…' : `${team._count?.members ?? 0} 名成员`}</small></span>
                </label>
              })}</div>
              <p className={styles.muted}>选择团队会把当前学生批量加入训练；取消选择只取消搜索范围，已加入学生可单独移除。</p>
            </div>}
            <label className={styles.field}>搜索学生<div className={styles.searchField}><Search size={16} /><Input value={query} disabled={!organizationId && !fixedTeamId && !selectedTeamIds.length} placeholder={!organizationId && !fixedTeamId && !selectedTeamIds.length ? '请先选择团队' : '输入姓名或用户名'} onChange={event => setQuery(event.target.value)} /></div></label>
            <div className={styles.stageCandidateList}>
              {!query.trim() ? <p className={styles.muted}>输入姓名或用户名后显示匹配学生。</p>
                : loadingCandidates ? <p className={styles.muted}>正在搜索学生…</p>
                  : displayedCandidates.length ? displayedCandidates.map(candidate => {
                    const checked = selectedParticipants.some(item => item.userId === candidate.userId)
                    const teamText = candidate.teamNames.length ? ` · ${candidate.teamNames.join('、')}` : ''
                    return <label className={`${styles.trainingAudienceRow} ${checked ? styles.trainingAudienceRowSelected : ''}`} key={candidate.userId}>
                      <input type="checkbox" checked={checked} onChange={event => toggleParticipant(candidate, event.target.checked)} />
                      <UserAvatar avatar={candidate.avatar} username={candidate.username} name={candidate.displayName} size="sm" decorative />
                      <span className={styles.trainingAudienceText}><strong>{candidate.displayName}</strong><small>@{candidate.username}{teamText}{candidate.action === 'INVITE' ? ' · 需接受邀请' : ' · 可直接加入'}</small></span>
                    </label>
                  }) : <p className={styles.muted}>没有匹配的学生。</p>}
              {!loadingCandidates && candidates.length > candidateDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setCandidateDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多学生（剩余 {candidates.length - candidateDisplayLimit} 人）</Button>}
            </div>
            <p className={styles.muted}>已选择 {selectedParticipants.length} 人：直接加入 {confirmedCount} 人，邀请 {inviteCount} 人。</p>
          </div>
        </section>

        <TrainingStageEditor
          stageName={stageName}
          durationMinutes={durationMinutes}
          groups={groups}
          catalog={catalog}
          candidates={[...new Map([...selectedParticipants, ...candidates].map(item => [item.userId, item])).values()]}
          blockedByGroup={blockedByGroup}
          onStageNameChange={setStageName}
          onDurationChange={setDurationMinutes}
          onGroupsChange={setGroups}
          onCatalogChange={setCatalog}
          onBlockedChange={(key, blocked) => setBlockedByGroup(current => current[key] === blocked ? current : { ...current, [key]: blocked })}
        />
      </div>

      <aside className={styles.trainingSetupSummary}>
        <h3>发布摘要</h3>
        <dl>
          <div><dt>学生</dt><dd>{confirmedCount} 人已加入{inviteCount ? `，${inviteCount} 人待接受` : ''}</dd></div>
          <div><dt>阶段</dt><dd>{stageName || '未命名'} · {durationMinutes || 0} 分钟</dd></div>
          <div><dt>分组</dt><dd>{groups.length} 组</dd></div>
          <div><dt>题目</dt><dd>{new Set(groups.flatMap(group => group.problemIds)).size} 道不同题目</dd></div>
        </dl>
        {groupError && <p className={styles.validationError}>{groupError}</p>}
      </aside>
    </div>
  </FormDialog>
}
