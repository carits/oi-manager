import { Badge } from '@/components/ui/Badge'
import { verdictLabel, verdictTone } from './model/problem-verdict'

export function ActivityProblemStatus({ verdict, label }: { verdict?: string | null; label?: string | null }) {
  const text = label || verdictLabel(verdict)
  if (text === '—') return <span aria-label="未提交">—</span>
  return <Badge variant={verdictTone(verdict || label)} dot={verdictTone(verdict || label) === 'pending'}>{text}</Badge>
}

