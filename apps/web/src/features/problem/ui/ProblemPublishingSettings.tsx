'use client'

import type { ProblemVisibility } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { OJ_PLATFORMS_NO_ALL as OJ_PLATFORMS } from '@/lib/oj-platforms'
import { libraryLabel, type LibraryScope } from '../model/problemLibraries'
import { getPublishStatusPresentation } from '../model/problemVisibilityPresentation'
import { ProblemVisibilityControl } from './ProblemVisibilityControl'
import unifiedStyles from './ProblemForm.unified.module.css'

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
    <div>
      <div className={unifiedStyles.u30}>
        <label className={unifiedStyles.u8}>题库归属</label>
        <p className={unifiedStyles.u31}>{libraryLabel[libraryScope]}</p>
      </div>
      {showStatus ? (
        <div className={unifiedStyles.u30}>
          <label className={unifiedStyles.u8}>发布状态</label>
          <Select
            aria-label="选择题目状态"
            value={status}
            onChange={(event) => onStatusChange(event.target.value)}
            className={unifiedStyles.u28}
          >
            <option value="draft">草稿</option>
            <option value="published">已发布</option>
            {status === 'archived' && <option value="archived">已停用</option>}
          </Select>
        </div>
      ) : (
        <div className={unifiedStyles.u30}>
          <label className={unifiedStyles.u8}>发布状态</label>
          <p className={unifiedStyles.u31}>
            <StatusBadge variant={publishBadge.variant}>{publishBadge.text}</StatusBadge>
          </p>
        </div>
      )}
      <div className={unifiedStyles.u30}>
        <ProblemVisibilityControl
          problemId={problemId}
          libraryScope={libraryScope}
          status={status}
          visibility={visibility}
          expectedUpdatedAt={expectedUpdatedAt}
          canManageVisibility={canManageVisibility}
          onVisibilityChanged={onVisibilityChanged}
          onOpenPlatformAdmission={onOpenPlatformAdmission}
        />
      </div>
      <div className={unifiedStyles.u30}>
        <label className={unifiedStyles.u8}>附加来源</label>
        <p className={unifiedStyles.u32}>最多 3 项，仅作来源记录，不参与题号检索。</p>
        {bindingsError ? <p role="alert" className={unifiedStyles.u32}>{bindingsError}</p> : <>
          {bindings.map((binding, index) => (
            <div key={index} className={unifiedStyles.u33}>
              <Select
                aria-label="选择 OJ 平台"
                value={binding.platform}
                onChange={(event) => onBindingChange(index, 'platform', event.target.value)}
                className={unifiedStyles.u28}
              >
                <option value="">选择平台</option>
                {OJ_PLATFORMS.map((platform) => (
                  <option key={platform.value} value={platform.value}>{platform.label}</option>
                ))}
              </Select>
              <Input
                type="text"
                value={binding.problemId}
                onChange={(event) => onBindingChange(index, 'problemId', event.target.value)}
                placeholder="题号"
                className={unifiedStyles.u34}
              />
              <Button
                variant="outline"
                type="button"
                onClick={() => onFetch(index)}
                disabled={fetching || !binding.platform || !binding.problemId.trim()}
                size="sm"
              >
                {fetching ? '拉取中...' : '拉取'}
              </Button>
              <Button variant="ghost" type="button" onClick={() => onRemove(index)} className={unifiedStyles.u35}>
                删除
              </Button>
            </div>
          ))}
          {bindings.length < 3 && (
            <Button variant="ghost" type="button" onClick={onAdd} className={unifiedStyles.u36}>
              + 添加绑定
            </Button>
          )}
        </>}
      </div>
    </div>
  )
}
