import { ActivityProblemList } from '@/features/activity-content'
import type { ContestInfo, ProblemListEntry } from '../../model/types'
import { contestProblemSource, contestProblemTitle } from '../problem-label'
import styles from '../ContestWorkspace.module.css'

const RESULT_LABEL_MAP: Record<string, string> = {
  accepted: 'Accepted', submitted: 'Submitted', queuing: 'Submitted', judging: 'Judging',
  wa: 'Wrong Answer', tle: 'Time Limit Exceeded', mle: 'Memory Limit Exceeded',
  re: 'Runtime Error', ce: 'Compilation Error', pe: 'Presentation Error',
  ole: 'Output Limit Exceeded', pending_review: 'Judging', remote_unavailable: 'Judge Error',
  judge_failed: 'Judge Error', unknown_error: 'Judge Error', submit_failed: 'Submit Failed',
}

function scoreClass(score: number, max: number) {
  if (score >= max) return styles.problemStatusAccepted
  if (score > 0) return styles.problemStatusPartial
  return styles.problemStatusMuted
}

function renderStatus(problem: ProblemListEntry, contest: ContestInfo) {
  if (!problem.hasSubmitted) return <span className={styles.problemStatusEmpty}>未提交</span>
  if (contest.format === 'oi') {
    if (contest.runtimeStatus !== 'finished' && !contest.isAdmin) {
      return <span className={[styles.problemStatus, styles.problemStatusSubmitted].join(' ')}>Submitted</span>
    }
    const score = problem.bestScore ?? 0
    const max = problem.points ?? 100
    return <span className={[styles.problemScore, scoreClass(score, max)].join(' ')}>{score} / {max}</span>
  }
  if (contest.format === 'ioi') {
    const status = problem.displayStatus || problem.latestResult || problem.bestResult
    if (status === 'judging' || status === 'queuing') {
      return <span className={[styles.problemStatus, styles.problemStatusSubmitted].join(' ')}>Judging</span>
    }
    const score = problem.bestScore ?? 0
    const max = problem.points ?? 100
    return <span className={[styles.problemScore, scoreClass(score, max)].join(' ')}>{score} / {max}</span>
  }
  const status = problem.displayStatus || (problem.hasAccepted ? 'accepted' : problem.latestResult || problem.bestResult || 'submitted')
  const label = RESULT_LABEL_MAP[status] || 'Status Pending'
  const tone = status === 'accepted'
    ? styles.problemStatusAccepted
    : status === 'submitted' || status === 'queuing' || status === 'judging'
      ? styles.problemStatusSubmitted
      : styles.problemStatusFailed
  return <span className={[styles.problemStatus, tone].join(' ')}>{label}</span>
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
  const sourceVisible = !problemListData.some(problem => problem.problemSourceHidden || problem.problemIdentityHidden)
  const renderSource = (problem: ProblemListEntry) => {
    const source = contestProblemSource(problem, basePath, canViewCanonicalProblems)
    if (!source) return null
    if (source.href) {
      return <a href={source.href} target="_blank" rel="noopener noreferrer">{source.value}</a>
    }
    return <span>{source.value}</span>
  }

  return <ActivityProblemList
    problems={problemListData.map(problem => ({
      id: problem.id,
      orderIndex: problem.orderIndex,
      title: contestProblemTitle(problem),
      status: renderStatus(problem, contest),
      source: renderSource(problem),
    }))}
    sourceVisible={sourceVisible}
    heading="题目清单"
    subtitle="按比赛顺序排列"
    emptyText={contest.type === 'homework' ? '暂无作业题目' : '暂无比赛题目'}
    onSelect={id => onSelectProblem(String(id))}
  />
}
