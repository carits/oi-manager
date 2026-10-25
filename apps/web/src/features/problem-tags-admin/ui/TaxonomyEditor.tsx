'use client'
import { useState } from 'react'
import { TagAdminTaxonomyCreateSchema, TagAdminTaxonomyUpdateSchema, type TagAdminTaxonomy } from '@oi-manager/contracts'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Input, Textarea } from '@/components/ui/FormControls'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { definition, dimensions, emptyDefinition } from '../model/presentation'
import { useAdminMutation } from '../model/useAdminMutation'
import styles from './Admin.module.css'

export function TaxonomyEditor({ taxonomy, onClose, onSaved }: { taxonomy?: TagAdminTaxonomy, onClose: () => void, onSaved: () => void }) {
  const saved = taxonomy ? definition(taxonomy.definitionSnapshot) : emptyDefinition()
  const initial = { ...saved, dimensions: dimensions.map(item => saved.dimensions.find(row => row.dimension === item.value) || { dimension: item.value, name: item.label, definition: '' }) }
  const [data, setData] = useState(initial)
  const [version, setVersion] = useState(taxonomy?.version || '')
  const [reason, setReason] = useState('')
  const mutation = useAdminMutation()
  const draft = { data, version, reason }
  const dirty = JSON.stringify(draft) !== JSON.stringify({ data: initial, version: taxonomy?.version || '', reason: '' })
  useUnsavedChanges('problem-tags-admin-taxonomy', dirty, JSON.stringify(draft))
  const save = () => {
    const body = { definitionSnapshot: data, reason }
    const result = taxonomy ? TagAdminTaxonomyUpdateSchema.safeParse({ ...body, expectedUpdatedAt: taxonomy.updatedAt, idempotencyKey: 'validation-only' }) : TagAdminTaxonomyCreateSchema.safeParse({ ...body, version, idempotencyKey: 'validation-only' })
    if (!result.success) { mutation.setError('请填写体系名称、版本、说明、六个维度的名称与定义及变更原因'); return }
    void mutation.run({ ...body, version }, key => taxonomy ? api.updateTaxonomy(taxonomy.id, { ...body, expectedUpdatedAt: taxonomy.updatedAt, idempotencyKey: key }) : api.createTaxonomy({ ...body, version, idempotencyKey: key }), onSaved)
  }
  return <FormDialog isOpen title={taxonomy ? '编辑标签体系' : '新建标签体系草稿'} size="xl" onClose={onClose} onSubmit={save} dirty={dirty} loading={mutation.busy}>
    <fieldset disabled={mutation.busy} className={styles.form}>
      <div className={styles.twoColumns}>
        <FormField label="体系名称" required><Input value={data.title} maxLength={120} onChange={event => setData({ ...data, title: event.target.value })} /></FormField>
        <FormField label="体系版本" required><Input value={version} disabled={Boolean(taxonomy)} maxLength={80} onChange={event => setVersion(event.target.value)} /></FormField>
      </div>
      <FormField label="体系说明" required><Textarea value={data.description} maxLength={4000} onChange={event => setData({ ...data, description: event.target.value })} /></FormField>
      {data.dimensions.map((item, index) => <fieldset key={item.dimension} className={styles.form}><legend>{dimensions[index].label}</legend>
        <FormField label="维度名称" required><Input value={item.name} maxLength={120} onChange={event => setData({ ...data, dimensions: data.dimensions.map((row, position) => position === index ? { ...row, name: event.target.value } : row) })} /></FormField>
        <FormField label="维度定义" required><Textarea value={item.definition} maxLength={4000} onChange={event => setData({ ...data, dimensions: data.dimensions.map((row, position) => position === index ? { ...row, definition: event.target.value } : row) })} /></FormField>
      </fieldset>)}
      <FormField label="变更原因" required><Textarea value={reason} maxLength={4000} onChange={event => setReason(event.target.value)} /></FormField>
      {mutation.error && <p role="alert" className={styles.error}>{mutation.error}</p>}
    </fieldset>
  </FormDialog>
}
