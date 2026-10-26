import type { AssignmentProgressCell } from '@oi-manager/contracts'

export function assignmentProgressLabel(cell: AssignmentProgressCell) {
  if (cell.learningStatus === 'EXEMPT') return '免做'
  if (cell.finalScore !== null && cell.finalScore !== undefined) return `${cell.finalScore} 分`
  if (cell.learningStatus === 'COMPLETED') return '已完成'
  if (cell.bestScore !== null && cell.bestScore !== undefined) return `评测 ${cell.bestScore} 分`
  if (cell.submissionStatus === 'judging') return '评测中'
  if (cell.submissionStatus === 'submitted') return '已提交'
  if (cell.submissionStatus === 'syncing') return '结果同步中'
  if (cell.states?.includes('MANUAL_PENDING')) return '待确认'
  if (['NEEDS_CORRECTION', 'CORRECTING'].includes(cell.correctionStatus)) return '待订正'
  return cell.hasSubmitted || cell.attemptCount ? '已提交' : ''
}

export function assignmentProgressNotes(cell: AssignmentProgressCell) {
  const notes: string[] = []
  if (cell.timelinessStatus === 'LATE') notes.push('迟交')
  if (['NEEDS_CORRECTION', 'CORRECTING'].includes(cell.correctionStatus)) notes.push('待订正')
  if (cell.states?.includes('MANUAL_PENDING')) notes.push('待确认')
  if (cell.finalScore != null || cell.bestScore != null || cell.learningStatus === 'COMPLETED') {
    if (cell.submissionStatus) notes.push({ submitted: '已提交', judging: '评测中', syncing: '结果同步中' }[cell.submissionStatus])
  }
  return notes.join(' · ')
}
