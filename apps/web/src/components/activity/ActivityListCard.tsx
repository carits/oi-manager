import Link from 'next/link'
import type { MouseEventHandler, ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import styles from './ActivityListCard.module.css'

export type ActivityListStat = {
  value: ReactNode
  label: ReactNode
  icon?: ReactNode
}

export type ActivityListCardProps = {
  href: string
  title: ReactNode
  status?: ReactNode
  kindLabel?: ReactNode
  description?: ReactNode
  meta?: ReactNode[]
  stats?: ActivityListStat[]
  onClick?: MouseEventHandler<HTMLAnchorElement>
  ariaLabel?: string
  className?: string
}

export function ActivityListCard({
  href,
  title,
  status,
  kindLabel,
  description,
  meta = [],
  stats = [],
  onClick,
  ariaLabel,
  className,
}: ActivityListCardProps) {
  return (
    <Link prefetch={false}
      href={href}
      className={[styles.card, className].filter(Boolean).join(' ')}
      aria-label={ariaLabel || '打开详情'}
      onClick={onClick}
    >
      <div className={styles.main}>
        <div className={styles.heading}>
          <span className={styles.title}>{title}</span>
          {kindLabel && <span className={styles.kind}>{kindLabel}</span>}
          {status && <span className={styles.status}>{status}</span>}
        </div>
        {description && <div className={styles.description}>{description}</div>}
        {meta.length > 0 && (
          <div className={styles.meta}>
            {meta.map((item, index) => <span key={index}>{item}</span>)}
          </div>
        )}
      </div>
      {stats.length > 0 && (
        <div className={styles.stats}>
          {stats.map((stat, index) => (
            <div className={styles.stat} key={index}>
              <div className={styles.statValue}>{stat.icon}{stat.value}</div>
              <div className={styles.statLabel}>{stat.label}</div>
            </div>
          ))}
        </div>
      )}
      <span className={styles.end} aria-hidden="true"><ArrowRight size={19} /></span>
    </Link>
  )
}

