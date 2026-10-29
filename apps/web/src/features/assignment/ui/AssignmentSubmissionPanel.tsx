'use client'

import { useState } from 'react'
import { useResource } from '@/hooks/useResource'
import { Input, Select } from '@/components/ui/FormControls'
import { ActivitySubmissionTable, activityProblemLabel, type ActivitySubmissionRow } from '@/features/activity-content'
import { Button } from '@/components/ui/Button'
import { useAuth } from '@/features/auth'
import { listAssignmentSubmissions } from '../api/assignmentApi'
import type { AssignmentSubmissionList } from '@oi-manager/contracts'
import type { AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

const RESULT_LABELS: Record<string, string> = {
  accepted: 'Accepted', wa: 'Wrong Answer', tle: 'Time Limit Exceeded', mle: 'Memory Limit Exceeded',
  re: 'Runtime Error', ce: 'Compilation Error', pe: 'Presentation Error', ole: 'Output Limit Exceeded',
  queued: 'Submitted', judging: 'Judging', pending_review: 'Judging', judge_failed: 'Judge Error',
}

function resultLabel(value?: string | null) {
  if (!value) return 'Submitted'
  return RESULT_LABELS[value.toLowerCase()] || value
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
  const [page, setPage] = useState(1)
  const [problemId, setProblemId] = useState('')
  const [username, setUsername] = useState('')
  const [result, setResult] = useState('')
  const [language, setLanguage] = useState('')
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
  const reset = () => { setProblemId(''); setUsername(''); setResult(''); setLanguage(''); setPage(1) }
  return <div className={styles.assignmentSubmissionPanel}>
    <div className={styles.assignmentSubmissionFilters}>
      <Select aria-label="筛选题目" value={problemId} onChange={event => { setProblemId(event.target.value); setPage(1) }}>
        <option value="">全部题目</option>
        {problems.map((problem, index) => <option key={problem.id} value={problem.id}>{activityProblemLabel(index)} - {problem.titleSnapshot || problem.Problem.title}</option>)}
      </Select>
      <Input aria-label="搜索用户" placeholder="姓名或用户名" value={username} onChange={event => { setUsername(event.target.value); setPage(1) }} />
      <Select aria-label="筛选结果" value={result} onChange={event => { setResult(event.target.value); setPage(1) }}>
        <option value="">全部结果</option><option value="accepted">Accepted</option><option value="wa">Wrong Answer</option><option value="judging">Judging</option>
      </Select>
      <Input aria-label="筛选语言" placeholder="语言" value={language} onChange={event => { setLanguage(event.target.value); setPage(1) }} />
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
      onPageChange={setPage}
    />
  </div>
}
