'use client'

import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { activityProblemLabel } from './model'
import styles from './ActivityProblemList.module.css'

export interface ActivityProblemListItem {
  id: string | number
  orderIndex: number
  title: string
  source?: ReactNode
  meta?: ReactNode
  status?: ReactNode
  score?: ReactNode
  summary?: ReactNode
}

function stopSourceClick(event: MouseEvent<HTMLDivElement>) {
  event.stopPropagation()
}

export function ActivityProblemList({
  problems,
  onSelect,
  sourceVisible = true,
  emptyText = '暂无题目',
  heading = '题目列表',
  subtitle = '按活动顺序排列',
}: {
  problems: readonly ActivityProblemListItem[]
  onSelect?: (id: string | number) => void
  sourceVisible?: boolean
  emptyText?: string
  heading?: string
  subtitle?: string
}) {
  const hasStatus = problems.some(problem => problem.status != null)
  const hasResult = problems.some(problem => problem.score != null || problem.summary != null)
  const columnsClass = [hasStatus ? styles.withStatus : styles.withoutStatus, hasResult ? styles.withResult : styles.withoutResult].join(' ')

  const activate = (id: string | number) => onSelect?.(id)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, id: string | number) => {
    if (!onSelect || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    activate(id)
  }

  return <section className={styles.surface} aria-label={heading}>
    <div className={styles.tableHeader + ' ' + columnsClass} aria-hidden="true">
      {hasStatus && <span>状态</span>}
      <span>序号</span>
      <span>题目</span>
      {hasResult && <span>成绩 / 统计</span>}
    </div>
    <div className={styles.list} role="list">
      {problems.length === 0 && <div className={styles.empty}><strong>暂无题目</strong><span>{emptyText}</span></div>}
      {problems.map(problem => <div
        className={styles.row + ' ' + columnsClass}
        role={onSelect ? 'button' : 'listitem'}
        tabIndex={onSelect ? 0 : undefined}
        key={problem.id}
        onClick={() => activate(problem.id)}
        onKeyDown={event => onKeyDown(event, problem.id)}
      >
        {hasStatus && <div className={styles.status}>{problem.status || <span className={styles.muted}>—</span>}</div>}
        <div className={styles.sequence}><span>{activityProblemLabel(problem.orderIndex)}</span></div>
        <div className={styles.titleCell}>
          <strong className={styles.title}>{problem.title}</strong>
          {sourceVisible && problem.source && <div className={styles.source} onClick={stopSourceClick}>{problem.source}</div>}
          {problem.meta && <div className={styles.meta}>{problem.meta}</div>}
        </div>
        {hasResult && <div className={styles.result}>
          <strong>{problem.score || <span className={styles.muted}>—</span>}</strong>
          {problem.summary && <span>{problem.summary}</span>}
        </div>}
      </div>)}
    </div>
  </section>
}
