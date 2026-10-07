'use client'

import { useId, useState, type ReactNode } from 'react'
import { RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import styles from './ActivityContent.module.css'

export function ActivitySubmissionFilters({ label, primaryFilter, children, activeCount, onReset }: {
  label: string
  primaryFilter?: ReactNode
  children: ReactNode
  activeCount: number
  onReset: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const controlsId = useId()
  return <div className={styles.submissionFilters} role="search" aria-label={label}>
    {primaryFilter}
    <div className={styles.submissionAdvanced} data-expanded={expanded} id={controlsId}>{children}</div>
    <div className={styles.submissionFilterActions}>
      <Button className={styles.submissionExpand} variant="secondary" size="sm" iconOnly
        icon={<SlidersHorizontal size={16} />} aria-label={expanded ? '收起筛选' : '展开筛选'}
        aria-expanded={expanded} aria-controls={controlsId} onClick={() => setExpanded(value => !value)} />
      {activeCount > 0 && <span className={styles.submissionFilterCount} aria-label={`已选 ${activeCount} 个筛选条件`}>{activeCount}</span>}
      <Button variant="secondary" size="sm" iconOnly icon={<RotateCcw size={16} />} aria-label="重置筛选" onClick={onReset} />
    </div>
  </div>
}
