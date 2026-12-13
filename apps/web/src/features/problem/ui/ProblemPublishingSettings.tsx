'use client'

import type { ProblemVisibility } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { OJ_PLATFORMS_NO_ALL as OJ_PLATFORMS } from '@/lib/oj-platforms'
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
  onOpenPlatformAdmission?: () => void
  bindings: ProblemOjBinding[]
  bindingsError?: string
  fetching: boolean
  onStatusChange: (value: string) => void
  onBindingChange: (index: number, field: 'platform' | 'problemId', value: string) => void
  onFetch: (index: number) => void
  onRemove: (index: number) => void
  onAdd: () => void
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
  onOpenPlatformAdmission,
  bindings,
  bindingsError,
  fetching,
  onStatusChange,
  onBindingChange,
  onFetch,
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
          onOpenPlatformAdmission={onOpenPlatformAdmission}
        />
      </div>

      <div className={styles.publishingDivider}>
        <div className={styles.metaSectionHeader}>
          <span className={styles.fieldLabel}>附加来源</span>
          {!bindingsError && bindings.length < 3 && (
            <Button variant="outline" size="sm" type="button" onClick={onAdd}>
              + 添加来源
            </Button>
          )}
        </div>
        <p className={styles.fieldHint}>最多 3 项，仅作来源记录，不参与题号检索。</p>

        {bindingsError ? (
          <p role="alert" className={styles.fieldError}>{bindingsError}</p>
        ) : bindings.length > 0 ? (
          <div className={styles.bindingList}>
            {bindings.map((binding, index) => (
              <div key={index} className={styles.bindingRow}>
                <Select
                  aria-label={`附加来源 ${index + 1} OJ 平台`}
                  value={binding.platform}
                  onChange={(event) => onBindingChange(index, 'platform', event.target.value)}
                >
                  <option value="">选择平台</option>
                  {OJ_PLATFORMS.map((platform) => (
                    <option key={platform.value} value={platform.value}>{platform.label}</option>
                  ))}
                </Select>
                <Input
                  type="text"
                  aria-label={`附加来源 ${index + 1} 题号`}
                  value={binding.problemId}
                  onChange={(event) => onBindingChange(index, 'problemId', event.target.value)}
                  placeholder="题号"
                />
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => onFetch(index)}
                  disabled={fetching || !binding.platform || !binding.problemId.trim()}
                  size="sm"
                >
                  {fetching ? '拉取中…' : '拉取'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => onRemove(index)}
                  className={styles.dangerGhostButton}
                >
                  删除
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
