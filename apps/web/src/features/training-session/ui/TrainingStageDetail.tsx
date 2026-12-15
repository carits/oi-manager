'use client'

import { useEffect, useState } from 'react'
import type { TrainingWorkspace, TrainingPeerProgress } from '@oi-manager/contracts'
import { activityDuration, activityPeriod } from '@/lib/activityTime'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { Input } from '@/components/ui/FormControls'
import { activityProblemLabel } from '@/features/activity-content'
import { getTrainingPeerProgress, listTrainingParticipantCandidates } from '../api/trainingSessionApi'
import styles from './TrainingStageDetail.module.css'

type Stage = TrainingWorkspace['session']['Rounds'][number]
type Group = Stage['Groups'][number]
type Props = {
  stage: Stage
  session: TrainingWorkspace['session']
  onClose: () => void
  onView: (groupId: string, problemId?: string) => void
}

function Roster({ group, session }: Pick<Props, 'session'> & { group: Group }) {
  const [names, setNames] = useState(new Map<string, string>())
  const [query, setQuery] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const members = (group.Members || []).filter(m => m.status === 'confirmed' || m.status === 'pending')
  useEffect(() => {
    const selectedUserIds = (group.Members || [])
      .filter(m => m.status === 'confirmed' || m.status === 'pending')
      .flatMap(m => m.Participant?.userId || m.invitedUserId || [])
    if (!selectedUserIds.length) return
    let current = true
    void listTrainingParticipantCandidates({
      sessionId: session.id, organizationId: session.organizationId || undefined,
      teamId: session.organizationId ? undefined : session.teamId || undefined, selectedUserIds,
    }).then(result => {
      if (!current) return
      if (result.ok) setNames(new Map(result.data.items.map(item => [item.userId, item.displayName])))
      else setUnavailable(true)
    }).catch(() => { if (current) setUnavailable(true) })
    return () => { current = false }
  }, [group.Members, session.id, session.organizationId, session.teamId])
  const rows = members.map(m => {
    const username = m.Participant?.User?.username || m.InvitedUser?.username
    const name = names.get(m.Participant?.userId || m.invitedUserId || '') || username || '未记录姓名'
    return { id: m.id, name, username, pending: m.status === 'pending' }
  }).filter(row => (row.name + ' ' + (row.username || '')).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <Input aria-label="搜索学生姓名或账号" placeholder="搜索姓名或账号" value={query} onChange={e => setQuery(e.target.value)} />
    {unavailable && <p role="status">姓名暂不可用，显示已记录的账号。</p>}
    <ul className={styles.members}>{rows.map(row => <li key={row.id}>{row.name}
      {row.pending && '（未确认）'}
      {row.username && row.name !== row.username && <span> @{row.username}</span>}
    </li>)}</ul>
    {!rows.length && <p>{query ? '未找到匹配的学生' : '暂无名单'}</p>}
  </>
}

function GroupReview({ group, stage, session, onView }: Omit<Props, 'onClose'> & { group: Group }) {
  const [progress, setProgress] = useState<TrainingPeerProgress>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState(false)
  const problems = stage.Assignments.filter(a => a.active && a.groupId === group.id).sort((a, b) => a.orderIndex - b.orderIndex)
  const confirmed = group.Members?.filter(m => m.status === 'confirmed').length
  const pending = group.Members?.filter(m => m.status === 'pending').length || 0
  useEffect(() => {
    if (!problems.length) return
    let current = true
    setFailed(false)
    void getTrainingPeerProgress(session.id, stage.id, group.id, { page: 1, pageSize: 1 }).then(result => {
      if (!current) return
      if (result.groupId !== group.id || result.stageId !== stage.id) return setFailed(true)
      setProgress(result)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [session.id, stage.id, group.id, problems.length, retry])
  return <>
    <h3>{group.name} · {group.format} · {confirmed == null ? '人数未记录' : confirmed + ' 人'} · {problems.length} 题</h3>
    {failed && <p role="alert">成绩暂不可用 <Button variant="text" onClick={() => setRetry(n => n + 1)}>重试</Button></p>}
    {problems.length ? <table aria-label="训练题目与成绩" aria-busy={!progress && !failed}>
      <thead><tr><th>训练题目</th><th>本阶段提交人数</th><th>{group.format === 'ACM' ? '当前通过人数' : '当前满分人数'}</th></tr></thead>
      <tbody>{problems.map((item, i) => {
        const stats = progress?.problems.find(p => p.sessionProblemId === item.sessionProblemId)
        const snapshot = item.SessionProblem.titleSnapshot.trim() || item.SessionProblem.Problem.title.trim()
        const title = item.alias?.trim() || item.SessionProblem.alias?.trim() || snapshot
        return <tr key={item.id}>
          <th scope="row"><button type="button" onClick={() => onView(group.id, item.sessionProblemId)}>
            {activityProblemLabel(i)} · {title}
          </button>{title !== snapshot && <small>原题名　{snapshot}</small>}</th>
          <td>{stats?.stageSubmittedCount ?? '—'}</td><td>{stats?.currentFullCount ?? '—'}</td>
        </tr>
      })}</tbody>
    </table> : <p>本组未安排题目。</p>}
    {problems.length > 0 && <p className={styles.note}>提交人数只计本阶段，{group.format === 'ACM' ? '通过' : '满分'}人数按截至本阶段的历次提交计算。</p>}
    <details onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>学生名单{pending > 0 && '（另有 ' + pending + ' 人未确认）'}</summary>
      {open && <Roster session={session} group={group} />}
    </details>
  </>
}

export function TrainingStageDetail({ stage, session, onClose, onView }: Props) {
  const groups = stage.Groups.filter(g => g.status === 'active').sort((a, b) => a.orderIndex - b.orderIndex)
  const [id, setId] = useState(groups[0]?.id)
  const group = groups.find(g => g.id === id) || groups[0]
  const inherit = '继承训练设置'
  return <DetailDialog isOpen onClose={onClose} size="lg" title={stage.name + ' · 已结束'}
    description={activityPeriod(stage.startedAt, stage.endedAt) + ' · 计划时长 ' + activityDuration(stage.timeLimitSeconds)}
    footer={<><Button variant="secondary" onClick={onClose}>关闭</Button>
      {group && <Button onClick={() => onView(group.id)}>查看本组排名</Button>}</>}>
    <div className={styles.review}>
      {groups.length > 1 && <div className={styles.groups} role="group" aria-label="切换分组">
        {groups.map(g => <Button key={g.id} variant={g.id === group.id ? 'primary' : 'secondary'} aria-pressed={g.id === group.id} onClick={() => setId(g.id)}>{g.name}</Button>)}
      </div>}
      {group ? <GroupReview key={group.id} group={group} stage={stage} session={session} onView={onView} /> : <p>未找到已保存的分组。</p>}
      <details><summary>阶段设置</summary>
        <p>题目来源　{stage.problemIdVisible == null ? inherit : stage.problemIdVisible ? '始终显示' : '阶段结束后显示'}</p>
        <p>题解　{stage.solutionReleasePolicy == null ? inherit : stage.solutionReleasePolicy === 'NEVER' ? '不开放' : stage.solutionReleasePolicy === 'ALWAYS' ? '始终显示' : '阶段结束后显示'}</p>
        <p>管理员排名　{stage.includeAdminInRanking == null ? inherit : stage.includeAdminInRanking ? '参与' : '不参与'}</p>
      </details>
    </div>
  </DetailDialog>
}
