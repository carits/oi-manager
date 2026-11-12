import type { ReactNode } from 'react'
import type { OJVerdict } from './problem-verdict'

export type ActivityScoringMode = 'ACM' | 'OI' | 'IOI'

export interface ActivityProblemPresentation {
  id: string | number
  orderIndex: number
  title: string
  source?: ReactNode
  meta?: ReactNode
  status?: ReactNode
  score?: ReactNode
  summary?: ReactNode
  verdict?: OJVerdict | null
}
