'use client'

import {
  ActivitySolutionPanel,
  type ActivitySolution,
} from '@/features/activity-content'
import type { ContestInfo, ContestProblem } from '../../model/types'

interface SolutionData {
  content: string
  visible: boolean
  source?: 'contest' | 'problem'
  solutionType?: string
  solutionPdfUrl?: string
  fileUrl?: string | null
  format?: string
}

interface ContestSolutionPanelProps {
  contest: ContestInfo
  problems: ContestProblem[]
  allSolutions: Record<string, SolutionData>
  onEditSolution?: (problem: ContestProblem, solution: SolutionData) => void
}

export function ContestSolutionPanel({ contest, problems, allSolutions, onEditSolution }: ContestSolutionPanelProps) {
  const trainingFinished = contest.status === 'finished' || new Date() > new Date(contest.endTime)
  const unavailableMessage = !contest.solutionVisible && !trainingFinished && !contest.isAdmin
    ? '题解将在比赛结束后显示'
    : undefined
  const sources = new Map<string, { problem: ContestProblem; solution: SolutionData }>()
  const solutions: ActivitySolution[] = problems.flatMap(problem => {
    const solution = allSolutions[problem.id]
    const fileUrl = solution?.fileUrl || solution?.solutionPdfUrl || null
    const format = solution?.format === 'pdf' || solution?.solutionType === 'pdf' ? 'pdf' as const : 'markdown' as const
    if (!solution || (!solution.content && !(format === 'pdf' && fileUrl))) return []
    const id = problem.id
    sources.set(id, { problem, solution })
    return [{
      id,
      problem: {
        id: problem.id,
        orderIndex: problem.orderIndex ?? 0,
        alias: problem.alias,
        title: problem.problemTitle || problem.alias || '当前题目',
      },
      label: problem.alias || problem.problemTitle || '题解',
      format,
      content: solution.content,
      fileUrl,
      sourceLabel: solution.source === 'problem' ? '原题目题解' : null,
    }]
  })
  return <ActivitySolutionPanel
    solutions={solutions}
    unavailableMessage={unavailableMessage}
    onEdit={contest.isAdmin && onEditSolution ? solution => {
      const source = sources.get(String(solution.id))
      if (source) onEditSolution(source.problem, source.solution)
    } : undefined}
  />
}
