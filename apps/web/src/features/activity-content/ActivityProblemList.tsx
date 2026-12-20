'use client'

import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { activityProblemLabel } from './model'
import styles from './ActivityProblemList.module.css'

export function ActivitySubmissionStat({ passed, submitted }: { passed: number; submitted: number }) {
  if (submitted <= 0) return <span className={styles.submissionStatEmpty} aria-hidden="true" />
  const ratio = Math.max(0, Math.min(100, Math.round((passed / submitted) * 100)))
  const tone = passed === submitted ? 'full' : passed > 0 ? 'partial' : 'zero'
  return (
    <span
      className={styles.submissionStat}
      data-tone={tone}
      style={{ '--pass-ratio': `${ratio}%` } as CSSProperties}
      aria-label={`通过 ${passed} / 提交 ${submitted}`}
    >
      <span className={styles.submissionStatPassed}>{passed}</span>
      <span className={styles.submissionStatSep}>/</span>
      <span className={styles.submissionStatTotal}>{submitted}</span>
    </span>
  )
}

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
  statusHeading = '状态',
  resultHeading = '成绩 / 统计',
  loading = false,
  showStatus,
  showResult,
}: {
  problems: readonly ActivityProblemListItem[]
  onSelect?: (id: string | number) => void
  sourceVisible?: boolean
  emptyText?: string
  heading?: string
  subtitle?: string
  statusHeading?: string
  resultHeading?: string
  loading?: boolean
  showStatus?: boolean
  showResult?: boolean
}) {
  const hasStatus = showStatus ?? problems.some(problem => problem.status != null)
  const hasResult = showResult ?? problems.some(problem => problem.score != null || problem.summary != null)
  const hasSource = sourceVisible && (loading || problems.some(problem => problem.source != null))
  const columnsClass = [
    hasStatus ? styles.withStatus : styles.withoutStatus,
    hasSource ? styles.withSource : styles.withoutSource,
    hasResult ? styles.withResult : styles.withoutResult,
  ].join(' ')

  const activate = (id: string | number) => onSelect?.(id)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, id: string | number) => {
    if (!onSelect || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    activate(id)
  }

  const statusCell = (problem: ActivityProblemListItem) => problem.status || <span className={styles.muted}>—</span>
  const sourceCell = (problem: ActivityProblemListItem) => problem.source || <span className={styles.muted}>—</span>

  return <section className={styles.surface} aria-label={heading}>
    <div className={styles.tableHeader + ' ' + columnsClass} aria-hidden="true">
      {hasStatus && <span className={styles.statusHeading}>{statusHeading}</span>}
      <span className={styles.sequenceHeading}>序号</span>
      {hasSource && <span className={styles.sourceHeading}>来源</span>}
      <span className={styles.titleHeading}>题目</span>
      {hasResult && <span className={styles.resultHeading}>{resultHeading}</span>}
    </div>
    <div className={styles.list} role="list">
      {loading && Array.from({ length: 5 }, (_, index) => <div
        className={styles.row + ' ' + columnsClass + ' ' + styles.skeletonRow}
        role="listitem"
        key={'skeleton-' + index}
        aria-hidden="true"
      >
        {hasStatus && <span className={styles.status}><i className={styles.skeletonBlock} /></span>}
        <span className={styles.sequence}><i className={styles.skeletonBlock} /></span>
        {hasSource && <span className={styles.sourceCell}><i className={styles.skeletonBlock} /></span>}
        <span className={styles.titleCell}><i className={styles.skeletonBlock} /><i className={styles.skeletonBlock} /></span>
        {hasResult && <span className={styles.result}><i className={styles.skeletonBlock} /></span>}
      </div>)}
      {!loading && problems.length === 0 && <div className={styles.empty}><strong>暂无题目</strong>{emptyText && emptyText !== '暂无题目' && <span>{emptyText}</span>}</div>}
      {!loading && problems.map(problem => <div
        className={styles.row + ' ' + columnsClass}
        role={onSelect ? 'button' : 'listitem'}
        tabIndex={onSelect ? 0 : undefined}
        key={problem.id}
        onClick={() => activate(problem.id)}
        onKeyDown={event => onKeyDown(event, problem.id)}
      >
        {hasStatus && <div className={styles.status}>{statusCell(problem)}</div>}
        <div className={styles.sequence}><span className={styles.sequenceBadge}>{activityProblemLabel(problem.orderIndex)}</span></div>
        {hasSource && <div className={styles.sourceCell} onClick={stopSourceClick}>{sourceCell(problem)}</div>}
        <div className={styles.titleCell}>
          <div className={styles.titleRow}>
            <strong className={styles.title} title={problem.title}>{problem.title}</strong>
            {onSelect && <ChevronRight size={16} className={styles.rowArrow} aria-hidden="true" />}
          </div>
          {problem.meta && <div className={styles.meta}>{problem.meta}</div>}
        </div>
        {hasResult && <div className={styles.result}>
          <strong>{problem.score ?? <span className={styles.muted}>—</span>}</strong>
          {problem.summary && <span>{problem.summary}</span>}
        </div>}
      </div>)}
    </div>
  </section>
}
