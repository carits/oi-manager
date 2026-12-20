'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { ActivityProblemList } from '@/features/activity-content'
import { getOjProblemUrl, ojPlatformDisplayName } from '@/lib/oj-platforms'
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
  const pathname = usePathname() || ''
  const prefix = pathname.match(/^\/(?:org\/[^/]+|personal)(?=\/|$)/)?.[0] || '/personal'
  return <ActivityProblemList
    problems={problems.map((problem, index) => {
      const hasSource = problem.sourceVisible !== false && Boolean(problem.Problem.platform && problem.Problem.problemId)
      const sourceLabel = hasSource
        ? `${problem.Problem.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.Problem.platform)} ${problem.Problem.problemId}`
        : null
      const sourceHref = !hasSource
        ? null
        : problem.Problem.platform === 'carits'
          ? (problem.Problem.id ? `${prefix}/problems/${encodeURIComponent(String(problem.Problem.id))}` : null)
          : getOjProblemUrl(problem.Problem.platform, problem.Problem.problemId)
      const isExternal = problem.Problem.platform !== 'carits'
      return {
        id: problem.id,
        orderIndex: problem.orderIndex ?? index,
        title: assignmentProblemTitle(problem),
        source: sourceLabel
          ? (sourceHref
            ? <a href={sourceHref} target={isExternal ? '_blank' : undefined} rel={isExternal ? 'noopener noreferrer' : undefined} onClick={event => event.stopPropagation()}>{sourceLabel}</a>
            : <span>{sourceLabel}</span>)
          : undefined,
        meta: renderMeta?.(problem, index),
        status: renderStatus?.(problem, index),
        score: renderScore?.(problem, index),
      }
    })}
    heading="题目列表"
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
