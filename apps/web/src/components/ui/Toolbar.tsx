import type { HTMLAttributes, ReactNode } from 'react'
import styles from './primitives.module.css'

export function Toolbar({
  children,
  className = '',
  variant = 'default',
  ...props
}: HTMLAttributes<HTMLDivElement> & { variant?: 'default' | 'filters' }) {
  return <div className={[styles.toolbar, className].filter(Boolean).join(' ')} data-variant={variant} {...props}>{children}</div>
}

export function ToolbarGroup({
  children,
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return <div className={`${styles.toolbarGroup} ${className}`.trim()} {...props}>{children}</div>
}
