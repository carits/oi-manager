'use client'

import { useEffect, useState } from 'react'
import { ActivityProblemList, ActivityProblemStatus, formatActivityAverageScore, type ActivityProblemListItem } from '@/features/activity-content'
import { formatProblemDifficulty } from '@oi-manager/contracts'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingGroupContent, getTrainingPeerProgress } from '../api/trainingSessionApi'
import { trainingProblemStatus } from '../model/trainingProblemStatus'
import { difficultyColorStyle } from '@/features/problem/model/problemDifficultyColors'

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
  const difficultyValues = Object.fromEntries(rows.map(problem => [problem.sessionProblemId, (problem as { difficulty?: string | null }).difficulty])) as Record<string, string | null | undefined>
  const problems: ActivityProblemListItem[] = rows.map(problem => {
    const aggregate = progress?.problems.find(item => item.sessionProblemId === problem.sessionProblemId)
    const cell = progress?.viewerCells?.find(item => item.sessionProblemId === problem.sessionProblemId)
    const available = Boolean(!progressError && progress && (manager ? aggregate : progress.viewerCells !== null && Boolean(cell)))
    const status = manager && aggregate
      ? { label: `${progress?.format === 'ACM' ? 'AC' : '满分'} ${aggregate.currentFullCount} / ${progress!.total}`, tone: 'neutral' }
      : progress ? trainingProblemStatus(progress.format, cell) : { label: '', tone: 'neutral' }
    const managerStats = manager && aggregate
      ? {
          status: <span>{status.label}</span>,
          score: <span>{progress?.format === 'ACM' ? `提交 ${aggregate.stageSubmittedCount} / ${progress.total}` : `平均 ${formatActivityAverageScore(aggregate.averageScore)}`}</span>,
        }
      : null
    const scoreLike = available && status.label.includes('/')
    const difficulty = difficultyValues[problem.sessionProblemId]
    const statusText = available ? status.label : progressError || progress ? '状态暂不可用' : '正在读取状态'
    const statusNode = managerStats?.status || (scoreLike
      ? undefined
      : available && status.label
        ? <ActivityProblemStatus verdict={status.label} />
        : <span>{statusText}</span>)
    return {
      id: problem.id,
      orderIndex: problem.orderIndex,
      title: problem.alias || problem.title,
      source: <span>{problem.source.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.source.platform)} · {problem.source.problemId}</span>,
       meta: difficulty ? <span>难度 <span style={difficultyColorStyle(difficulty)}>{formatProblemDifficulty(difficulty)}</span></span> : undefined,
      status: statusNode,
      score: managerStats?.score || (scoreLike ? <span>{status.label}</span> : undefined),
    }
  })

  return <>
    {progressError && <LoadError compact message={progressError} onRetry={onRetryProgress} />}
    <ActivityProblemList
      problems={problems}
      heading="题目列表"
      subtitle="按训练顺序排列"
      statusHeading={manager ? (progress?.format === 'ACM' ? '通过' : '满分') : '状态'}
      resultHeading={manager ? '统计' : '成绩 / 统计'}
      showStatus
      showResult={manager || progress?.format !== 'ACM'}
      emptyText="当前分组尚未添加题目。"
      onSelect={problemId => onSelect(String(problemId))}
    />
  </>
}
