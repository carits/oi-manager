'use client'

import { useResource } from '@/hooks/useResource'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { Input, Select } from '@/components/ui/FormControls'
import { ActivitySubmissionTable, activityProblemLabel, type ActivitySubmissionRow } from '@/features/activity-content'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/features/auth'
import { listAssignmentSubmissions } from '../api/assignmentApi'
import type { AssignmentSubmissionList } from '@oi-manager/contracts'
import { assignmentProblemTitle, type AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'
import { judgeResultLabel } from '@/lib/judge-constants'

function resultLabel(value?: string | null) {
  return value ? judgeResultLabel(value) : '已提交'
}

function resultTone(value?: string | null): ActivitySubmissionRow['resultTone'] {
  const normalized = value?.toLowerCase()
  if (normalized === 'accepted') return 'success'
  if (normalized === 'judging' || normalized === 'queued' || normalized === 'pending_review') return 'pending'
  if (normalized === 'tle' || normalized === 'mle' || normalized === 'ole') return 'warning'
  if (!normalized) return 'pending'
  return 'danger'
}

export function AssignmentSubmissionPanel({
  assignmentId,
  problems,
  onOpen,
  onOpenProblem,
}: {
  assignmentId: string
  problems: readonly AssignmentProblem[]
  onOpen: (id: number) => void
  onOpenProblem: (problemId: number) => void
}) {
  const { sessionKey } = useAuth()
  const { searchParams, updateQuery } = useUrlQuery()
  const page = Math.max(1, Number(searchParams.get('page') || 1) || 1)
  const problemId = searchParams.get('problemId') || ''
  const username = searchParams.get('username') || ''
  const result = searchParams.get('result') || ''
  const language = searchParams.get('language') || ''
  const query = new URLSearchParams({ page: String(page), pageSize: '20', problemId, username, result, language }).toString()
  const resource = useResource<AssignmentSubmissionList>(
    `/api/assignments/${assignmentId}/submissions?${query}`,
    { sessionKey, isEmpty: () => false, dedupingInterval: 5000 },
  )
  const rows: ActivitySubmissionRow[] = (resource.data?.submissions || []).map(item => ({
    id: item.id,
    problemId: item.assignmentProblemId,
    problemLabel: activityProblemLabel(item.orderIndex),
    problemTitle: item.problemTitle,
    user: item.user,
    resultLabel: resultLabel(item.result),
    result: item.result,
    resultTone: resultTone(item.result),
    score: item.score,
    timeUsed: item.timeUsed,
    memoryUsed: item.memoryUsed,
    codeLength: item.codeLength,
    languageLabel: item.language,
    createdAt: item.createdAt,
  }))
  const reset = () => updateQuery({ problemId: null, username: null, result: null, language: null, page: null })
  return <div className={styles.assignmentSubmissionPanel}>
    <div className={styles.assignmentSubmissionFilters}>
      <Select aria-label="筛选题目" value={problemId} onChange={event => updateQuery({ problemId: event.target.value, page: null })}>
        <option value="">全部题目</option>
        {problems.map((problem, index) => <option key={problem.id} value={problem.id}>{activityProblemLabel(index)} - {assignmentProblemTitle(problem)}</option>)}
      </Select>
      <Input aria-label="搜索用户" placeholder="姓名或用户名" value={username} onChange={event => updateQuery({ username: event.target.value, page: null })} />
      <Select aria-label="筛选结果" value={result} onChange={event => updateQuery({ result: event.target.value, page: null })}>
        <option value="">全部结果</option><option value="accepted">Accepted</option><option value="wa">Wrong Answer</option><option value="judging">Judging</option>
      </Select>
      <Input aria-label="筛选语言" placeholder="语言" value={language} onChange={event => updateQuery({ language: event.target.value, page: null })} />
      <Button variant="secondary" onClick={reset}>重置</Button>
    </div>
    <ActivitySubmissionTable
      rows={rows}
      loading={resource.isLoading || resource.isValidating}
      emptyMessage={resource.error ? '提交记录加载失败，请重试' : '暂无评测记录'}
      showUser
      showCodeLength
      onOpen={id => onOpen(Number(id))}
      onOpenProblem={id => onOpenProblem(Number(id))}
      page={resource.data?.page || page}
      pageCount={resource.data?.totalPages || 0}
      onPageChange={nextPage => updateQuery({ page: nextPage <= 1 ? null : String(nextPage) })}
    />
  </div>
}
