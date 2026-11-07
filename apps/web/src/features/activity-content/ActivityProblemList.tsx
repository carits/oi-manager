'use client'

import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { activityProblemLabel } from './model'
import styles from './ActivityProblemList.module.css'

export interface ActivityProblemListItem {
  id: string | number
  orderIndex: number
  title: string
  status?: ReactNode
  source?: ReactNode
}

export function ActivityProblemList({
  problems,
  onSelect,
  sourceVisible = true,
  emptyText = '暂无题目',
  heading = '题目清单',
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
  const columnsClass = hasStatus ? styles.withStatus : styles.withoutStatus
  return (
    <section className={styles.surface} aria-label={heading}>
      <div className={styles.tableHeader + ' ' + columnsClass} aria-hidden="true">
        <span>序号</span>
        {sourceVisible && <span>来源</span>}
        <span>标题</span>
        {hasStatus && <span>状态</span>}
        <span />
      </div>
      <div className={styles.list} role="list">
        {problems.length === 0 && <div className={styles.empty}>{emptyText}</div>}
        {problems.map(problem => (
          <div className={styles.row + ' ' + columnsClass} role="listitem" key={problem.id}>
            <div className={styles.sequence}>
              <span className={styles.sequenceBadge}>{activityProblemLabel(problem.orderIndex)}</span>
            </div>
            {sourceVisible && <div className={styles.source}>{problem.source || '—'}</div>}
            <div className={styles.titleCell}>
              {onSelect ? (
                <Button
                  variant="ghost"
                  type="button"
                  className={styles.titleButton}
                  onClick={() => onSelect(problem.id)}
                  title={problem.title}
                >
                  <span>{problem.title}</span>
                  <small className={styles.titleHint}>查看题目详情</small>
                </Button>
              ) : <span className={styles.titleText}>{problem.title}</span>}
            </div>
            {hasStatus && <div className={styles.status}>{problem.status}</div>}
            <ChevronRight className={styles.arrow} size={18} aria-hidden="true" />
          </div>
        ))}
      </div>
    </section>
  )
}

