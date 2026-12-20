'use client'

import { useEffect, useState } from 'react'
import { ActivityProblemList, ActivityProblemStatus, ActivitySubmissionStat, type ActivityProblemListItem } from '@/features/activity-content'
import { Badge } from '@/components/ui/Badge'
import { formatProblemDifficulty } from '@oi-manager/contracts'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { getOjProblemUrl, ojPlatformDisplayName } from '@/lib/oj-platforms'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingGroupContent, getTrainingPeerProgress } from '../api/trainingSessionApi'
import { trainingProblemStatus } from '../model/trainingProblemStatus'
import { difficultyColorStyle } from '@/features/problem/model/problemDifficultyColors'

type Progress = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Content = Awaited<ReturnType<typeof getTrainingGroupContent>>
type ProblemRow = Content['items'][number] & { id: string }

export function TrainingProblemList({ sessionId, stageId, groupId, stageLifecycle, manager, contentRevision, progress, progressError, problemLinks, onRetryProgress, onSelect }: {
  sessionId: string | number
  stageId: string
  groupId: string
  stageLifecycle?: 'PENDING' | 'RUNNING' | 'PAUSED' | 'ENDED'
  manager: boolean
  contentRevision: number
  progress?: Progress
  progressError: string
  problemLinks?: Record<string, string>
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
  const rows: ProblemRow[] = content.items.map(problem => ({ ...problem, id: problem.sessionProblemId }))
  const difficultyValues = Object.fromEntries(rows.map(problem => [problem.sessionProblemId, (problem as { difficulty?: string | null }).difficulty])) as Record<string, string | null | undefined>
  const problems: ActivityProblemListItem[] = rows.map(problem => {
    const aggregate = !isPendingStage ? progress?.problems.find(item => item.sessionProblemId === problem.sessionProblemId) : undefined
    const cell = !isPendingStage ? progress?.viewerCells?.find(item => item.sessionProblemId === problem.sessionProblemId) : undefined
    const available = Boolean(!isPendingStage && !progressError && progress && (manager ? aggregate : progress.viewerCells !== null && Boolean(cell)))
    const passedCount = aggregate?.currentFullCount ?? 0
    const submittedCount = aggregate ? Math.max(aggregate.stageSubmittedCount, passedCount) : 0
    const status = progress && !isPendingStage && !manager ? trainingProblemStatus(progress.format, cell) : { label: '', tone: 'neutral' }
    const managerStatNode = manager && aggregate
      ? <ActivitySubmissionStat passed={passedCount} submitted={submittedCount} />
      : null
    const scoreLike = !manager && available && status.label.includes('/')
    const difficulty = difficultyValues[problem.sessionProblemId]
    const statusText = isPendingStage ? '' : available ? status.label : progressError || progress ? '状态暂不可用' : '正在读取状态'
    const statusNode = isPendingStage
      ? undefined
      : managerStatNode || (scoreLike
        ? <Badge variant={status.tone === 'success' ? 'success' : status.tone === 'warning' ? 'warning' : 'error'}>{status.label}</Badge>
        : available && status.label
          ? <ActivityProblemStatus verdict={status.label} />
          : available
            ? <span aria-hidden="true" />
            : <span>{statusText}</span>)
    const sourceLabel = `${problem.source.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.source.platform)} ${problem.source.problemId}`
    const sourceHref = problem.source.platform === 'carits'
      ? problemLinks?.[problem.sessionProblemId] || null
      : getOjProblemUrl(problem.source.platform, problem.source.problemId)
    const isExternalSource = problem.source.platform !== 'carits'
    return {
      id: problem.id,
      orderIndex: problem.orderIndex,
      title: problem.alias || problem.title,
      source: sourceHref
        ? <a href={sourceHref} target={isExternalSource ? '_blank' : undefined} rel={isExternalSource ? 'noopener noreferrer' : undefined} onClick={event => event.stopPropagation()}>{sourceLabel}</a>
        : <span>{sourceLabel}</span>,
      meta: difficulty ? <span>难度 <span style={difficultyColorStyle(difficulty)}>{formatProblemDifficulty(difficulty)}</span></span> : undefined,
      status: statusNode,
    }
  })

  return <>
    {!isPendingStage && progressError && <LoadError compact message={progressError} onRetry={onRetryProgress} />}
    <ActivityProblemList
      problems={problems}
      heading="题目列表"
      statusHeading={manager ? '提交统计' : '状态'}
      showStatus={!isPendingStage}
      showResult={false}
      emptyText="当前分组尚未添加题目。"
      onSelect={problemId => onSelect(String(problemId))}
    />
  </>
}
