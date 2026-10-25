'use client'
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { EndpointData, ProblemTagAdminContracts, TagAdminTag } from '@oi-manager/contracts'
import { useAuth } from '@/features/auth'
import { useFeatureResource } from '@/hooks/data/useFeatureResource'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { FormDialog } from '@/components/ui/Dialogs'
import { Button } from '@/components/ui/Button'
import { FormField } from '@/components/ui/FormField'
import { Select, Textarea } from '@/components/ui/FormControls'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { relationTypes, record } from '../model/presentation'
import { useAdminMutation } from '../model/useAdminMutation'
import { TagPicker } from './TagPicker'
import styles from './Admin.module.css'

type Data = EndpointData<typeof ProblemTagAdminContracts.getPrerequisites>
export function PrerequisitesEditor({ tag, onClose, onSaved }: { tag: TagAdminTag, onClose: () => void, onSaved: () => void }) {
  const { sessionKey } = useAuth()
  const resource = useFeatureResource(`admin-tag-prerequisites:${tag.id}:${tag.updatedAt}`, sessionKey, () => api.prerequisites(tag.id), { keepPreviousData: false, dedupingInterval: 0 })
  if (resource.data) return <PrerequisitesForm data={resource.data} onClose={onClose} onSaved={onSaved} />
  return <FormDialog isOpen title="知识前置关系" onClose={onClose} size="lg">
    {resource.error ? <div role="alert" className={styles.error}>{resource.error.userMessage}<Button variant="text" onClick={() => void resource.retry()}>重试</Button></div> : <SkeletonRegion rows={4} />}
  </FormDialog>
}
function PrerequisitesForm({ data: loaded, onClose, onSaved }: { data: Data, onClose: () => void, onSaved: () => void }) {
  const [data] = useState(loaded)
  const initial = data.items.map((item, index) => ({ ...item, rowKey: index, evidence: typeof record(item.evidence).statement === 'string' ? record(item.evidence).statement as string : '' }))
  const [items, setItems] = useState(initial)
  const [reason, setReason] = useState('')
  const [sequence, setSequence] = useState(initial.length)
  const mutation = useAdminMutation()
  const dirty = JSON.stringify(items) !== JSON.stringify(initial) || Boolean(reason)
  useUnsavedChanges('problem-tags-admin-prerequisites', dirty, JSON.stringify({ items, reason }))
  const save = () => {
    if (!reason.trim() || items.some(item => !item.prerequisiteTagId || !item.evidence.trim()) || items.length > 100 || new Set(items.map(item => item.prerequisiteTagId)).size !== items.length) { mutation.setError('请为每条关系选择不同的前置知识、填写依据及变更原因'); return }
    const body = { items: items.map(item => ({ prerequisiteTagId: item.prerequisiteTagId, relationType: item.relationType, evidence: item.evidence })), reason, expectedUpdatedAt: data.tag.updatedAt }
    void mutation.run(body, key => api.setPrerequisites(data.tag.id, { ...body, idempotencyKey: key }), onSaved)
  }
  return <FormDialog isOpen title={`${data.tag.name}的前置知识`} size="xl" onClose={onClose} onSubmit={save} dirty={dirty} loading={mutation.busy}>
    <fieldset className={styles.form} disabled={mutation.busy}>
      {items.length === 0 && <p className={styles.muted}>尚未设置前置知识</p>}
      {items.map((item, index) => <div key={item.rowKey} className={styles.relation}>
        <div className={styles.header}><strong>前置关系 {index + 1}</strong><Button variant="ghost" iconOnly aria-label={`移除前置关系${index + 1}`} icon={<Trash2 size={16} />} onClick={() => setItems(items.filter(row => row.rowKey !== item.rowKey))} /></div>
        <TagPicker taxonomyId={data.tag.taxonomyId} dimension="K" value={item.prerequisiteTagId || null} label={`前置知识${index + 1}`} excludeId={data.tag.id} onChange={id => setItems(items.map(row => row.rowKey === item.rowKey ? { ...row, prerequisiteTagId: id || 0 } : row))} disabled={mutation.busy} />
        <FormField label="关系类型"><Select value={item.relationType} onChange={event => setItems(items.map(row => row.rowKey === item.rowKey ? { ...row, relationType: event.target.value as typeof item.relationType } : row))}>{relationTypes.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</Select></FormField>
        <FormField label="关系依据" required><Textarea value={item.evidence} maxLength={4000} onChange={event => setItems(items.map(row => row.rowKey === item.rowKey ? { ...row, evidence: event.target.value } : row))} /></FormField>
      </div>)}
      <Button variant="outline" icon={<Plus size={16} />} disabled={items.length >= 100} onClick={() => { setItems([...items, { rowKey: sequence, prerequisiteTagId: 0, prerequisiteName: '', relationType: 'REQUIRED', evidence: '' }]); setSequence(sequence + 1) }}>添加前置知识</Button>
      <FormField label="变更原因" required><Textarea value={reason} maxLength={4000} onChange={event => setReason(event.target.value)} /></FormField>
      {mutation.error && <p role="alert" className={styles.error}>{mutation.error}</p>}
    </fieldset>
  </FormDialog>
}
