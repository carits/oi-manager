import type { AssignmentProgressCell } from '@oi-manager/contracts'

export function assignmentProgressLabel(cell: AssignmentProgressCell) {
  if (cell.learningStatus === 'EXEMPT') return '免做'
  if (cell.finalScore !== null && cell.finalScore !== undefined) return `${cell.finalScore} 分`
  if (cell.learningStatus === 'COMPLETED') return '已完成'
  if (cell.bestScore !== null && cell.bestScore !== undefined) return `评测 ${cell.bestScore} 分`
  if (cell.submissionStatus === 'judging') return '已提交'
  if (cell.submissionStatus === 'submitted') return '已提交'
  if (cell.submissionStatus === 'syncing') return '已提交'
  return cell.hasSubmitted || cell.attemptCount ? '已提交' : ''
}

export function assignmentLearningStatusLabel(cell: AssignmentProgressCell | null | undefined) {
  if (!cell) return ''
  if (cell.learningStatus === 'EXEMPT') return '免做'
  if (cell.learningStatus === 'COMPLETED') return '已完成'
  if (cell.correctionStatus === 'NEEDS_CORRECTION') return '待订正'
  if (cell.correctionStatus === 'CORRECTING') return '订正中'
  return ''
}

export function assignmentProgressNotes(cell: AssignmentProgressCell) {
  const notes: string[] = []
  if (cell.timelinessStatus === 'LATE') notes.push('迟交')
  if (cell.finalScore != null || cell.bestScore != null || cell.learningStatus === 'COMPLETED') {
    if (cell.submissionStatus) notes.push({ submitted: '已提交', judging: '已提交', syncing: '已提交' }[cell.submissionStatus])
  }
  return notes.join(' · ')
}

export function assignmentProblemVerdict(cell: AssignmentProgressCell | null | undefined) {
  if (!cell) return null
  if (cell.submissionStatus === 'judging' || cell.submissionStatus === 'syncing') return 'JUDGING'
  if (cell.bestVerdict) return cell.bestVerdict
  if (cell.hasSubmitted || (cell.attemptCount || 0) > 0) return 'SUBMITTED'
  return null
}

export function assignmentProblemScore(cell: AssignmentProgressCell | null | undefined) {
  if (!cell) return null
  return cell.finalScore ?? cell.bestScore ?? null
}
