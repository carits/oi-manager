'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { activityProblemLabel } from '@/features/activity-content'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingGroupContent, getTrainingPeerProgress } from '../api/trainingSessionApi'
import { trainingProblemStatus } from '../model/trainingProblemStatus'
import styles from './TrainingProblemList.module.css'

type Progress = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Content = Awaited<ReturnType<typeof getTrainingGroupContent>>
type ProblemRow = Content['items'][number] & { id: string }

export function TrainingProblemList({ sessionId, stageId, groupId, manager, contentRevision, progress, progressError, onRetryProgress, onSelect }: {
  sessionId: string | number
  stageId: string
  groupId: string
  manager: boolean
  contentRevision: number
  progress?: Progress
  progressError: string
  onRetryProgress: () => void
  onSelect: (id: string) => void
}) {
  const [content, setContent] = useState<Content>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setContent(undefined)
    setError('')
    void getTrainingGroupContent(String(sessionId), { stageId: String(stageId), groupId: String(groupId) }).then(value => {
      if (active) setContent(value)
    }).catch(reason => {
      if (active) setError(publicErrorMessage(reason, '题目列表加载失败'))
    })
    return () => { active = false }
  }, [contentRevision, groupId, revision, sessionId, stageId])

  if (error) return <LoadError compact message={error} onRetry={() => setRevision(value => value + 1)} />
  if (!content) return <SkeletonRegion rows={6} label="题目列表正在准备" />
  const rows: ProblemRow[] = content.items.map(problem => ({ ...problem, id: problem.sessionProblemId }))
  const columns: DataTableColumn<ProblemRow>[] = [
    { key: 'status', label: '状态', width: '160px', render: problem => {
      const aggregate = progress?.problems.find(item => item.sessionProblemId === problem.sessionProblemId)
      const cell = progress?.viewerCells?.find(item => item.sessionProblemId === problem.sessionProblemId)
      const available = Boolean(!progressError && progress && (manager ? aggregate : progress.viewerCells !== null && Boolean(cell)))
      const status = manager && aggregate
        ? { label: `${aggregate.currentFullCount} / ${progress!.total}`, tone: 'neutral' }
        : progress ? trainingProblemStatus(progress.format, cell) : { label: '', tone: 'neutral' }
      return <span className={styles.status} data-tone={available ? status.tone : 'neutral'} title={manager ? '已完成人数 / 已确认人数' : undefined}>
        {available ? status.label : progressError || progress ? '状态暂不可用' : '正在读取状态'}
      </span>
    } },
    { key: 'orderIndex', label: '序号', width: '64px', className: styles.ordinal,
      render: problem => activityProblemLabel(problem.orderIndex) },
    { key: 'source', label: '来源', width: '160px', render: problem =>
      <span className={styles.source} title={`${ojPlatformDisplayName(problem.source.platform)} ${problem.source.problemId}`}>
        {problem.source.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.source.platform)} {problem.source.problemId}
      </span> },
    { key: 'title', label: '标题', render: problem => {
      const title = problem.alias || problem.title
      return <Button className={styles.title} variant="ghost" title={title}
        onClick={() => onSelect(String(problem.sessionProblemId))}>{title}</Button>
    } },
  ]
  return <div className={styles.surface}>
    {progressError && <LoadError compact message={progressError} onRetry={onRetryProgress} />}
    <DataTable data={rows} columns={columns} rowKey={problem => problem.id}
      caption="训练题目列表" emptyText="当前分组没有题目。" />
  </div>
}
