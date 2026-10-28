import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { activityProblemLabel } from '@/features/activity-content'
import type { AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

export interface AssignmentProblemCatalogProps {
  problems: readonly AssignmentProblem[]
  onOpen?: (problem: AssignmentProblem) => void
  renderAction?: (problem: AssignmentProblem, index: number, open: () => void) => ReactNode
  renderMeta?: (problem: AssignmentProblem, index: number) => ReactNode
}

/** Read-only assignment problem presentation shared by teachers and learners. */
export function AssignmentProblemCatalog({ problems, onOpen, renderAction, renderMeta }: AssignmentProblemCatalogProps) {
  return <div className={styles.problemCards} data-testid="assignment-problem-catalog">
    {problems.map((problem, index) => {
      const open = () => onOpen?.(problem)
      const action = renderAction
        ? renderAction(problem, index, open)
        : onOpen
          ? <Button variant="secondary" onClick={open}>查看题目</Button>
          : null
      return <div className={styles.problemCard} key={problem.id}>
        <span className={styles.problemOrder}>{activityProblemLabel(index)}</span>
        <span className={styles.problemIdentity}>
          <strong>{problem.Problem.problemId} - {problem.titleSnapshot || problem.Problem.title}</strong>
          <span>{problem.Problem.platform} · 目标 {problem.targetScore}/{problem.maxScore}</span>
          {renderMeta?.(problem, index)}
        </span>
        {action}
      </div>
    })}
  </div>
}
