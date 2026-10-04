'use client'

import type { TrainingCoachDashboard, TrainingWorkspace } from '@oi-manager/contracts'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clock3, Edit3, Focus, Layers3, Pause, Play, Plus, RefreshCw, Square, Users } from 'lucide-react'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { FormDialog, ConfirmDialog } from '@/components/ui/Dialogs'
import { StatusBadge } from '@/components/ui/Badge'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { ProblemReferenceLink } from '@/features/problem-selection'
import { SubmissionCodeEditor, SubmissionIoFields, type SubmissionIoValue } from '@/features/submission'
import {
  createTrainingStage,
  deleteTrainingStage,
  executeTrainingFocusCommand,
  executeTrainingStageCommand,
  getTrainingCoachDashboard,
  getTrainingDraft,
  getTrainingPeerProgress,
  getTrainingWorkspace,
  listTrainingParticipantCandidates,
  saveTrainingDraft,
  sendTrainingHeartbeat,
  submitTrainingSolution,
  trainingEventStreamUrl,
  updateTrainingStage,
} from '../api/trainingSessionApi'
import {
  buildTrainingStagePayload,
  nextTrainingGroupKey,
  type CreateTrainingGroup,
  type TrainingProblemCatalog,
  type TrainingSetupParticipant,
} from '../model/trainingSetupState'
import { TrainingStageEditor } from './TrainingStageEditor'
import styles from './TrainingEngine.module.css'

type Dashboard = TrainingCoachDashboard
type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type SessionProblem = TrainingWorkspace['effectiveProblems'][number]
type TrainingStage = TrainingWorkspace['session']['Rounds'][number]

const stageStatusText: Record<string, string> = { PENDING: '未开始', RUNNING: '进行中', PAUSED: '已暂停', ENDED: '已结束' }

function formatDuration(seconds: number) {
  const value = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const remainder = value % 60
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0') : minutes + ':' + String(remainder).padStart(2, '0')
}

function RuntimeClock({ elapsed, runningSince, limit }: { elapsed: number; runningSince?: string | null; limit?: number | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!runningSince) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [runningSince])
  const live = elapsed + (runningSince ? Math.max(0, Math.floor((now - new Date(runningSince).getTime()) / 1000)) : 0)
  return <span>{formatDuration(Math.max(0, Number(limit || 0) - live))} 剩余</span>
}

function problemCatalogFromWorkspace(workspace: TrainingWorkspace) {
  return Object.fromEntries(workspace.session.Problems.map(problem => [problem.Problem.id, {
    problem: {
      id: problem.Problem.id,
      platform: problem.Problem.platform,
      problemId: problem.Problem.problemId,
      title: problem.Problem.title,
      difficulty: problem.Problem.difficulty || undefined,
    },
    alias: problem.alias || undefined,
  }]))
}

function stageGroupsFromWorkspace(stage: TrainingStage, candidates: TrainingSetupParticipant[], catalog: TrainingProblemCatalog, inherited: boolean): CreateTrainingGroup[] {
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
      return [candidateMap.get(userId) || {
        userId,
        displayName: fallbackUser?.username || '学生',
        username: fallbackUser?.username || userId,
        avatar: fallbackUser?.avatar || null,
        className: null,
        teamNames: [],
        action: member.status === 'pending' ? 'INVITE' : 'EXISTING',
      }]
    }),
    problemIds: stage.Assignments.filter(assignment => assignment.groupId === group.id && assignment.active).sort((a, b) => a.orderIndex - b.orderIndex).map(assignment => {
      catalog[assignment.SessionProblem.Problem.id] = { ...catalog[assignment.SessionProblem.Problem.id], alias: assignment.alias || undefined }
      return assignment.SessionProblem.Problem.id
    }),
  }))
}

function stageProblems(stage: TrainingWorkspace['session']['Rounds'][number] | undefined): SessionProblem[] {
  if (!stage) return []
  return stage.Assignments
    .slice()
    .sort((left, right) => left.orderIndex - right.orderIndex)
    .filter((assignment, index, items) => items.findIndex(item => item.sessionProblemId === assignment.sessionProblemId) === index)
    .map(assignment => ({
      ...assignment.SessionProblem,
      alias: assignment.alias || assignment.SessionProblem.alias,
    }))
}

export function TrainingSessionWorkspace({ sessionId }: { sessionId: string }) {
  const toast = useToast()
  const [data, setData] = useState<TrainingWorkspace>()
  const [dashboard, setDashboard] = useState<Dashboard>()
  const [ranking, setRanking] = useState<Ranking>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState('')
  const [viewStageId, setViewStageId] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [code, setCode] = useState('')
  const [language, setLanguage] = useState('cpp17')
  const [draftRevision, setDraftRevision] = useState<number>()
  const [io, setIo] = useState<SubmissionIoValue>({ inputFilename: null, outputFilename: null })
  const [stageOpen, setStageOpen] = useState(false)
  const [editingStageId, setEditingStageId] = useState('')
  const [activeStageStructureLocked, setActiveStageStructureLocked] = useState(false)
  const [stageName, setStageName] = useState('')
  const [durationMinutes, setDurationMinutes] = useState(60)
  const [groups, setGroups] = useState<CreateTrainingGroup[]>([])
  const [catalog, setCatalog] = useState<TrainingProblemCatalog>({})
  const [candidates, setCandidates] = useState<TrainingSetupParticipant[]>([])
  const [blockedByGroup, setBlockedByGroup] = useState<Record<string, boolean>>({})
  const [deleteStageId, setDeleteStageId] = useState('')
  const [endStageId, setEndStageId] = useState('')
  const [advanceStageId, setAdvanceStageId] = useState('')
  const [extendStageId, setExtendStageId] = useState('')
  const [extendMinutes, setExtendMinutes] = useState(10)
  const [focusOpen, setFocusOpen] = useState(false)
  const [focusProblemId, setFocusProblemId] = useState('')

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    setLoadError('')
    try {
      const workspace = await getTrainingWorkspace(sessionId)
      setData(workspace)
      const visibleStages = workspace.session.Rounds.filter(stage => workspace.manager || stage.lifecycle !== 'PENDING')
      const fallbackStageId = workspace.session.currentRoundId && visibleStages.some(stage => stage.id === workspace.session.currentRoundId)
        ? workspace.session.currentRoundId
        : visibleStages.at(-1)?.id || ''
      let nextViewStageId = fallbackStageId
      setViewStageId(current => {
        nextViewStageId = visibleStages.some(stage => stage.id === current) ? current : fallbackStageId
        return nextViewStageId
      })
      const viewedProblems = stageProblems(visibleStages.find(stage => stage.id === nextViewStageId))
      setSelectedId(current => viewedProblems.some(problem => problem.id === current)
        ? current
        : nextViewStageId === workspace.session.currentRoundId && workspace.participant?.currentSessionProblemId
          ? workspace.participant.currentSessionProblemId
          : viewedProblems[0]?.id || '')
      const currentStage = workspace.session.currentRound
      const viewerGroupId = workspace.participant?.currentGroupId || currentStage?.Groups[0]?.id
      const [coach, peers] = await Promise.allSettled([
        workspace.manager ? getTrainingCoachDashboard(sessionId) : Promise.resolve(undefined),
        currentStage && viewerGroupId ? getTrainingPeerProgress(sessionId, currentStage.id, viewerGroupId) : Promise.resolve(undefined),
      ])
      if (coach.status === 'fulfilled' && coach.value) setDashboard(coach.value)
      if (peers.status === 'fulfilled' && peers.value) setRanking(peers.value)
    } catch (error) {
      setLoadError(publicErrorMessage(error, '训练加载失败'))
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [sessionId])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (!data) return
    const timer = window.setInterval(() => void refresh(true), 15000)
    return () => window.clearInterval(timer)
  }, [data, refresh])
  useEffect(() => {
    if (!data || typeof EventSource === 'undefined') return
    const stream = new EventSource(trainingEventStreamUrl(sessionId, data.session.organizationId))
    const update = () => void refresh(true)
    stream.addEventListener('training', update)
    stream.addEventListener('resync_required', update)
    return () => stream.close()
  }, [data?.session.organizationId, refresh, sessionId])

  const visibleStages = useMemo(() => data?.session.Rounds.filter(stage => data.manager || stage.lifecycle !== 'PENDING') || [], [data])
  const displayedStage = useMemo(() => visibleStages.find(stage => stage.id === viewStageId), [viewStageId, visibleStages])
  const displayedProblems = useMemo(() => stageProblems(displayedStage), [displayedStage])
  const selected = useMemo(() => displayedProblems.find(problem => problem.id === selectedId), [displayedProblems, selectedId])
  const currentStage = data?.session.currentRound
  const nextStage = currentStage
    ? data?.session.Rounds.find(stage => stage.orderIndex > currentStage.orderIndex && stage.lifecycle === 'PENDING')
    : undefined
  const selectedPermission = selected ? data?.permissions[selected.id] : undefined
  const viewingCurrentStage = Boolean(displayedStage && displayedStage.id === currentStage?.id)
  const historicalReadOnly = Boolean(data?.participant && !viewingCurrentStage)
  const canEditDraft = Boolean(selected && selectedPermission?.canEdit && !historicalReadOnly)
  const selectedReadOnly = Boolean(data?.participant && selected && !canEditDraft)
  const canSubmit = Boolean(selected && selectedPermission?.canSubmit && viewingCurrentStage && currentStage?.lifecycle === 'RUNNING')

  useEffect(() => {
    if (!selected) {
      setCode('')
      setDraftRevision(undefined)
      setIo({ inputFilename: null, outputFilename: null })
      return
    }
    let active = true
    void getTrainingDraft(sessionId, selected.id).then(draft => {
      if (!active) return
      setCode(draft?.code || '')
      setLanguage(draft?.language || 'cpp17')
      setDraftRevision(draft?.revision)
      setIo({ inputFilename: draft?.inputFilename || null, outputFilename: draft?.outputFilename || null })
    }).catch(error => toast.error(publicErrorMessage(error, '代码草稿加载失败')))
    return () => { active = false }
  }, [selected, sessionId, toast])

  useEffect(() => {
    if (!selected || !data?.participant || !viewingCurrentStage || currentStage?.lifecycle !== 'RUNNING') return
    const send = () => void sendTrainingHeartbeat(sessionId, {
      sessionProblemId: selected.id,
      pageVisible: document.visibilityState === 'visible',
      editorFocused: document.activeElement?.getAttribute('role') === 'textbox',
    })
    send()
    const timer = window.setInterval(send, 30000)
    return () => window.clearInterval(timer)
  }, [currentStage?.lifecycle, data?.participant, selected, sessionId, viewingCurrentStage])

  const run = async (key: string, work: () => Promise<unknown>, success: string) => {
    setBusy(key)
    try {
      await work()
      toast.success(success)
      await refresh(true)
      return true
    } catch (error) {
      toast.error(publicErrorMessage(error, '操作失败'))
      return false
    } finally {
      setBusy('')
    }
  }

  const openStageEditor = async (stage?: TrainingStage) => {
    if (!data) return
    setBusy('stage-load')
    try {
      const response = await listTrainingParticipantCandidates({
        sessionId,
        organizationId: data.session.organizationId || undefined,
        teamIds: data.session.teamId ? [data.session.teamId] : undefined,
      })
      if (!response.ok) {
        toast.error(response.error.userMessage || '学生名单加载失败')
        return
      }
      const nextCandidates = response.data.items as TrainingSetupParticipant[]
      const source = stage || [...data.session.Rounds].reverse()[0]
      const nextCatalog = problemCatalogFromWorkspace(data)
      setCandidates(nextCandidates)
      setEditingStageId(stage?.id || '')
      setActiveStageStructureLocked(Boolean(stage && stage.lifecycle !== 'PENDING'))
      setStageName(stage?.name || '第 ' + (data.session.Rounds.length + 1) + ' 阶段')
      setDurationMinutes(Math.max(1, Math.round(Number(source?.timeLimitSeconds || 3600) / 60)))
      setGroups(source ? stageGroupsFromWorkspace(source, nextCandidates, nextCatalog, !stage) : [])
      setCatalog(nextCatalog)
      setBlockedByGroup({})
      setStageOpen(true)
    } catch (error) {
      toast.error(publicErrorMessage(error, '阶段设置加载失败'))
    } finally {
      setBusy('')
    }
  }

  const saveStage = async () => {
    if (!data || !groups.length || !stageName.trim() || durationMinutes < 1) return
    const body = {
      expectedRevision: data.session.statusRevision,
      stage: buildTrainingStagePayload(stageName, durationMinutes, groups, catalog),
      startImmediately: false,
      idempotencyKey: crypto.randomUUID(),
    }
    const ok = await run('stage-save', () => editingStageId
      ? updateTrainingStage(sessionId, editingStageId, body)
      : createTrainingStage(sessionId, body), editingStageId ? '阶段设置已保存' : '新阶段已保存')
    if (ok) setStageOpen(false)
  }

  const stageCommand = (stageId: string, type: 'START' | 'PAUSE' | 'RESUME' | 'END' | 'EXTEND' | 'END_AND_START_NEXT', payload: Record<string, unknown> = {}) => {
    if (!data) return Promise.resolve(false)
    return run(type + ':' + stageId, () => executeTrainingStageCommand(sessionId, stageId, {
      type,
      expectedRevision: data.session.statusRevision,
      payload,
    }), type === 'START' ? '阶段已开始' : type === 'PAUSE' ? '阶段已暂停' : type === 'RESUME' ? '阶段已继续' : type === 'END' ? '阶段已结束' : type === 'END_AND_START_NEXT' ? '已切换到下一阶段' : '阶段时间已延长')
  }

  const saveDraft = async () => {
    if (!selected || !canEditDraft) return
    await run('draft', async () => {
      const saved = await saveTrainingDraft(sessionId, selected.id, {
        code, language, inputFilename: io.inputFilename, outputFilename: io.outputFilename,
        expectedRevision: draftRevision, editorFocused: true,
      })
      if (!saved.ok) throw saved.error
      setDraftRevision(saved.data.revision)
      return saved
    }, '草稿已保存')
  }

  const submit = async () => {
    if (!selected || !canSubmit) return
    await run('submit', () => submitTrainingSolution(sessionId, {
      sessionProblemId: selected.id, code, language, inputFilename: io.inputFilename, outputFilename: io.outputFilename,
    }), '提交已进入评测队列')
  }

  if (loading) return <PageFrame><Section><p className={styles.muted}>正在加载训练…</p></Section></PageFrame>
  if (loadError || !data) return <PageFrame><Section><div className={styles.errorPanel}><p>{loadError || '训练不存在'}</p><Button icon={<RefreshCw size={16} />} onClick={() => void refresh()}>重试</Button></div></Section></PageFrame>

  const focusProblems = currentStage?.Assignments.filter(item => item.active).map(item => item.SessionProblem).filter((problem, index, items) => items.findIndex(item => item.id === problem.id) === index) || []

  return <PageFrame>
    <PageHeader
      title={data.session.title}
      description={[currentStage?.name, currentStage ? stageStatusText[currentStage.lifecycle] : '当前没有运行中的阶段'].filter(Boolean).join(' · ')}
      actions={<><StatusBadge variant={data.session.state === 'RUNNING' ? 'success' : data.session.state === 'PAUSED' ? 'warning' : 'neutral'}>{data.session.state === 'IDLE' ? '等待下一阶段' : data.session.state === 'RUNNING' ? '进行中' : '已暂停'}</StatusBadge><Button variant="outline" icon={<RefreshCw size={16} />} onClick={() => void refresh()}>刷新</Button></>}
    />

    {currentStage && <Section className={styles.runtimeStrip}>
      <div><Clock3 size={18} /><strong>{currentStage.name}</strong><RuntimeClock elapsed={currentStage.activeElapsedSeconds} runningSince={currentStage.runningSince} limit={currentStage.timeLimitSeconds} /></div>
      <div><Layers3 size={18} /><span>{currentStage.Groups.map(group => group.name + ' · ' + group.format).join(' / ')}</span></div>
    </Section>}

    {data.manager && <Section title="阶段" description="保存阶段不会自动开始；训练本身没有结束或归档操作。" actions={<div className={styles.actions}>{currentStage && focusProblems.length > 0 && <Button variant="outline" icon={<Focus size={16} />} onClick={() => { setFocusProblemId(focusProblems[0]?.id || ''); setFocusOpen(true) }}>聚焦题目</Button>}<Button icon={<Plus size={16} />} loading={busy === 'stage-load'} onClick={() => void openStageEditor()}>添加阶段</Button></div>}>
      <div className={styles.stageTimeline}>
        {data.session.Rounds.map(stage => <article className={styles.stageTimelineItem} key={stage.id}>
          <div><strong>{stage.name}</strong><span>{stageStatusText[stage.lifecycle]} · {Math.round(Number(stage.timeLimitSeconds || 0) / 60)} 分钟 · {stage.Groups.length} 组</span></div>
          <div className={styles.stageActions}>
            {stage.lifecycle !== 'ENDED' && <Button size="sm" variant="outline" icon={<Edit3 size={15} />} onClick={() => void openStageEditor(stage)}>设置</Button>}
            {stage.lifecycle === 'PENDING' && <Button size="sm" icon={<Play size={15} />} disabled={Boolean(data.session.currentRoundId)} onClick={() => void stageCommand(stage.id, 'START')}>开始</Button>}
            {stage.lifecycle === 'RUNNING' && <Button size="sm" variant="outline" icon={<Pause size={15} />} onClick={() => void stageCommand(stage.id, 'PAUSE')}>暂停</Button>}
            {stage.lifecycle === 'PAUSED' && <Button size="sm" icon={<Play size={15} />} onClick={() => void stageCommand(stage.id, 'RESUME')}>继续</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <Button size="sm" variant="outline" icon={<Clock3 size={15} />} onClick={() => setExtendStageId(stage.id)}>延时</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && stage.id === currentStage?.id && nextStage && <Button size="sm" icon={<Play size={15} />} onClick={() => setAdvanceStageId(stage.id)}>切换到下一阶段</Button>}
            {['RUNNING', 'PAUSED'].includes(stage.lifecycle) && <Button size="sm" variant="danger" icon={<Square size={15} />} onClick={() => setEndStageId(stage.id)}>结束阶段</Button>}
            {stage.lifecycle === 'PENDING' && <Button size="sm" variant="ghost" onClick={() => setDeleteStageId(stage.id)}>删除</Button>}
          </div>
        </article>)}
      </div>
    </Section>}

    <div className={styles.workspaceGrid}>
      <Section title="题目" description={displayedProblems.length ? (historicalReadOnly ? '历史阶段内容只读' : '当前阶段分配给你的题目') : '当前没有向你开放的题目'}>
        {visibleStages.length > 1 && <div className={styles.stageViewTabs} role="tablist" aria-label="训练阶段">
          {visibleStages.map(stage => <button
            key={stage.id}
            type="button"
            role="tab"
            aria-selected={stage.id === displayedStage?.id}
            className={stage.id === displayedStage?.id ? styles.stageViewTabActive : undefined}
            onClick={() => {
              setViewStageId(stage.id)
              setSelectedId(stageProblems(stage)[0]?.id || '')
            }}
          >{stage.name}<span>{stageStatusText[stage.lifecycle]}</span></button>)}
        </div>}
        <div className={styles.problemTabs}>
          {displayedProblems.map(problem => <Button key={problem.id} size="sm" variant={selectedId === problem.id ? 'primary' : 'secondary'} onClick={() => setSelectedId(problem.id)}>{problem.alias || problem.Problem.title}</Button>)}
        </div>
        {selected ? <div className={styles.problemWorkspace}>
          <div className={styles.problemWorkspaceHeader}><strong>{selected.alias || selected.Problem.title}</strong>{selected.alias && <ProblemReferenceLink problem={selected.Problem} showIdentity={false} />}{selectedReadOnly && <StatusBadge variant="neutral">历史只读</StatusBadge>}</div>
          <label className={styles.field}>语言<Select disabled={!canEditDraft} value={language} onChange={event => setLanguage(event.target.value)}><option value="cpp17">C++ 17</option><option value="python3">Python 3</option></Select></label>
          <SubmissionCodeEditor value={code} language={language} draftKey={'training:' + sessionId + ':' + selected.id} onChange={setCode} readOnly={!canEditDraft} />
          <SubmissionIoFields value={io} onChange={setIo} disabled={!canEditDraft} />
          {canEditDraft && <div className={styles.workspaceActions}><Button variant="outline" onClick={() => void saveDraft()} loading={busy === 'draft'}>保存草稿</Button><Button onClick={() => void submit()} disabled={!canSubmit} loading={busy === 'submit'}>提交评测</Button></div>}
        </div> : <p className={styles.muted}>等待教师开始包含你的阶段。</p>}
      </Section>

      <Section title="组内进度" description={ranking ? ranking.format + ' 赛制' : '当前暂无可见排名'}>
        {ranking ? <ol className={styles.rankingList}>{ranking.entries.map(entry => <li key={entry.user.id}><span>{entry.rank}</span><strong>{entry.user.displayName}</strong><span>{ranking.format === 'ACM' ? entry.completed + ' 题 · ' + (entry.penaltyMinutes || 0) + ' 分钟' : (entry.score || 0) + ' 分'}</span></li>)}</ol> : <p className={styles.muted}>当前阶段没有组内排名。</p>}
      </Section>
    </div>

    {data.manager && dashboard && <Section title="课堂概览" description="仅展示当前阶段有效题目和已确认成员。">
      <div className={styles.dashboardSummary}><div><Users size={18} /><strong>{dashboard.summary.total}</strong><span>学生</span></div><div><strong>{dashboard.summary.working}</strong><span>进行中</span></div><div><strong>{dashboard.summary.completed}</strong><span>已完成</span></div></div>
    </Section>}

    <FormDialog isOpen={stageOpen} onClose={() => setStageOpen(false)} onSubmit={() => void saveStage()} title={editingStageId ? '设置阶段' : '添加阶段'} description={editingStageId ? '修改只影响这个阶段；已结束阶段保持历史只读。' : '已沿用上一阶段设置，可直接调整。'} size="wide" submitText="保存" loading={busy === 'stage-save'}>
      <TrainingStageEditor
        stageName={stageName}
        durationMinutes={durationMinutes}
        groups={groups}
        catalog={catalog}
        candidates={candidates}
        blockedByGroup={blockedByGroup}
        activeStructureLocked={activeStageStructureLocked}
        onStageNameChange={setStageName}
        onDurationChange={setDurationMinutes}
        onGroupsChange={setGroups}
        onCatalogChange={setCatalog}
        onBlockedChange={(key, blocked) => setBlockedByGroup(current => current[key] === blocked ? current : { ...current, [key]: blocked })}
      />
    </FormDialog>

    <FormDialog isOpen={Boolean(extendStageId)} onClose={() => setExtendStageId('')} onSubmit={() => { const id = extendStageId; setExtendStageId(''); void stageCommand(id, 'EXTEND', { seconds: extendMinutes * 60 }) }} title="延长阶段时间" submitText="确认延长">
      <label className={styles.field}>增加分钟<Input type="number" min={1} value={extendMinutes} onChange={event => setExtendMinutes(Number(event.target.value))} /></label>
    </FormDialog>
    <ConfirmDialog isOpen={Boolean(advanceStageId)} onClose={() => setAdvanceStageId('')} onConfirm={() => { const id = advanceStageId; const nextId = nextStage?.id; setAdvanceStageId(''); if (nextId) void stageCommand(id, 'END_AND_START_NEXT', { nextStageId: nextId }) }} title="切换到下一阶段？" message={nextStage ? `当前阶段将结束，并立即开始“${nextStage.name}”。两步会作为一次操作完成。` : '下一阶段不可用。'} confirmText="确认切换" />
    <ConfirmDialog isOpen={Boolean(endStageId)} onClose={() => setEndStageId('')} onConfirm={() => { const id = endStageId; setEndStageId(''); void stageCommand(id, 'END') }} title="结束当前阶段？" message="结束后本阶段停止接收新提交，训练仍可继续添加后续阶段。" confirmText="结束阶段" danger />
    <ConfirmDialog isOpen={Boolean(deleteStageId)} onClose={() => setDeleteStageId('')} onConfirm={() => { const id = deleteStageId; setDeleteStageId(''); if (data) void run('stage-delete', () => deleteTrainingStage(sessionId, id, { expectedRevision: data.session.statusRevision }), '阶段已删除') }} title="删除未开始阶段？" message="只删除尚未运行的阶段设置，不影响其他阶段。" confirmText="删除阶段" danger />

    <FormDialog isOpen={focusOpen} onClose={() => setFocusOpen(false)} onSubmit={() => { if (!data || !focusProblemId) return; void run('focus', () => executeTrainingFocusCommand(sessionId, { type: 'FOCUS_PROBLEM', expectedRevision: data.session.statusRevision, targetType: 'ALL', targetId: null, payload: { sessionProblemId: focusProblemId } }), '已聚焦题目'); setFocusOpen(false) }} title="聚焦题目" submitText="开始聚焦">
      <label className={styles.field}>题目<Select value={focusProblemId} onChange={event => setFocusProblemId(event.target.value)}>{focusProblems.map(problem => <option key={problem.id} value={problem.id}>{problem.alias || problem.Problem.title}</option>)}</Select></label>
    </FormDialog>
  </PageFrame>
}
