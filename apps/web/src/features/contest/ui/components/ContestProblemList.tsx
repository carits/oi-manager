import { ActivityProblemList, ActivityProblemStatus, formatActivityAverageScore, formatActivityScore } from '@/features/activity-content'
import { judgeResultLabel } from '@/lib/judge-constants'
import { isContestFinished, type ContestInfo, type ProblemListEntry } from '../../model/types'
import { contestProblemSource, contestProblemTitle } from '../problem-label'

function activeResult(problem: ProblemListEntry) {
  return problem.displayStatus || problem.latestResult || problem.bestResult || null
}

export function contestProblemVerdict(problem: ProblemListEntry, contest: ContestInfo) {
  if (!problem.hasSubmitted) return null
  const result = activeResult(problem)
  if (contest.format === 'icpc') {
    return problem.hasAccepted ? 'AC' : result || 'SUBMITTED'
  }
  if (result === 'judging' || result === 'queuing') return 'JUDGING'
  if (!isContestFinished(contest) && !contest.isAdmin) return 'SUBMITTED'
  return result || (problem.hasAccepted ? 'AC' : 'SUBMITTED')
}

function renderStatus(problem: ProblemListEntry, contest: ContestInfo) {
  const verdict = contestProblemVerdict(problem, contest)
  if (!verdict) return null
  const label = verdict === 'SUBMITTED' ? 'Submitted' : judgeResultLabel(verdict)
  return <ActivityProblemStatus verdict={verdict} label={label} />
}

function renderTeacherStatus(problem: ProblemListEntry, contest: ContestInfo) {
  const stats = problem.teacherStats
  if (!contest.isAdmin || !stats) return null
  const label = contest.format === 'icpc' ? 'AC' : '满分'
  const count = contest.format === 'icpc' ? stats.acceptedCount : stats.fullScoreCount
  return <span>{label} {count} / {stats.participantCount}</span>
}

function renderTeacherScore(problem: ProblemListEntry, contest: ContestInfo) {
  const stats = problem.teacherStats
  if (!contest.isAdmin || !stats) return null
  if (contest.format === 'icpc') return <span>提交 {stats.submittedCount} / {stats.participantCount}</span>
  return <span>平均 {formatActivityAverageScore(stats.averageScore)}</span>
}

function renderScore(problem: ProblemListEntry, contest: ContestInfo) {
  if (contest.isAdmin && problem.teacherStats) return renderTeacherScore(problem, contest)
  if (contest.format === 'icpc') return null
  if (!problem.hasSubmitted) return null
  const result = activeResult(problem)
  if (result === 'judging' || result === 'queuing') return null
  if (!isContestFinished(contest) && !contest.isAdmin) return null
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
      ? <a href={source.href} target={source.external ? "_blank" : undefined} rel={source.external ? "noopener noreferrer" : undefined} onClick={event => event.stopPropagation()}>{source.value}</a>
      : <span>{source.value}</span>
  }

  return <ActivityProblemList
    problems={problemListData.map(problem => ({
      id: problem.id,
      orderIndex: problem.orderIndex,
      title: contestProblemTitle(problem),
      source: renderSource(problem),
      status: contest.isAdmin && problem.teacherStats ? renderTeacherStatus(problem, contest) : renderStatus(problem, contest),
      score: contest.isAdmin && problem.teacherStats ? renderTeacherScore(problem, contest) : renderScore(problem, contest),
    }))}
    heading="题目列表"
    subtitle="按比赛顺序排列"
    statusHeading={contest.isAdmin ? (contest.format === 'icpc' ? '通过' : '满分') : '状态'}
    resultHeading={contest.isAdmin ? '统计' : '成绩 / 统计'}
    showStatus
    showResult={contest.format !== 'icpc' || contest.isAdmin}
    emptyText={contest.type === 'homework' ? '当前作业尚未添加题目。' : '当前比赛尚未添加题目。'}
    onSelect={id => onSelectProblem(String(id))}
  />
}
