export type SubmissionColumnOptions = {
  showProblem: boolean
  showUser: boolean
  showScore: boolean
  showPerformance: boolean
  showCodeLength: boolean
}

export function submissionColumns(options: SubmissionColumnOptions) {
  return [
    { key: 'id', label: '评测 ID', width: 88 },
    ...(options.showProblem ? [{ key: 'problem', label: '题目', width: 176 }] : []),
    ...(options.showUser ? [{ key: 'user', label: '用户', width: 176 }] : []),
    { key: 'result', label: '评测结果', width: 160 },
    ...(options.showScore ? [{ key: 'score', label: '分数', width: 72 }] : []),
    ...(options.showPerformance ? [{ key: 'time', label: '耗时', width: 88 }, { key: 'memory', label: '内存', width: 96 }] : []),
    ...(options.showCodeLength ? [{ key: 'length', label: '代码长度', width: 88 }] : []),
    { key: 'language', label: '语言', width: 112 },
    { key: 'createdAt', label: '提交时间', width: 168 },
  ]
}

export function submissionTime(value: string | Date) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
