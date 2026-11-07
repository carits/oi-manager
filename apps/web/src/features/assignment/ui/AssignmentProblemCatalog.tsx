import type { ReactNode } from 'react'
import { ActivityProblemList } from '@/features/activity-content'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { assignmentProblemTitle, type AssignmentProblem } from '../model/types'

export interface AssignmentProblemCatalogProps {
  problems: readonly AssignmentProblem[]
  onOpen?: (problem: AssignmentProblem) => void
  renderMeta?: (problem: AssignmentProblem, index: number) => ReactNode
}

/** Read-only assignment problem presentation shared by teachers and learners. */
export function AssignmentProblemCatalog({ problems, onOpen, renderMeta }: AssignmentProblemCatalogProps) {
  return <ActivityProblemList
    problems={problems.map((problem, index) => ({
      id: problem.id,
      orderIndex: index,
      title: assignmentProblemTitle(problem),
      source: <span>{ojPlatformDisplayName(problem.Problem.platform)} {problem.Problem.problemId}</span>,
      status: renderMeta?.(problem, index),
    }))}
    onSelect={onOpen ? id => {
      const problem = problems.find(item => String(item.id) === String(id))
      if (problem) onOpen(problem)
    } : undefined}
  />
}
