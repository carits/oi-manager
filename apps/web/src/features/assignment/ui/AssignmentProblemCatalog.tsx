import type { ReactNode } from 'react'
import { activityProblemLabel } from '@/features/activity-content'
import { getOjPlatformLabel } from '@/lib/oj-platforms'
import { Button } from '@/components/ui/Button'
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
      const title = problem.titleSnapshot || problem.Problem.title
      const action = renderAction ? renderAction(problem, index, open) : null
      return <div className={styles.problemCard} key={problem.id}>
        <span className={styles.problemIdentity}>
          {onOpen
            ? <Button variant="text" type="button" className={styles.problemLinkButton} onClick={open} title="打开题目"><strong>{activityProblemLabel(index)} - {title}</strong></Button>
            : <strong>{activityProblemLabel(index)} - {title}</strong>}
          <span>{getOjPlatformLabel(problem.Problem.platform)} {problem.Problem.problemId} · 目标 {problem.targetScore}/{problem.maxScore}</span>
          {renderMeta?.(problem, index)}
        </span>
        {action}
      </div>
    })}
  </div>
}
