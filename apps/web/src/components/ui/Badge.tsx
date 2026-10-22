import React from 'react'
import styles from './primitives.module.css'
import { judgeResultVariant } from '@/lib/judge-constants'

export type BadgeVariant = 'success' | 'error' | 'warning' | 'info' | 'neutral' | 'pending'

export interface BadgeProps {
  variant?: BadgeVariant
  children: React.ReactNode
  style?: React.CSSProperties
  dot?: boolean
}

const variantClasses: Record<BadgeVariant, string> = {
  success: styles.badgeSuccess,
  error: styles.badgeError,
  warning: styles.badgeWarning,
  info: styles.badgeInfo,
  neutral: styles.badgeNeutral,
  pending: styles.badgePending,
}

export function Badge({ variant = 'info', children, style, dot }: BadgeProps) {
  return (
    <span className={`${styles.badge} ${variantClasses[variant]}`} style={style}>
      {dot && <span className={styles.badgeDot} aria-hidden="true" />}
      {children}
    </span>
  )
}

export const StatusBadge = Badge

export function getResultVariant(result: string): BadgeVariant {
  return judgeResultVariant(result)
}
