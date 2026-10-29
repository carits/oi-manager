'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ActivityProblemLayout, ProblemReadingSurface, activityProblemLabel, type ActivityStatement } from '@/features/activity-content'
import { getAssetUrl } from '@/lib/assets'
import type { AssignmentProgressCell } from '@oi-manager/contracts'
import type { AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'
import activityStyles from '@/features/activity-content/ActivityContent.module.css'

function statusLabel(progress?: AssignmentProgressCell | null) {
  if (!progress) return '未开始'
  if (progress.correctionStatus === 'NEEDS_CORRECTION' || progress.correctionStatus === 'CORRECTING') return '待订正'
  if (progress.learningStatus === 'COMPLETED') return '已完成'
  if (progress.learningStatus === 'EXEMPT') return '已免除'
  if (progress.submissionStatus === 'judging' || progress.submissionStatus === 'syncing') return '评测中'
  if (progress.hasSubmitted) return '未达标'
  return '未开始'
}

export function AssignmentProblemWorkspace({
  problems,
  selectedProblemId,
  progressByProblem,
  onSelect,
  onSubmit,
  onOpenSubmissions,
  canSubmit,
  submitLabel,
}: {
  problems: readonly AssignmentProblem[]
  selectedProblemId: number | string | null
  progressByProblem: Map<string, AssignmentProgressCell>
  onSelect: (problem: AssignmentProblem) => void
  onSubmit: (problem: AssignmentProblem) => void
  onOpenSubmissions: (problem: AssignmentProblem) => void
  canSubmit: (problem: AssignmentProblem) => boolean
  submitLabel: (problem: AssignmentProblem) => string
}) {
  const selected = problems.find(problem => String(problem.id) === String(selectedProblemId)) || problems[0]
  const [selectedStatementId, setSelectedStatementId] = useState<string | number | null>(selected?.statementsSnapshot[0]?.id || null)
  useEffect(() => setSelectedStatementId(selected?.statementsSnapshot[0]?.id || null), [selected?.id])

  const statements: ActivityStatement[] = (selected?.statementsSnapshot || []).map(statement => ({
    id: statement.id,
    label: statement.language || statement.format.toUpperCase(),
    format: statement.format === 'pdf' ? 'pdf' : 'markdown',
    content: statement.content,
    fileUrl: statement.fileUrl,
  }))
  const progress = selected ? progressByProblem.get(String(selected.id)) : undefined
  const selectedIndex = selected ? problems.findIndex(problem => problem.id === selected.id) : -1

  return <ActivityProblemLayout
    navigation={<div className={activityStyles.readerNavigation} aria-label="作业题目导航">
      {problems.map((problem, index) => {
        const itemProgress = progressByProblem.get(String(problem.id))
        return <Button
          key={problem.id}
          size="sm"
          variant="ghost"
          aria-pressed={problem.id === selected?.id}
          className={`${activityStyles.readerProblem} ${styles.assignmentReaderProblem}`}
          title={`${activityProblemLabel(index)} - ${problem.titleSnapshot || problem.Problem.title}`}
          onClick={() => onSelect(problem)}
        >
          <strong>{activityProblemLabel(index)}</strong>
          <small>{statusLabel(itemProgress)}</small>
        </Button>
      })}
    </div>}
    content={<ProblemReadingSurface
      testId="assignment-problem-reader"
      title={selected ? `${activityProblemLabel(selectedIndex)} - ${selected.titleSnapshot || selected.Problem.title}` : undefined}
      source={selected ? { label: '来源', value: `${selected.Problem.platform} · ${selected.Problem.problemId}` } : undefined}
      metadata={selected ? [
        { label: '作业满分', value: selected.maxScore },
        { label: '达标分', value: selected.targetScore },
        { label: '完成条件', value: selected.completionPolicy === 'AC' ? '必须 AC' : selected.completionPolicy === 'ATTEMPT' ? '有提交即可' : selected.completionPolicy === 'MANUAL' ? '教师确认' : '达到目标分' },
      ] : []}
      statements={statements}
      selectedStatementId={selectedStatementId}
      onSelectStatement={setSelectedStatementId}
      resourceUrl={getAssetUrl}
    />}
    actions={<div className={activityStyles.readerActions}>
      {selected && <div className={styles.assignmentActionSummary}>
        <strong>{statusLabel(progress)}</strong>
        <span>{progress?.bestScore == null ? '暂无成绩' : `最好成绩 ${progress.bestScore}/${selected.maxScore}`}</span>
        <span>{progress?.attemptCount || 0} 次提交</span>
        {progress?.correctionStatus && progress.correctionStatus !== 'NONE' && <span>订正：{statusLabel(progress)}</span>}
      </div>}
      {selected && canSubmit(selected) && <Button variant="primary" fullWidth onClick={() => onSubmit(selected)}>{submitLabel(selected)}</Button>}
      {selected && <Button variant="secondary" fullWidth onClick={() => onOpenSubmissions(selected)}>查看本题提交</Button>}
    </div>}
  />
}
