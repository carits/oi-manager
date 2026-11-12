'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { UserAvatar } from '@/components/user/UserAvatar'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { useToast } from '@/components/ui/Toast'
import { listTrainingParticipantCandidates } from '../api/trainingSessionApi'
import type { TrainingSetupParticipant } from '../model/trainingSetupState'
import styles from './TrainingEngine.module.css'

const ROSTER_RENDER_BATCH = 100

export type TrainingParticipantPickerTeam = {
  id: string | number
  name: string
  avatar?: string | null
  _count?: { members?: number }
}

export type TrainingParticipantPickerScope = {
  sessionId?: string
  organizationId?: string
  fixedTeamId?: string
}

export type TrainingParticipantCandidateState = {
  disabled?: boolean
  label: string
  detail?: string
  variant?: 'secondary' | 'outline'
}

type Props = {
  candidateScope: TrainingParticipantPickerScope
  teams?: TrainingParticipantPickerTeam[]
  selectedUserIds: Array<string | number>
  targetLabel: string
  readOnly?: boolean
  onCandidate: (candidate: TrainingSetupParticipant) => void
  onTeamParticipants: (team: TrainingParticipantPickerTeam, participants: TrainingSetupParticipant[]) => void
  getCandidateState?: (candidate: TrainingSetupParticipant) => TrainingParticipantCandidateState
  onCandidatesLoaded?: (candidates: TrainingSetupParticipant[]) => void
  compact?: boolean
}

export function TrainingParticipantPicker({
  candidateScope,
  teams = [],
  selectedUserIds,
  targetLabel,
  readOnly = false,
  onCandidate,
  onTeamParticipants,
  getCandidateState,
  onCandidatesLoaded,
  compact = false,
}: Props) {
  const toast = useToast()
  const mounted = useRef(true)
  const requestVersion = useRef(0)
  const [query, setQuery] = useState('')
  const [candidates, setCandidates] = useState<TrainingSetupParticipant[]>([])
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [loadingTeamIds, setLoadingTeamIds] = useState<string[]>([])
  const [candidateDisplayLimit, setCandidateDisplayLimit] = useState(ROSTER_RENDER_BATCH)
  const candidateScopeReady = Boolean(candidateScope.organizationId || candidateScope.fixedTeamId)
  const selectedSet = useMemo(() => new Set(selectedUserIds.map(String)), [selectedUserIds])
  const displayedCandidates = candidates.slice(0, candidateDisplayLimit)
  const selectedUserIdsKey = selectedUserIds.map(String).join(',')

  useEffect(() => () => {
    mounted.current = false
    requestVersion.current++
  }, [])

  useEffect(() => {
    if (readOnly || !candidateScopeReady || !query.trim()) {
      requestVersion.current++
      setLoadingCandidates(false)
      setCandidates([])
      return
    }
    const version = ++requestVersion.current
    setLoadingCandidates(true)
    const timer = window.setTimeout(() => {
      void listTrainingParticipantCandidates({
        sessionId: candidateScope.sessionId,
        organizationId: candidateScope.organizationId,
        teamId: candidateScope.organizationId ? undefined : candidateScope.fixedTeamId,
        query: query.trim(),
      }).then(response => {
        if (!mounted.current || requestVersion.current !== version) return
        setLoadingCandidates(false)
        if (!response.ok) {
          setCandidates([])
          toast.error(response.error.userMessage || '无法读取可参加学生')
          return
        }
        const items = response.data.items as TrainingSetupParticipant[]
        setCandidates(items)
        setCandidateDisplayLimit(ROSTER_RENDER_BATCH)
        onCandidatesLoaded?.(items)
      })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [candidateScope.fixedTeamId, candidateScope.organizationId, candidateScope.sessionId, candidateScopeReady, onCandidatesLoaded, query, readOnly, toast])

  useEffect(() => {
    if (readOnly || !candidateScopeReady || !selectedUserIdsKey || !onCandidatesLoaded) return
    const version = ++requestVersion.current
    void listTrainingParticipantCandidates({
      sessionId: candidateScope.sessionId,
      organizationId: candidateScope.organizationId,
      teamId: candidateScope.organizationId ? undefined : candidateScope.fixedTeamId,
      selectedUserIds: selectedUserIdsKey.split(','),
    }).then(response => {
      if (!mounted.current || requestVersion.current !== version || !response.ok) return
      onCandidatesLoaded?.(response.data.items as TrainingSetupParticipant[])
    })
  }, [candidateScope.fixedTeamId, candidateScope.organizationId, candidateScope.sessionId, candidateScopeReady, onCandidatesLoaded, readOnly, selectedUserIdsKey])

  const addTeam = async (team: TrainingParticipantPickerTeam) => {
    const teamId = String(team.id)
    if (readOnly || loadingTeamIds.includes(teamId)) return
    setLoadingTeamIds(current => [...new Set([...current, teamId])])
    const response = await listTrainingParticipantCandidates({
      sessionId: candidateScope.sessionId,
      organizationId: candidateScope.organizationId,
      teamId: candidateScope.organizationId ? undefined : candidateScope.fixedTeamId || teamId,
      teamIds: candidateScope.organizationId ? [String(team.id)] : undefined,
    })
    if (!mounted.current) return
    setLoadingTeamIds(current => current.filter(id => id !== teamId))
    if (!response.ok) {
      toast.error(response.error.userMessage || '无法读取团队成员')
      return
    }
    const participants = response.data.items as TrainingSetupParticipant[]
    onCandidatesLoaded?.(participants)
    if (!participants.length) {
      toast.error(`“${team.name}”中没有可加入的学生`)
      return
    }
    onTeamParticipants(team, participants)
  }

  return <div className={compact ? styles.trainingParticipantPickerCompact : undefined}>
    {teams.length > 0 && <div className={styles.trainingAudienceBlock}>
      <strong>按团队添加学生</strong>
      <div className={styles.trainingAudienceList}>{teams.map(team => {
        const teamId = String(team.id)
        const loading = loadingTeamIds.includes(teamId)
        return <div className={styles.trainingTeamRow} key={teamId}>
          <Button type="button" variant="text" className={styles.trainingAudienceRow} disabled={loading} onClick={() => void addTeam(team)} aria-label={`将${team.name}的学生加入${targetLabel}`}>
            <UserAvatar className={styles.stagePersonAvatar} avatar={team.avatar} name={team.name} size="sm" decorative />
            <span className={styles.trainingAudienceText}><strong>{team.name}</strong>{!compact && <small>{team._count?.members ?? 0} 名成员</small>}</span>
            <span>{loading ? '正在加入…' : `加入${targetLabel}`}</span>
          </Button>
        </div>
      })}</div>
      <p className={`${styles.muted} ${compact ? styles.compactHint : ''}`}>点击团队卡片会把团队成员加入当前名单；下方搜索可继续补充单个学生。</p>
    </div>}

    <label className={styles.field}>搜索学生<div className={styles.searchField}><Search size={16} /><Input value={query} disabled={!candidateScopeReady || readOnly} placeholder={candidateScopeReady ? '输入姓名或用户名' : '请先选择训练团队'} maxLength={100} onChange={event => setQuery(event.target.value)} /></div></label>
    <div className={styles.stageCandidateList}>
      {!candidateScopeReady ? <p className={styles.muted}>请先选择训练团队，再添加学生。</p>
        : !query.trim() ? <p className={`${styles.muted} ${compact ? styles.compactHint : ''}`}>输入姓名或用户名后显示匹配学生。</p>
        : loadingCandidates ? <p className={styles.muted}>正在搜索学生…</p>
          : displayedCandidates.length ? displayedCandidates.map(candidate => {
            const state = getCandidateState?.(candidate) || {
              disabled: selectedSet.has(String(candidate.userId)),
              label: selectedSet.has(String(candidate.userId)) ? `已在${targetLabel}` : candidate.action === 'INVITE' ? `邀请加入${targetLabel}` : `加入${targetLabel}`,
              detail: selectedSet.has(String(candidate.userId)) ? undefined : candidate.action === 'INVITE' ? '保存后发送邀请' : '可直接加入',
              variant: selectedSet.has(String(candidate.userId)) ? 'secondary' as const : 'outline' as const,
            }
            return <div className={styles.stageCandidateRow} key={candidate.userId}>
              <UserAvatar className={styles.stagePersonAvatar} avatar={candidate.avatar} username={candidate.username} name={candidate.displayName} size="sm" decorative />
              <span className={styles.stagePersonText}><strong>{candidate.displayName}</strong><small>@{candidate.username}{!compact && (candidate.teamNames.length ? ` · ${candidate.teamNames.join('、')}` : '')}{!compact && state.detail ? ` · ${state.detail}` : ''}</small></span>
              <Button type="button" size="sm" variant={state.variant || (state.disabled ? 'secondary' : 'outline')} disabled={state.disabled} onClick={() => onCandidate(candidate)}>{state.label}</Button>
            </div>
          }) : <p className={styles.muted}>没有匹配的学生。</p>}
      {!loadingCandidates && candidates.length > candidateDisplayLimit && <Button type="button" size="sm" variant="ghost" onClick={() => setCandidateDisplayLimit(limit => limit + ROSTER_RENDER_BATCH)}>显示更多学生（剩余 {candidates.length - candidateDisplayLimit} 人）</Button>}
    </div>
  </div>
}
