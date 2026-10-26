'use client'

import type { CSSProperties } from 'react'
import type { AssignmentProgressCell, AssignmentProgressRecipient } from '@oi-manager/contracts'
import { Checkbox } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import { Table } from '@/components/ui/Table'
import type { AssignmentProblem } from '../model/types'
import styles from './Assignment.module.css'

export function assignmentCellStatus(cell: AssignmentProgressCell, problem: AssignmentProblem) {
  if (!cell.attemptCount) return problem.completionPolicy === 'MANUAL' ? '等待学生提交' : '未开始'
  if (cell.learningStatus === 'COMPLETED') return problem.completionPolicy === 'AC' ? 'AC' : '已完成'
  if (cell.bestVerdict === 'Accepted') return 'AC'
  if (cell.finalScore !== null && cell.finalScore !== undefined) return `${cell.finalScore} 分`
  return '已提交'
}

export function AssignmentProgressTable({ recipients, problems, totalProblems, selectedIds, disabled, onSelect, onOpenCell }: {
  recipients: AssignmentProgressRecipient[]
  problems: AssignmentProblem[]
  totalProblems: number
  selectedIds: number[]
  disabled: boolean
  onSelect: (ids: number[]) => void
  onOpenCell: (recipient: AssignmentProgressRecipient, cell: AssignmentProgressCell) => void
}) {
  const matrixStyle = { '--assignment-problem-columns-width': `${problems.length * 144}px` } as CSSProperties
  return <div className={styles.matrixScroll} style={matrixStyle} tabIndex={0} role="region" aria-label="学生题目批改矩阵，可横向滚动">
    <Table data={recipients} rowKey={recipient => String(recipient.id)} caption="学生题目批改矩阵" emptyText="当前筛选下没有学生进度" emptyCompact columns={[
      { key: 'selection', label: '选择', width: 'var(--assignment-selection-width)', className: styles.matrixSelection, render: recipient => <Checkbox className={styles.matrixCheckbox} label={`选择 ${recipient.user.displayName}`} checked={selectedIds.includes(recipient.id)} disabled={disabled} onChange={event => onSelect(event.target.checked ? [...selectedIds, recipient.id] : selectedIds.filter(id => id !== recipient.id))} /> },
      { key: 'user.username', label: '学生', width: 'var(--assignment-student-width)', className: styles.matrixSticky, render: recipient => <div className={styles.matrixStudent}><strong>{recipient.user.displayName}</strong><span>@{recipient.user.username}</span></div> },
      ...problems.map(problem => ({
        key: String(problem.id), label: `${problem.Problem.problemId}\n目标 ${problem.targetScore} / 满分 ${problem.maxScore}`, width: '144px', className: styles.matrixProblem,
        render: (recipient: AssignmentProgressRecipient) => {
          const cell: AssignmentProgressCell = (recipient.cells || recipient.progress).find(item => item.assignmentProblemId === Number(problem.id)) || { assignmentProblemId: Number(problem.id), learningStatus: 'NOT_STARTED', timelinessStatus: 'ON_TIME', correctionStatus: 'NONE', attemptCount: 0, manualCompletionVersion: 0, states: [] }
          const flags = [cell.timelinessStatus === 'LATE' ? '迟交' : '', ['NEEDS_CORRECTION', 'CORRECTING'].includes(cell.correctionStatus) ? '待订正' : cell.correctionStatus === 'CORRECTED' ? '已订正' : '', cell.states?.includes('MANUAL_PENDING') ? '待确认' : ''].filter(Boolean)
          return <Button variant="ghost" className={styles.matrixCell} aria-label={`${recipient.user.displayName}，${problem.Problem.problemId}，${assignmentCellStatus(cell, problem)}`} onClick={() => onOpenCell(recipient, cell)}><strong>{assignmentCellStatus(cell, problem)}</strong>{flags.length > 0 && <span>{flags.join(' · ')}</span>}</Button>
        },
      })),
      { key: 'score', label: '汇总', width: 'var(--assignment-summary-width)', className: styles.matrixSummary, render: recipient => <div><strong>{recipient.score} 分</strong><span>{recipient.completedProblems}/{totalProblems} 完成</span><small>{recipient.lateProblems} 迟交 · {recipient.correctionProblems} 待订正</small></div> },
    ]} />
  </div>
}
