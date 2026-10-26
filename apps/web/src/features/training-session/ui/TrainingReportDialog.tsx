'use client'

import { useEffect, useState } from 'react'
import type { TrainingReport } from '@oi-manager/contracts'
import { DetailDialog } from '@/components/ui/Dialogs'
import { Select } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { EmptyState } from '@/components/ui/EmptyState'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingReport, getTrainingPeerProgress } from '../api/trainingSessionApi'
import { TrainingProgressMatrix } from './TrainingProgressMatrix'
import styles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>

export function TrainingReportDialog({ sessionId, onClose, onOpenCell, onSelectProblem }: {
  sessionId: string
  onClose: () => void
  onOpenCell: (ranking: Ranking, entry: Ranking['entries'][number], problem: Ranking['problems'][number]) => void
  onSelectProblem: (ranking: Ranking, problem: Ranking['problems'][number]) => void
}) {
  const [report, setReport] = useState<TrainingReport>()
  const [scope, setScope] = useState<{ stageId?: string; groupId?: string }>({})
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    void getTrainingReport(sessionId, { ...scope, page, keyword }).then(value => {
      if (current) setReport(value)
    }).catch(reason => {
      if (current) setError(publicErrorMessage(reason, '训练报告加载失败'))
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [keyword, page, retry, scope, sessionId])

  const ranking = !error && (!scope.groupId || report?.ranking?.groupId === scope.groupId) ? report?.ranking : null
  const selectedKey = scope.groupId || report?.ranking?.groupId || ''
  return <DetailDialog isOpen onClose={onClose} title="训练报告" size="xl" description="各阶段、各分组分别统计；保留各组赛制，不合并不同赛制的名次。">
    {report && <>
      <p>{report.rounds.length} 个阶段 · {report.groups.length} 个分组；人数为各组已确认成员，不包含待接受邀请。</p>
      <label className={styles.reportScope}>阶段与分组
        <Select aria-label="报告阶段与分组" value={selectedKey} onChange={event => {
          const selected = report.groups.find(group => group.groupId === event.target.value)
          if (!selected) return
          setScope({ stageId: selected.stageId, groupId: selected.groupId })
          setPage(1)
          setKeyword('')
        }}>
          {report.groups.map(group => <option key={group.groupId} value={group.groupId}>
            {group.stageName} / {group.groupName} · {group.format} · {group.participantCount} 人 · {group.problemCount} 题
          </option>)}
        </Select>
      </label>
    </>}
    {error && <LoadError compact message={error} onRetry={() => setRetry(value => value + 1)} />}
    {loading && <p role="status">正在加载报告…</p>}
    {!loading && !error && report && !report.groups.length && <EmptyState compact title="还没有阶段报告" description="添加阶段后可在这里查看每组的完成情况。" />}
    {ranking && <TrainingProgressMatrix
      key={`${ranking.stageId}:${ranking.groupId}`}
      sessionId={sessionId}
      ranking={ranking}
      manager
      onSearch={value => { setKeyword(value); setPage(1) }}
      onPageChange={setPage}
      onOpenCell={(entry, problem) => onOpenCell(ranking, entry, problem)}
      onSelectProblem={problem => onSelectProblem(ranking, problem)}
    />}
  </DetailDialog>
}
