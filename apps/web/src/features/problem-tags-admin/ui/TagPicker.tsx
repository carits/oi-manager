'use client'
import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { TagAdminTag } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Input, Select } from '@/components/ui/FormControls'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import styles from './Admin.module.css'

export function TagPicker({ taxonomyId, dimension, value, onChange, label, excludeId, activeOnly = false, disabled = false }: {
  taxonomyId: number, dimension: TagAdminTag['dimension'], value: number | null, onChange: (id: number | null) => void,
  label: string, excludeId?: number, activeOnly?: boolean, disabled?: boolean,
}) {
  const { sessionKey } = useAuth()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const list = useFeatureResource(`admin-tag-picker:${taxonomyId}:${dimension}:${activeOnly}:${search}:${page}`, sessionKey,
    () => api.tags({ taxonomyId, dimension, q: search, page, pageSize: 20, ...(activeOnly ? { status: 'ACTIVE' as const } : {}) }), { keepPreviousData: false })
  const selected = useFeatureResource(`admin-tag-picker-selected:${value}`, sessionKey, () => api.tag(value!), { enabled: Boolean(value), keepPreviousData: false })
  const options = list.data?.items.filter(item => item.id !== excludeId && (activeOnly ? item.status === 'ACTIVE' : ['DRAFT', 'ACTIVE'].includes(item.status))) || []
  return <div className={styles.picker}>
    <FormField label={`${label}搜索`}><Input value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} disabled={disabled} maxLength={100} /></FormField>
    <FormField label={label}><Select value={value || ''} disabled={disabled || list.isLoading || Boolean(list.error)} onChange={event => onChange(event.target.value ? Number(event.target.value) : null)}>
      <option value="">未设置</option>
      {value && !options.some(item => item.id === value) && <option value={value}>{selected.data?.name || '当前关联标签'}</option>}
      {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select></FormField>
    {list.error && <div role="alert" className={styles.error}>{list.error.userMessage}<Button variant="text" onClick={() => void list.retry()}>重试</Button></div>}
    {selected.error && <p role="alert" className={styles.error}>当前关联标签暂时无法读取</p>}
    <div className={styles.actions}>
      <Button variant="ghost" iconOnly aria-label={`${label}上一页`} icon={<ChevronLeft size={16} />} disabled={disabled || page <= 1} onClick={() => setPage(page - 1)} />
      <span className={styles.muted}>第 {page} 页</span>
      <Button variant="ghost" iconOnly aria-label={`${label}下一页`} icon={<ChevronRight size={16} />} disabled={disabled || !list.data || page * 20 >= list.data.total} onClick={() => setPage(page + 1)} />
    </div>
  </div>
}
