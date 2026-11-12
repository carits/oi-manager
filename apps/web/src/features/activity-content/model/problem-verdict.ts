export type OJVerdict =
  | 'AC'
  | 'WA'
  | 'TLE'
  | 'MLE'
  | 'RE'
  | 'CE'
  | 'PE'
  | 'OLE'
  | 'SE'
  | 'JUDGING'
  | 'QUEUING'
  | 'SUBMITTED'
  | 'UNKNOWN'

const aliases: Record<string, OJVerdict> = {
  ac: 'AC', accepted: 'AC', ok: 'AC',
  wa: 'WA', wrong_answer: 'WA', 'wrong answer': 'WA',
  tle: 'TLE', time_limit_exceeded: 'TLE', 'time limit exceeded': 'TLE',
  mle: 'MLE', memory_limit_exceeded: 'MLE', 'memory limit exceeded': 'MLE',
  re: 'RE', runtime_error: 'RE', 'runtime error': 'RE',
  ce: 'CE', compile_error: 'CE', compilation_error: 'CE', 'compilation error': 'CE',
  pe: 'PE', presentation_error: 'PE', 'presentation error': 'PE',
  ole: 'OLE', output_limit_exceeded: 'OLE', 'output limit exceeded': 'OLE',
  se: 'SE', system_error: 'SE', 'system error': 'SE',
  judging: 'JUDGING', running: 'JUDGING',
  queuing: 'QUEUING', queued: 'QUEUING',
  submitted: 'SUBMITTED', submit: 'SUBMITTED', pending: 'SUBMITTED',
}

export function normalizeVerdict(value: string | null | undefined): OJVerdict | null {
  if (!value?.trim()) return null
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return aliases[key] || aliases[value.trim().toLowerCase()] || 'UNKNOWN'
}

const labels: Record<OJVerdict, string> = {
  AC: 'AC', WA: 'WA', TLE: 'TLE', MLE: 'MLE', RE: 'RE', CE: 'CE', PE: 'PE', OLE: 'OLE', SE: 'SE',
  JUDGING: 'Judging', QUEUING: 'Queuing', SUBMITTED: 'Submitted', UNKNOWN: '—',
}

export function verdictLabel(value: string | null | undefined): string {
  const verdict = normalizeVerdict(value)
  return verdict ? labels[verdict] : '—'
}

export function verdictTone(value: string | null | undefined): 'success' | 'error' | 'warning' | 'info' | 'neutral' | 'pending' {
  switch (normalizeVerdict(value)) {
    case 'AC': return 'success'
    case 'WA': case 'TLE': case 'MLE': case 'RE': case 'CE': case 'OLE': return 'error'
    case 'PE': case 'SE': return 'warning'
    case 'JUDGING': case 'QUEUING': return 'pending'
    case 'SUBMITTED': return 'info'
    default: return 'neutral'
  }
}
