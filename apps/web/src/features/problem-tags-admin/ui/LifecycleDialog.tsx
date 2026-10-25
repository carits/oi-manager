'use client'
import { useState } from 'react'
import type { TagAdminTag, TagAdminTaxonomy } from '@oi-manager/contracts'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Textarea } from '@/components/ui/FormControls'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { problemTagsAdminApi as api } from '../api/problemTagsAdminApi'
import { actionLabel } from '../model/presentation'
import { useAdminMutation } from '../model/useAdminMutation'
import { TagPicker } from './TagPicker'
import styles from './Admin.module.css'

export type LifecycleAction = { action: 'activate' | 'deprecate' | 'merge', tag: TagAdminTag } | { action: 'publish' | 'archive', taxonomy: TagAdminTaxonomy }
export function LifecycleDialog({ command, onClose, onSaved }: { command: LifecycleAction, onClose: () => void, onSaved: () => void }) {
  const [reason, setReason] = useState('')
  const [target, setTarget] = useState<number | null>(null)
  const mutation = useAdminMutation()
  const dirty = Boolean(reason || target)
  useUnsavedChanges('problem-tags-admin-lifecycle', dirty, JSON.stringify({ reason, target }))
  const save = () => {
    if (!reason.trim() || (command.action === 'merge' && !target)) { mutation.setError('请填写变更原因，并为合并操作选择目标标签'); return }
    const body = { reason, expectedUpdatedAt: 'tag' in command ? command.tag.updatedAt : command.taxonomy.updatedAt }
    void mutation.run<unknown>({ ...body, action: command.action, target }, key => {
      const input = { ...body, idempotencyKey: key }
      if ('taxonomy' in command) return command.action === 'publish' ? api.publishTaxonomy(command.taxonomy.id, input) : api.archiveTaxonomy(command.taxonomy.id, input)
      if (command.action === 'activate') return api.activateTag(command.tag.id, input)
      if (command.action === 'deprecate') return api.deprecateTag(command.tag.id, input)
      return api.mergeTag(command.tag.id, { ...input, targetTagId: target! })
    }, onSaved)
  }
  const subject = 'tag' in command ? command.tag.name : command.taxonomy.version
  return <FormDialog isOpen title={`${actionLabel(command.action)}：${subject}`} onClose={onClose} onSubmit={save} dirty={dirty} loading={mutation.busy} danger={['deprecate', 'merge', 'archive'].includes(command.action)} submitText={actionLabel(command.action)}>
    <fieldset className={styles.form} disabled={mutation.busy}>
      {command.action === 'merge' && <TagPicker taxonomyId={command.tag.taxonomyId} dimension={command.tag.dimension} value={target} onChange={setTarget} excludeId={command.tag.id} label="合并目标" activeOnly disabled={mutation.busy} />}
      <FormField label="变更原因" required><Textarea value={reason} maxLength={4000} rows={4} onChange={event => setReason(event.target.value)} /></FormField>
      {mutation.error && <p role="alert" className={styles.error}>{mutation.error}</p>}
    </fieldset>
  </FormDialog>
}
