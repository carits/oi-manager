'use client'

import { Input, Select } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import {
  ActivitySubmissionTable,
  ActivitySubmissionFilters,
  activityProblemLabel,
  type ActivitySubmissionRow,
} from '@/features/activity-content'
import { JUDGE_RESULT_OPTIONS, LANGUAGE_OPTIONS, getLanguageLabel, judgeResultLabel } from '@/lib/judge-constants'
import { isContestFinished, type ContestInfo, type ContestProblem, type SubmissionRow } from '../../model/types'
import styles from '../ContestWorkspace.module.css'

interface ContestSubmissionPanelProps {
  contest: ContestInfo
  problems: ContestProblem[]
  submissions: SubmissionRow[]
  submissionsPage: number
  submissionsTotal: number
  filterProblemId: string
  setFilterProblemId: (value: string) => void
  filterUsername: string
  setFilterUsername: (value: string) => void
  filterResult: string
  setFilterResult: (value: string) => void
  filterLanguage: string
  setFilterLanguage: (value: string) => void
  setSubmissionsPage: (value: number | ((page: number) => number)) => void
  resetFilters: () => void
  onViewSubmission: (id: number) => void
  onLanguageClick: (id: number) => void
  onOpenProblem: (id: string) => void
  loading?: boolean
  error?: string | null
  onRetry?: () => void
}

function resultTone(result: string | null): ActivitySubmissionRow['resultTone'] {
  if (!result || result === 'queuing' || result === 'judging') return 'pending'
  if (['accepted', 'ac'].includes(result.toLowerCase())) return 'success'
  if (['tle', 'mle', 'pe', 'ole'].includes(result.toLowerCase())) return 'warning'
  return 'danger'
}

export function ContestSubmissionPanel(props: ContestSubmissionPanelProps) {
  const {
    contest,
    problems,
    submissions,
    submissionsPage,
    submissionsTotal,
    filterProblemId,
    setFilterProblemId,
    filterUsername,
    setFilterUsername,
    filterResult,
    setFilterResult,
    filterLanguage,
    setFilterLanguage,
    setSubmissionsPage,
    resetFilters,
    onViewSubmission,
    onLanguageClick,
    onOpenProblem,
    loading,
    error,
    onRetry,
  } = props
  const hideOiResults = contest.format === 'oi' && !contest.isAdmin && !isContestFinished(contest)
  const hideProblemSource = !contest.isAdmin && !contest.problemIdVisible && !isContestFinished(contest)
  const scoreBased = contest.format === 'oi' || contest.format === 'ioi'
  const pageCount = Math.ceil(submissionsTotal / 50)
  const change = (setter: (value: string) => void, value: string) => {
    setter(value)
    setSubmissionsPage(1)
  }
  const rows: ActivitySubmissionRow[] = submissions.map(submission => ({
    id: submission.id,
    problemId: submission.contestProblemId,
    problemLabel: submission.problemOrderIndex == null ? null : activityProblemLabel(submission.problemOrderIndex),
    user: contest.isAdmin ? {
      id: submission.userId,
      displayName: submission.userName || submission.username,
      username: submission.username,
      avatar: submission.avatar,
    } : null,
    resultLabel: submission.hidden || submission.displayResult === 'pending'
      ? '已提交'
      : submission.result
        ? judgeResultLabel(submission.result)
        : '-',
    result: submission.hidden ? null : submission.displayResult === 'pending' ? 'pending' : submission.result,
    resultTone: submission.hidden ? 'neutral' : resultTone(submission.result),
    score: submission.hidden ? null : submission.score,
    timeUsed: submission.hidden ? null : submission.timeUsed,
    memoryUsed: submission.hidden ? null : submission.memoryUsed,
    codeLength: submission.codeLength,
    languageLabel: getLanguageLabel(submission.language),
    createdAt: submission.createdAt,
  }))

  const filters = <ActivitySubmissionFilters
    label="比赛评测记录筛选"
    activeCount={[filterProblemId, filterUsername, filterResult, filterLanguage].filter(Boolean).length}
    onReset={resetFilters}
    primaryFilter={!hideProblemSource ? <label>
      <span>题目</span>
      <Select aria-label="题目" value={filterProblemId} onChange={event => change(setFilterProblemId, event.target.value)}>
        <option value="">全部题目</option>
        {problems.map(problem => <option key={problem.id} value={problem.id}>{activityProblemLabel(problem.orderIndex ?? 0)}</option>)}
      </Select>
    </label> : undefined}
  >
    {contest.isAdmin && <label>
      <span>用户名</span>
      <Input aria-label="用户名" value={filterUsername} onChange={event => change(setFilterUsername, event.target.value)} placeholder="搜索用户名" />
    </label>}
    {!hideOiResults && <label>
      <span>评测结果</span>
      <Select aria-label="评测结果" value={filterResult} onChange={event => change(setFilterResult, event.target.value)}>
        {JUDGE_RESULT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部结果'}</option>)}
      </Select>
    </label>}
    <label>
      <span>语言</span>
      <Select aria-label="语言" value={filterLanguage} onChange={event => change(setFilterLanguage, event.target.value)}>
        {LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部语言'}</option>)}
      </Select>
    </label>
  </ActivitySubmissionFilters>

  return <div className={styles.surface}>
    {error && <LoadError compact message={error} onRetry={onRetry || (() => undefined)} />}
    {loading && !submissions.length
      ? <SkeletonRegion rows={6} label="评测记录正在准备" />
      : <ActivitySubmissionTable
          rows={rows}
          filters={filters}
          loading={loading}
          showProblem={!hideProblemSource}
          showUser={contest.isAdmin}
          showScore={scoreBased}
          showPerformance={!hideOiResults}
          showCodeLength
          onOpen={id => onViewSubmission(Number(id))}
          onOpenLanguage={id => onLanguageClick(Number(id))}
          onOpenProblem={id => onOpenProblem(String(id))}
          page={submissionsPage}
          pageCount={pageCount}
          onPageChange={setSubmissionsPage}
        />}
  </div>
}
