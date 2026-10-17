'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { TableBody, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import { activityProblemLabel } from '@/features/activity-content'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingGroupContent, getTrainingPeerProgress } from '../api/trainingSessionApi'
import { trainingProblemStatus } from '../model/trainingProblemStatus'
import styles from './TrainingProblemList.module.css'

type Progress = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Content = Awaited<ReturnType<typeof getTrainingGroupContent>>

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
  return <div className={styles.surface}>
    {progressError && <LoadError compact message={progressError} onRetry={onRetryProgress} />}
    <div className={styles.scroll}>
      <TableRoot className={styles.table} aria-label="训练题目列表">
        <colgroup><col width={160} /><col width={64} /><col width={160} /><col /></colgroup>
        <TableHead><TableRow><TableHeaderCell scope="col">状态</TableHeaderCell><TableHeaderCell scope="col">序号</TableHeaderCell><TableHeaderCell scope="col">来源</TableHeaderCell><TableHeaderCell scope="col">标题</TableHeaderCell></TableRow></TableHead>
        <TableBody>{content.items.length ? content.items.map(problem => {
          const aggregate = progress?.problems.find(item => item.sessionProblemId === problem.sessionProblemId)
          const cell = progress?.viewerCells?.find(item => item.sessionProblemId === problem.sessionProblemId)
          const available = Boolean(!progressError && progress && (manager ? aggregate : progress.viewerCells !== null && Boolean(cell)))
          const status = manager && aggregate
            ? { label: `${aggregate.currentFullCount} / ${progress!.total}`, tone: 'neutral' }
            : progress ? trainingProblemStatus(progress.format, cell) : { label: '', tone: 'neutral' }
          const title = problem.alias || problem.title
          return <TableRow key={problem.sessionProblemId}>
            <TableCell><span className={styles.status} data-tone={available ? status.tone : 'neutral'} title={manager ? '已完成人数 / 已确认人数' : undefined}>
              {available ? status.label : progressError || progress ? '状态暂不可用' : '正在读取状态'}
            </span></TableCell>
            <TableCell className={styles.ordinal}>{activityProblemLabel(problem.orderIndex)}</TableCell>
            <TableCell><span className={styles.source} title={`${ojPlatformDisplayName(problem.source.platform)} ${problem.source.problemId}`}>
              {problem.source.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.source.platform)} {problem.source.problemId}
            </span></TableCell>
            <TableCell><Button className={styles.title} variant="ghost" title={title} onClick={() => onSelect(String(problem.sessionProblemId))}>{title}</Button></TableCell>
          </TableRow>
        }) : <TableRow><TableCell colSpan={4} className={styles.empty}>当前分组没有题目。</TableCell></TableRow>}</TableBody>
      </TableRoot>
    </div>
  </div>
}
