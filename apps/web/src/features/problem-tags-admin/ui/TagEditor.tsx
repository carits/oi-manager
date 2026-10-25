'use client'
import { useState } from 'react'
import { TagAdminTagCreateSchema, TagAdminTagUpdateSchema, type TagAdminTag, type TagAdminTagFields } from '@oi-manager/contracts'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { dimensions, lines, stringList } from '../model/presentation'
import { useAdminMutation } from '../model/useAdminMutation'
import { TagPicker } from './TagPicker'
import styles from './Admin.module.css'

export function TagEditor({ tag, taxonomyId, onClose, onSaved }: { tag?: TagAdminTag, taxonomyId: number, onClose: () => void, onSaved: () => void }) {
  const initial: TagAdminTagFields = tag ? { dimension: tag.dimension, parentId: tag.parentId, name: tag.name, nameEn: tag.nameEn, definition: tag.definition, inclusionCriteria: tag.inclusionCriteria, exclusionCriteria: tag.exclusionCriteria, confusableWith: stringList(tag.confusableWith), examples: stringList(tag.examples) } : { dimension: 'K', parentId: null, name: '', nameEn: null, definition: '', inclusionCriteria: '', exclusionCriteria: '', confusableWith: [], examples: [] }
  const [fields, setFields] = useState(initial)
  const [code, setCode] = useState(tag?.code || '')
  const [confusable, setConfusable] = useState(initial.confusableWith.join('\n'))
  const [examples, setExamples] = useState(initial.examples.join('\n'))
  const [reason, setReason] = useState('')
  const mutation = useAdminMutation()
  const draft = { ...fields, code, confusable, examples, reason }
  const dirty = JSON.stringify(draft) !== JSON.stringify({ ...initial, code: tag?.code || '', confusable: initial.confusableWith.join('\n'), examples: initial.examples.join('\n'), reason: '' })
  useUnsavedChanges('problem-tags-admin-editor', dirty, JSON.stringify(draft))
  const change = <K extends keyof TagAdminTagFields>(key: K, value: TagAdminTagFields[K]) => setFields(current => ({ ...current, [key]: value }))
  const save = () => {
    const body = { ...fields, confusableWith: lines(confusable), examples: lines(examples), reason }
    const parsed = tag
      ? TagAdminTagUpdateSchema.safeParse({ ...body, expectedUpdatedAt: tag.updatedAt, idempotencyKey: 'validation-only' })
      : TagAdminTagCreateSchema.safeParse({ ...body, taxonomyId, code, idempotencyKey: 'validation-only' })
    if (!parsed.success) { mutation.setError('请填写名称、维度、完整定义、适用及排除条件（各至少十字），检查编码及变更原因'); return }
    void mutation.run({ ...body, code, taxonomyId }, key => tag
      ? api.updateTag(tag.id, { ...body, expectedUpdatedAt: tag.updatedAt, idempotencyKey: key })
      : api.createTag({ ...body, taxonomyId, code, idempotencyKey: key }), onSaved)
  }
  return <FormDialog isOpen title={tag ? '编辑标签定义' : '新建标签草稿'} size="xl" onClose={onClose} onSubmit={save} dirty={dirty} loading={mutation.busy}>
    <fieldset disabled={mutation.busy} className={styles.form}>
      <div className={styles.twoColumns}>
        <FormField label="标签名称" required><Input value={fields.name} maxLength={120} onChange={event => change('name', event.target.value)} /></FormField>
        <FormField label="英文名称"><Input value={fields.nameEn || ''} maxLength={120} onChange={event => change('nameEn', event.target.value || null)} /></FormField>
        <FormField label="标签编码" required><Input value={code} disabled={Boolean(tag)} maxLength={81} onChange={event => setCode(event.target.value)} /></FormField>
        <FormField label="维度" required><Select value={fields.dimension} disabled={Boolean(tag && tag.status !== 'DRAFT')} onChange={event => { change('dimension', event.target.value as TagAdminTag['dimension']); change('parentId', null) }}>{dimensions.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></FormField>
      </div>
      <TagPicker key={fields.dimension} taxonomyId={taxonomyId} dimension={fields.dimension} value={fields.parentId} onChange={value => change('parentId', value)} label="目录父标签" excludeId={tag?.id} disabled={mutation.busy} />
      <FormField label="定义" required><Textarea value={fields.definition} rows={3} maxLength={4000} onChange={event => change('definition', event.target.value)} /></FormField>
      <div className={styles.twoColumns}>
        <FormField label="适用条件" required><Textarea value={fields.inclusionCriteria} rows={4} maxLength={4000} onChange={event => change('inclusionCriteria', event.target.value)} /></FormField>
        <FormField label="排除条件" required><Textarea value={fields.exclusionCriteria} rows={4} maxLength={4000} onChange={event => change('exclusionCriteria', event.target.value)} /></FormField>
        <FormField label="易混标签"><Textarea value={confusable} rows={4} onChange={event => setConfusable(event.target.value)} /></FormField>
        <FormField label="示例"><Textarea value={examples} rows={4} onChange={event => setExamples(event.target.value)} /></FormField>
      </div>
      <FormField label="变更原因" required><Textarea value={reason} maxLength={4000} onChange={event => setReason(event.target.value)} /></FormField>
      {mutation.error && <p className={styles.error} role="alert">{mutation.error}</p>}
    </fieldset>
  </FormDialog>
}
