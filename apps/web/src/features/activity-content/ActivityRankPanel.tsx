'use client'

import type { ReactNode } from 'react'
import styles from './ActivityContent.module.css'

export function ActivityRankPanel({
  participantCount,
  problemCount,
  currentRank,
  toolbar,
  children,
  title = '实时排名',
  showSummary = true,
}: {
  participantCount: number
  problemCount: number
  currentRank?: number
  toolbar?: ReactNode
  children: ReactNode
  title?: string
  showSummary?: boolean
}) {
  return <section className={styles.rankSurface} aria-label={title}>
    <div className={styles.rankIntro}>
      <strong>{title}</strong>
      {showSummary && <div className={styles.rankSummary}>
        <span><strong>{participantCount}</strong> 人参赛</span>
        <span>·</span>
        <span><strong>{problemCount}</strong> 道题</span>
        {currentRank && currentRank > 0 && <><span>·</span><span>我的排名 <strong>{currentRank}</strong></span></>}
      </div>}
    </div>
    {toolbar && <div className={styles.rankToolbar}>{toolbar}</div>}
    {children}
  </section>
}
