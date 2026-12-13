'use client'

import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { OJ_PLATFORMS_NO_ALL, ojPlatformDisplayName } from '@/lib/oj-platforms'
import styles from './ProblemForm.unified.module.css'

const editablePlatforms = OJ_PLATFORMS_NO_ALL.filter(item => item.value !== 'carits')

export type ProblemPrimaryIdentityValue = { platform: string; problemId: string }

type Props = {
  current: ProblemPrimaryIdentityValue
  value: ProblemPrimaryIdentityValue
  editing: boolean
  editable: boolean
  disabled: boolean
  stable: boolean
  published: boolean
  statusLabel?: string
  onEditing: (editing: boolean) => void
  onChange: (value: ProblemPrimaryIdentityValue) => void
}

export function ProblemPrimaryIdentity({ current, value, editing, editable, disabled, onEditing, onChange }: Props) {
  const canEditIdentity = editable && current.platform !== 'carits'

  return (
    <section className={styles.metaSection} aria-label="题目主身份">
      <div className={styles.metaSectionHeader}>
        <h3 className={styles.metaSectionTitle}>题目身份</h3>
        {canEditIdentity && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => {
              onChange(current)
              onEditing(!editing)
            }}
          >
            {editing ? '取消主身份修改' : '修改草稿主身份'}
          </Button>
        )}
      </div>

      <div className={styles.identityRow}>
        <strong className={styles.identityValue}>
          {ojPlatformDisplayName(current.platform)} · {current.problemId}
        </strong>
        {!canEditIdentity && (
          <p className={styles.fieldHint}>
            {current.platform === 'carits'
              ? 'Carits 题号从 1000 起自动递增分配，创建后不可修改。'
              : '已发布或被业务引用的主身份不可在普通编辑中修改。'}
          </p>
        )}
      </div>

      {editing && canEditIdentity && (
        <div className={styles.fieldGroup}>
          <div className={styles.identityEditRow}>
            <Select
              aria-label="主 OJ"
              value={value.platform}
              disabled={disabled}
              onChange={event => onChange({ ...value, platform: event.target.value })}
            >
              {!editablePlatforms.some(item => item.value === value.platform) && (
                <option value={value.platform}>{ojPlatformDisplayName(value.platform)}（其他平台）</option>
              )}
              {editablePlatforms.map(item => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </Select>
            <Input
              aria-label="主题号"
              value={value.problemId}
              disabled={disabled}
              placeholder="输入题号"
              onChange={event => onChange({ ...value, problemId: event.target.value })}
            />
          </div>
          <span className={styles.fieldHint}>题号区分大小写，保存时生效。</span>
        </div>
      )}
    </section>
  )
}
