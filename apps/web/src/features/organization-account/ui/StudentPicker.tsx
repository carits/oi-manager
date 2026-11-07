'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/FormControls'
import { UserAvatar } from '@/components/user/UserAvatar'
import { listTeams } from '@/features/team'
import type { TrainingSetupParticipant } from '@/features/training-session/model/trainingSetupState'
import { TrainingParticipantPicker, type TrainingParticipantPickerTeam } from '@/features/training-session/ui/TrainingParticipantPicker'
import styles from './StudentPicker.module.css'

type Team = TrainingParticipantPickerTeam

type KnownStudent = {
  userId: string
  displayName: string
  username: string
  avatar?: string | null
  teamNames: string[]
  action: TrainingSetupParticipant['action']
}

export function StudentPicker({ organizationId, teams, selectedIds, onChange, compact = false }: {
  organizationId: string
  teams?: Team[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
  compact?: boolean
}) {
  const [loadedTeams, setLoadedTeams] = useState<Team[]>([])
  const [knownStudents, setKnownStudents] = useState<Record<string, KnownStudent>>({})
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const availableTeams = teams || loadedTeams

  useEffect(() => {
    if (teams) return
    let cancelled = false
    void (async () => {
      try {
        const first = await listTeams({ organizationId, page: 1, pageSize: 100 })
        const pages = await Promise.all(Array.from({ length: Math.max(0, first.totalPages - 1) }, (_, index) => listTeams({ organizationId, page: index + 2, pageSize: 100 })))
        if (!cancelled) setLoadedTeams([...first.data, ...pages.flatMap(result => result.data)])
      } catch {
        if (!cancelled) setLoadedTeams([])
      }
    })()
    return () => { cancelled = true }
  }, [organizationId, teams])

  const remember = useCallback((participants: TrainingSetupParticipant[]) => {
    setKnownStudents(current => Object.fromEntries([
      ...Object.entries(current),
      ...participants.map(participant => [String(participant.userId), {
        userId: String(participant.userId),
        displayName: participant.displayName,
        username: participant.username,
        avatar: participant.avatar,
        teamNames: participant.teamNames,
        action: participant.action,
      }]),
    ]))
  }, [])

  const addParticipants = (participants: TrainingSetupParticipant[]) => {
    remember(participants)
    onChange([...new Set([...selectedIds, ...participants.map(item => String(item.userId))])])
  }

  const toggle = (userId: string, checked: boolean) => onChange(checked
    ? [...new Set([...selectedIds, userId])]
    : selectedIds.filter(id => id !== userId))

  return <section className={styles.picker} aria-label="选择学生">
    <header><div><strong>学生名单</strong><span>已选择 {selectedIds.length} 人</span></div>{selectedIds.length > 0 && <Button size="sm" variant="ghost" onClick={() => onChange([])}>清空已选</Button>}</header>

    {selectedIds.length > 0 && <div className={styles.rows}>
      {selectedIds.map(userId => {
        const student = knownStudents[userId]
        const name = student?.displayName || `学生 ${userId}`
        return <div className={styles.row} key={userId}>
          <Input type="checkbox" aria-label={`移除${name}`} checked={selected.has(userId)} onChange={event => toggle(userId, event.target.checked)} />
          <UserAvatar className={styles.avatar} avatar={student?.avatar} username={student?.username} name={name} size="sm" decorative />
          <span className={styles.studentInfo}><strong>{name}</strong><small>@{student?.username || '已选择'}</small></span>
          <span className={styles.selectedStatus}>已在名单</span>
        </div>
      })}
    </div>}

    <TrainingParticipantPicker
      candidateScope={{ organizationId }}
      teams={availableTeams}
      selectedUserIds={selectedIds}
      targetLabel="名单"
      onCandidate={candidate => addParticipants([candidate])}
      onTeamParticipants={(_team, participants) => addParticipants(participants)}
      onCandidatesLoaded={remember}
      compact={compact}
    />
  </section>
}
