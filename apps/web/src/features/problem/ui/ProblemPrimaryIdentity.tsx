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

export function ProblemPrimaryIdentity({ current, value, editing, editable, disabled, stable, published, statusLabel, onEditing, onChange }: Props) {
  const canEditIdentity = editable && current.platform !== 'carits'
  return <section className={styles.u30} aria-label="题目主身份">
    <strong>{ojPlatformDisplayName(current.platform)} · {current.problemId}</strong>
    <p className={styles.u32}>{statusLabel ?? (published ? '已发布' : '未发布')} · {stable ? '已有可用于正式评测的数据' : '尚无可用于正式评测的数据'}。仅通过主 OJ 和主题号检索。</p>
    {canEditIdentity && <Button type="button" variant="outline" disabled={disabled} onClick={() => { onChange(current); onEditing(!editing) }}>
      {editing ? '取消主身份修改' : '修改草稿主身份'}
    </Button>}
    {!canEditIdentity && <p className={styles.u32}>{current.platform === 'carits' ? 'Carits 题号从 1000 起自动递增分配，创建后不可修改。' : '已发布或被业务引用的主身份不可在普通编辑中修改。'}</p>}
    {editing && canEditIdentity && <div className={styles.u33}>
      <Select aria-label="主 OJ" value={value.platform} disabled={disabled} onChange={event => onChange({ ...value, platform: event.target.value })}>
        {!editablePlatforms.some(item => item.value === value.platform) && <option value={value.platform}>{ojPlatformDisplayName(value.platform)}（其他平台）</option>}
        {editablePlatforms.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </Select>
      <Input aria-label="主题号" value={value.problemId} disabled={disabled} onChange={event => onChange({ ...value, problemId: event.target.value })} />
      <span className={styles.u32}>显式修改将在保存时校验；题号区分大小写，附加来源不会改变主身份。</span>
    </div>}
  </section>
}
