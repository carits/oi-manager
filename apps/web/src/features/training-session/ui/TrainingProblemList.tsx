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

export function TrainingProblemList({ sessionId, stageId, groupId, stageLifecycle, manager, contentRevision, progress, progressError, onRetryProgress, onSelect }: {
  sessionId: string | number
  stageId: string
  groupId: string
  stageLifecycle?: 'PENDING' | 'RUNNING' | 'PAUSED' | 'ENDED'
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
  const isPendingStage = stageLifecycle === 'PENDING'
  const isAcm = progress?.format === 'ACM'
  const rows: ProblemRow[] = content.items.map(problem => ({ ...problem, id: problem.sessionProblemId }))
  const difficultyValues = Object.fromEntries(rows.map(problem => [problem.sessionProblemId, (problem as { difficulty?: string | null }).difficulty])) as Record<string, string | null | undefined>
  const problems: ActivityProblemListItem[] = rows.map(problem => {
    const aggregate = !isPendingStage ? progress?.problems.find(item => item.sessionProblemId === problem.sessionProblemId) : undefined
    const cell = !isPendingStage ? progress?.viewerCells?.find(item => item.sessionProblemId === problem.sessionProblemId) : undefined
    const available = Boolean(!isPendingStage && !progressError && progress && (manager ? aggregate : progress.viewerCells !== null && Boolean(cell)))
    const status = manager && aggregate
      ? { label: `${aggregate.currentFullCount} / ${progress!.total}`, tone: 'neutral' }
      : progress && !isPendingStage ? trainingProblemStatus(progress.format, cell) : { label: '', tone: 'neutral' }
    const managerStats = manager && aggregate
      ? {
          status: <span>{status.label}</span>,
          score: isAcm
            ? <span>{aggregate.stageSubmittedCount} 人</span>
            : <span>平均 {formatActivityAverageScore(aggregate.averageScore)}</span>,
          summary: isAcm ? undefined : <span>本阶段提交 {aggregate.stageSubmittedCount} 人</span>,
        }
      : null
    const scoreLike = available && status.label.includes('/')
    const difficulty = difficultyValues[problem.sessionProblemId]
    const statusText = isPendingStage ? '' : available ? status.label : progressError || progress ? '状态暂不可用' : '正在读取状态'
    const statusNode = isPendingStage
      ? undefined
      : managerStats?.status || (scoreLike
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
      score: isPendingStage ? undefined : managerStats?.score || (scoreLike ? <span>{status.label}</span> : undefined),
      summary: isPendingStage ? undefined : managerStats?.summary,
    }
  })

  return <>
    {!isPendingStage && progressError && <LoadError compact message={progressError} onRetry={onRetryProgress} />}
    <ActivityProblemList
      problems={problems}
      heading="题目列表"
      statusHeading={manager ? (isAcm ? '当前通过' : '当前满分') : '我的状态'}
      resultHeading={manager ? (isAcm ? '本阶段提交' : '平均分 / 本阶段提交') : '成绩'}
      showStatus={!isPendingStage}
      showResult={!isPendingStage && (manager || (!isAcm && !progress?.hidden))}
      emptyText="当前分组尚未添加题目。"
      onSelect={problemId => onSelect(String(problemId))}
    />
  </>
}
