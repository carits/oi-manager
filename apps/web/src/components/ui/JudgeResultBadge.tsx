import type { ReactNode } from 'react'
import { judgeResultLabel } from '@/lib/judge-constants'
import { Badge as StatusBadge, getResultVariant, type BadgeProps as StatusBadgeProps, type BadgeVariant as StatusBadgeVariant } from './Badge'

export interface JudgeResultBadgeProps extends Omit<StatusBadgeProps, 'children' | 'variant'> {
  result?: string | null
  label?: ReactNode
  variant?: StatusBadgeVariant
}

export function JudgeResultBadge({ result, label, variant, dot, ...props }: JudgeResultBadgeProps) {
  const resolvedVariant = variant || getResultVariant(result || '')
  const resolvedDot = dot ?? resolvedVariant === 'pending'
  return (
    <StatusBadge {...props} variant={resolvedVariant} dot={resolvedDot}>
      {label ?? judgeResultLabel(result)}
    </StatusBadge>
  )
}
