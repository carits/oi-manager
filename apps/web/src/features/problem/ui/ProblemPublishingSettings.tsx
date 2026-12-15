'use client'

import type { ProblemVisibility } from '@oi-manager/contracts'
import { Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ProblemRelatedSources } from './ProblemRelatedSources'
import { libraryLabel, type LibraryScope } from '../model/problemLibraries'
import { getPublishStatusPresentation } from '../model/problemVisibilityPresentation'
import { ProblemVisibilityControl } from './ProblemVisibilityControl'
import styles from './ProblemForm.unified.module.css'

export type ProblemOjBinding = { platform: string; problemId: string; url?: string }

type Props = {
  problemId?: string
  libraryScope: LibraryScope
  showStatus?: boolean
  status: string
  visibility?: ProblemVisibility
  expectedUpdatedAt?: string
  canManageVisibility?: boolean
  onVisibilityChanged?: (result: { visibility: ProblemVisibility; updatedAt: string }) => void
  bindings: ProblemOjBinding[]
  bindingsError?: string
  primary?: ProblemOjBinding
  pathPrefix?: string
  onStatusChange: (value: string) => void
  onRemove: (index: number) => void
  onAdd: (binding: ProblemOjBinding) => void
}

export function ProblemPublishingSettings({
  problemId,
  libraryScope,
  showStatus = true,
  status,
  visibility = 'private',
  expectedUpdatedAt,
  canManageVisibility = false,
  onVisibilityChanged,
  bindings,
  bindingsError,
  primary,
  pathPrefix,
  onStatusChange,
  onRemove,
  onAdd,
}: Props) {
  const publishBadge = getPublishStatusPresentation(status, libraryScope)

  return (
    <section className={styles.metaSection} aria-label="发布设置">
      <div className={styles.metaSectionHeader}>
        <h3 className={styles.metaSectionTitle}>发布设置</h3>
      </div>

      <div className={styles.publishingSummaryGrid}>
        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>题库归属</span>
          <p className={styles.summaryValue}>{libraryLabel[libraryScope]}</p>
        </div>

        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>发布状态</span>
          {showStatus ? (
            <Select
              aria-label="选择题目状态"
              value={status}
              onChange={(event) => onStatusChange(event.target.value)}
              className={styles.compactSelect}
            >
              <option value="draft">草稿</option>
              <option value="published">已发布</option>
              {status === 'archived' && <option value="archived">已停用</option>}
            </Select>
          ) : (
            <p className={styles.summaryValue}>
              <StatusBadge variant={publishBadge.variant}>{publishBadge.text}</StatusBadge>
            </p>
          )}
        </div>
      </div>

      <div className={styles.publishingDivider}>
        <ProblemVisibilityControl
          problemId={problemId}
          libraryScope={libraryScope}
          status={status}
          visibility={visibility}
          expectedUpdatedAt={expectedUpdatedAt}
          canManageVisibility={canManageVisibility}
          embedded
          onVisibilityChanged={onVisibilityChanged}
        />
      </div>

      <div className={styles.publishingDivider}>
        <ProblemRelatedSources primary={primary} currentId={problemId} pathPrefix={pathPrefix}
          bindings={bindings} bindingsError={bindingsError} onAdd={onAdd} onRemove={onRemove} />
      </div>
    </section>
  )
}
