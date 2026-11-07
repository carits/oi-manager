import { ActivityProblemList, ActivityProblemStatus, formatActivityScore } from '@/features/activity-content'
import type { ContestInfo, ProblemListEntry } from '../../model/types'
import { contestProblemSource, contestProblemTitle } from '../problem-label'

function activeResult(problem: ProblemListEntry) {
  return problem.displayStatus || problem.latestResult || problem.bestResult || null
}

function renderStatus(problem: ProblemListEntry, contest: ContestInfo) {
  if (!problem.hasSubmitted) return null
  const result = activeResult(problem)
  if (contest.format !== 'icpc') {
    if (result === 'judging' || result === 'queuing') return <ActivityProblemStatus verdict="JUDGING" />
    if (contest.runtimeStatus !== 'finished' && !contest.isAdmin) return <ActivityProblemStatus verdict="SUBMITTED" />
    return null
  }
  return <ActivityProblemStatus verdict={problem.hasAccepted ? 'AC' : result || 'SUBMITTED'} />
}

function renderScore(problem: ProblemListEntry, contest: ContestInfo) {
  if (contest.format === 'icpc') return null
  if (!problem.hasSubmitted) return null
  const result = activeResult(problem)
  if (result === 'judging' || result === 'queuing') return null
  if (contest.runtimeStatus !== 'finished' && !contest.isAdmin) return null
  return <span>{formatActivityScore(problem.bestScore, problem.points ?? 100)}</span>
}

interface ContestProblemListProps {
  problemListData: ProblemListEntry[]
  contest: ContestInfo
  basePath: string
  canViewCanonicalProblems: boolean
  onSelectProblem: (id: string) => void
}

export function ContestProblemList({
  problemListData,
  contest,
  basePath,
  canViewCanonicalProblems,
  onSelectProblem,
}: ContestProblemListProps) {
  const renderSource = (problem: ProblemListEntry) => {
    if (problem.problemSourceHidden || problem.problemIdentityHidden) return null
    const source = contestProblemSource(problem, basePath, canViewCanonicalProblems)
    if (!source) return null
    return source.href
      ? <a href={source.href} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>{source.value}</a>
      : <span>{source.value}</span>
  }

  return <ActivityProblemList
    problems={problemListData.map(problem => ({
      id: problem.id,
      orderIndex: problem.orderIndex,
      title: contestProblemTitle(problem),
      source: renderSource(problem),
      status: renderStatus(problem, contest),
      score: renderScore(problem, contest),
    }))}
    heading="题目列表"
    subtitle="按比赛顺序排列"
    emptyText={contest.type === 'homework' ? '当前作业尚未添加题目。' : '当前比赛尚未添加题目。'}
    onSelect={id => onSelectProblem(String(id))}
  />
}
