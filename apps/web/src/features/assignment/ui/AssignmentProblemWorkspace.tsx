'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { ActivityProblemReader, type ActivityStatement } from '@/features/activity-content'
import { getAssetUrl } from '@/lib/assets'
import { getOjProblemUrl, ojPlatformDisplayName } from '@/lib/oj-platforms'
import type { AssignmentProgressCell } from '@oi-manager/contracts'
import { assignmentProblemTitle, type AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'
import activityStyles from '@/features/activity-content/ActivityContent.module.css'

function statusLabel(progress?: AssignmentProgressCell | null) {
  if (!progress) return '未开始'
  if (progress.learningStatus === 'COMPLETED') return '已完成'
  if (progress.submissionStatus === 'judging' || progress.submissionStatus === 'syncing') return '已提交'
  if (progress.hasSubmitted) return '未达标'
  return '未开始'
}

export function AssignmentProblemWorkspace({
  problems,
  selectedProblemId,
  progressByProblem,
  onSelect,
  onSubmit,
  canSubmit,
  submitLabel,
}: {
  problems: readonly AssignmentProblem[]
  selectedProblemId: number | string | null
  progressByProblem: Map<string, AssignmentProgressCell>
  onSelect: (problem: AssignmentProblem) => void
  onSubmit: (problem: AssignmentProblem) => void
  canSubmit: (problem: AssignmentProblem) => boolean
  submitLabel: (problem: AssignmentProblem) => string
}) {
  const pathname = usePathname() || ''
  const prefix = pathname.match(/^\/(?:org\/[^/]+|personal)(?=\/|$)/)?.[0] || '/personal'
  const selected = problems.find(problem => String(problem.id) === String(selectedProblemId)) || problems[0]
  const [selectedStatementId, setSelectedStatementId] = useState<string | number | null>(selected?.statementsSnapshot[0]?.id || null)
  const firstStatementId = selected?.statementsSnapshot?.[0]?.id || null
  const statementSignature = selected?.statementsSnapshot?.map(statement => String(statement.id)).join('|') || ''
  useEffect(() => setSelectedStatementId(firstStatementId), [selected?.id, firstStatementId, statementSignature])

  const statements: ActivityStatement[] = (selected?.statementsSnapshot || []).map(statement => ({
    id: statement.id,
    label: statement.language || statement.format.toUpperCase(),
    format: statement.format === 'pdf' ? 'pdf' : 'markdown',
    content: statement.content,
    fileUrl: statement.fileUrl,
  }))
  const progress = selected ? progressByProblem.get(String(selected.id)) : undefined
  const selectedSourceVisible = Boolean(selected && selected.sourceVisible !== false && selected.Problem.platform && selected.Problem.problemId)
  const selectedSourceHref = !selectedSourceVisible || !selected
    ? undefined
    : selected.Problem.platform === 'carits'
      ? (selected.Problem.id ? `${prefix}/problems/${encodeURIComponent(String(selected.Problem.id))}` : undefined)
      : (getOjProblemUrl(selected.Problem.platform, selected.Problem.problemId) || undefined)
  return <ActivityProblemReader
    problems={problems.map((problem, index) => ({
      id: problem.id, orderIndex: index, title: assignmentProblemTitle(problem),
    }))}
    selectedId={selected?.id || null}
    onSelect={id => {
      const problem = problems.find(item => String(item.id) === String(id))
      if (problem) onSelect(problem)
    }}
    title={selected ? assignmentProblemTitle(selected) : '题目'}
    source={selected && selectedSourceVisible ? {
      label: '来源',
      value: `${selected.Problem.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(selected.Problem.platform)} ${selected.Problem.problemId}`,
      ...(selectedSourceHref ? { href: selectedSourceHref, external: true } : {}),
    } : undefined}
    metadata={selected ? [
      ...(selected.Problem.timeLimit != null ? [{ label: '时间限制', value: `${selected.Problem.timeLimit} ms` }] : []),
      ...(selected.Problem.memoryLimit != null ? [{ label: '空间限制', value: `${selected.Problem.memoryLimit} MB` }] : []),
      { label: '作业满分', value: selected.maxScore },
      { label: '达标分', value: selected.targetScore },
      { label: '完成条件', value: selected.completionPolicy === 'AC' ? '必须 AC' : selected.completionPolicy === 'ATTEMPT' ? '有提交即可' : selected.completionPolicy === 'MANUAL' ? '教师确认' : '达到目标分' },
    ] : []}
    statements={statements}
    selectedStatementId={selectedStatementId}
    onSelectStatement={setSelectedStatementId}
    resourceUrl={getAssetUrl}
    actions={<div className={activityStyles.readerActions}>
      {selected && <div className={styles.assignmentActionSummary}>
        <strong>{statusLabel(progress)}</strong>
        <span>{progress?.bestScore == null ? '暂无成绩' : `最好成绩 ${progress.bestScore}/${selected.maxScore}`}</span>
        <span>{progress?.attemptCount || 0} 次提交</span>
      </div>}
      {selected?.attachmentsSnapshot?.filter(item => /^\/api\/files\/[1-9]\d*\/download$/.test(item.fileUrl)).map(item =>
        <a key={item.id} href={getAssetUrl(item.fileUrl)} download={item.fileName}>{item.fileName}</a>)}
      {selected && canSubmit(selected) && <Button variant="primary" fullWidth onClick={() => onSubmit(selected)}>{submitLabel(selected)}</Button>}
    </div>}
  />
}
