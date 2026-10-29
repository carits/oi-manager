'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ContestSubmissionListItem } from '@oi-manager/contracts'
import { listContestSubmissions } from '../../api/contestApi'
import { DetailDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { LoadError } from '@/components/ui/LoadError'
import { getLanguageLabel, judgeResultLabel } from '@/lib/judge-constants'
import type { ContestInfo } from '../../model/types'
import { ActivitySubmissionTable, type ActivitySubmissionRow } from '@/features/activity-content'
import styles from './ContestRankingSubmissionsModal.module.css'

interface ContestRankingSubmissionsModalProps {
  isOpen: boolean
  onClose: () => void
  contestId: string
  contest: ContestInfo
  userId: string
  userName?: string
  username?: string
  contestProblemId: string
  problemAlias: string
  onViewSubmission: (id: number) => void
}


export function ContestRankingSubmissionsModal({
  isOpen, onClose, contestId, contest, userId, userName, username, contestProblemId, problemAlias, onViewSubmission,
}: ContestRankingSubmissionsModalProps) {
  const [submissions, setSubmissions] = useState<ContestSubmissionListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scoreBased = contest.format === 'oi' || contest.format === 'ioi'
  const displayName = userName && username && userName !== username ? `${userName}（${username}）` : username || userName || '参赛者'

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await listContestSubmissions(contestId, {
        page: 1,
        pageSize: 50,
        userId,
        problemId: contestProblemId,
      })
      setSubmissions(data.submissions)
    } catch (loadError) {
      setError(publicErrorMessage(loadError, '提交记录获取失败'))
    } finally {
      setLoading(false)
    }
  }, [contestId, userId, contestProblemId])

  useEffect(() => {
    if (isOpen) void load()
  }, [isOpen, load])

  const resultLabel = (submission: ContestSubmissionListItem) => {
    if (submission.hidden || submission.displayResult === 'pending') return '已提交'
    return submission.result ? judgeResultLabel(submission.result) : '待处理'
  }

  const rows: ActivitySubmissionRow[] = submissions.map(submission => ({
    id: submission.id,
    resultLabel: resultLabel(submission),
    result: submission.hidden || submission.displayResult === 'pending' ? null : submission.result,
    resultTone: submission.hidden ? 'neutral' : undefined,
    score: submission.hidden ? null : submission.score,
    timeUsed: submission.timeUsed,
    memoryUsed: submission.memoryUsed,
    codeLength: submission.codeLength,
    languageLabel: getLanguageLabel(submission.language),
    createdAt: submission.createdAt,
    canViewDetail: true,
  }))

  return <DetailDialog isOpen={isOpen} onClose={onClose} title={`${displayName} 在 ${problemAlias} 题的提交记录`} size="xl" footer={<div className={styles.footer}><Button variant="secondary" icon={<RefreshCw size={15} />} onClick={() => void load()} disabled={loading}>刷新</Button><Button variant="text" onClick={onClose}>关闭</Button></div>}>
    <div className={styles.content}>
      <div className={styles.context}><strong>{contest.title}</strong><span>题目 {problemAlias}</span><span>共 {submissions.length} 条</span></div>
      {error && <LoadError compact message={error} onRetry={() => void load()} />}
      {loading && submissions.length === 0 ? <div className={styles.loading}>正在加载提交记录…</div> : <ActivitySubmissionTable
        rows={rows}
        loading={loading}
        emptyMessage="该用户尚未提交这道题"
        showProblem={false}
        showUser={false}
        showScore={scoreBased}
        showPerformance
        showCodeLength
        page={1}
        pageCount={1}
        onPageChange={() => undefined}
        onOpen={id => onViewSubmission(Number(id))}
      />}
    </div>
  </DetailDialog>
}
