import type { TrainingPeerProgress } from '@oi-manager/contracts'

type Cell = NonNullable<TrainingPeerProgress['viewerCells']>[number]

const results: Record<string, string> = {
  accepted: 'Accepted', ac: 'Accepted',
  'wrong answer': 'Wrong Answer', wa: 'Wrong Answer',
  'time limit exceeded': 'Time Limit Exceeded', tle: 'Time Limit Exceeded',
  'memory limit exceeded': 'Memory Limit Exceeded', mle: 'Memory Limit Exceeded',
  'runtime error': 'Runtime Error', re: 'Runtime Error',
  'compilation error': 'Compilation Error', ce: 'Compilation Error',
  'presentation error': 'Presentation Error', pe: 'Presentation Error',
  'output limit exceeded': 'Output Limit Exceeded', ole: 'Output Limit Exceeded',
  'system error': 'System Error', se: 'System Error',
}

export function trainingProblemStatus(format: TrainingPeerProgress['format'], cell?: Cell | null) {
  if (!cell || cell.totalSubmissionCount === 0) return { label: '', tone: 'neutral' }
  if (format === 'ACM' && cell.state === 'FULL') return { label: 'Accepted', tone: 'success' }
  if (format !== 'ACM' && cell.countedSubmissionId !== null && cell.score !== null) {
    return { label: `${cell.score} / 100`, tone: cell.score >= 100 ? 'success' : cell.score > 0 ? 'warning' : 'neutral' }
  }
  if (cell.latestStatus !== 'FINALIZED') {
    return { label: ['RUNNING', 'JUDGING'].includes(cell.latestStatus || '') ? 'Judging' : 'Submitted', tone: 'pending' }
  }
  return { label: results[(cell.latestResult || '').toLowerCase()] || 'Result Unavailable', tone: 'danger' }
}
