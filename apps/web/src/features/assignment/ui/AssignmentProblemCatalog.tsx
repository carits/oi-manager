import type { ReactNode } from 'react'
import { ActivityProblemList } from '@/features/activity-content'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { assignmentProblemTitle, type AssignmentProblem } from '../model/types'

export interface AssignmentProblemCatalogProps {
  problems: readonly AssignmentProblem[]
  onOpen?: (problem: AssignmentProblem) => void
  renderStatus?: (problem: AssignmentProblem, index: number) => ReactNode
  renderScore?: (problem: AssignmentProblem, index: number) => ReactNode
  renderMeta?: (problem: AssignmentProblem, index: number) => ReactNode
  statusHeading?: string
  resultHeading?: string
}

/** Read-only assignment problem presentation shared by teachers and learners. */
export function AssignmentProblemCatalog({ problems, onOpen, renderStatus, renderScore, renderMeta, statusHeading, resultHeading }: AssignmentProblemCatalogProps) {
  return <ActivityProblemList
    problems={problems.map((problem, index) => ({
      id: problem.id,
      orderIndex: problem.orderIndex ?? index,
      title: assignmentProblemTitle(problem),
      source: <span>{ojPlatformDisplayName(problem.Problem.platform)} · {problem.Problem.problemId}</span>,
      meta: renderMeta?.(problem, index),
      status: renderStatus?.(problem, index),
      score: renderScore?.(problem, index),
    }))}
    heading="题目列表"
    subtitle="按作业顺序排列"
    statusHeading={statusHeading}
    resultHeading={resultHeading}
    showStatus={Boolean(renderStatus)}
    showResult={Boolean(renderScore)}
    emptyText="当前作业尚未添加题目。"
    onSelect={onOpen ? id => {
      const problem = problems.find(item => String(item.id) === String(id))
      if (problem) onOpen(problem)
    } : undefined}
  />
}
