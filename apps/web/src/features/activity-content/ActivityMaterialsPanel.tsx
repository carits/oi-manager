'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { ActivityMaterial, ActivityMaterialList } from '@oi-manager/contracts'
import { Pencil, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Input, Textarea } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { publicErrorMessage } from '@/lib/humanErrors'
import { createClientUUID } from '@/lib/uuid'
import { saveBlobDownload } from '@/lib/download'
import { ActivityFileList } from './ActivityFileList'
import {
  downloadActivityFile, listActivityMaterials, updateActivityMaterial,
  uploadActivityMaterial, withdrawActivityMaterial, type ActivityMaterialScope,
} from './api/activityMaterialsApi'
import styles from './ActivityFiles.module.css'

type Props = ActivityMaterialScope & { scopeKey: string; refreshKey?: string }
type Editor = { kind: 'upload' } | { kind: 'edit'; item: ActivityMaterial }

export function ActivityMaterialsPanel(props: Props) {
  return <MaterialsPanel key={`${props.kind}:${props.id}:${props.scopeKey}`} {...props} />
}

function MaterialsPanel({ kind, id, refreshKey }: Props) {
  const scope = { kind, id }
  const label = kind === 'contest' ? '比赛资料' : kind === 'training' ? '训练资料' : '作业资料'
  const [data, setData] = useState<ActivityMaterialList>()
  const [loadError, setLoadError] = useState('')
  const [revision, setRevision] = useState(0)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [description, setDescription] = useState('')
  const [withdrawItem, setWithdrawItem] = useState<ActivityMaterial | null>(null)
  const [operationError, setOperationError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const lifetime = useRef<AbortController>()
  const uploadAttempt = useRef<{ file: File; description: string; requestKey: string }>()
  const dirtyScope = useId()
  const dirty = Boolean(editor && (editor.kind === 'upload' ? file || description : description !== (editor.item.description || '')))
  useUnsavedChanges(dirtyScope, dirty, `${file?.name || ''}:${file?.lastModified || ''}:${description}`)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setData(undefined)
    setLoadError('')
    void listActivityMaterials({ kind, id }, controller.signal).then(value => {
      if (!controller.signal.aborted) setData(value)
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(publicErrorMessage(error, `${label}加载失败，请重试`))
    })
    return () => controller.abort()
  }, [kind, id, label, refreshKey, revision])

  function closeEditor() {
    setEditor(null)
    setFile(null)
    setDescription('')
    setOperationError('')
    uploadAttempt.current = undefined
  }

  async function save() {
    const signal = lifetime.current?.signal
    if (!editor || busyRef.current || signal?.aborted || !data?.canManage) return
    if (editor.kind === 'upload' && !file) {
      setOperationError('请选择要上传的文件')
      return
    }
    busyRef.current = true
    setBusy(true)
    setOperationError('')
    try {
      let item: ActivityMaterial
      if (editor.kind === 'upload' && file) {
        if (uploadAttempt.current?.file !== file || uploadAttempt.current.description !== description) {
          uploadAttempt.current = { file, description, requestKey: createClientUUID() }
        }
        item = await uploadActivityMaterial(scope, file, description, uploadAttempt.current.requestKey, signal)
      } else if (editor.kind === 'edit') {
        const result = await updateActivityMaterial(scope, editor.item.id, description || null, signal)
        if (!result.ok) throw result.error
        item = result.data
      } else return
      if (signal?.aborted) return
      setData(current => current ? { ...current, items: [item, ...current.items.filter(value => value.id !== item.id)] } : current)
      closeEditor()
    } catch (error) {
      if (!signal?.aborted) setOperationError(publicErrorMessage(error, '资料保存失败，请重试'))
    } finally {
      busyRef.current = false
      if (!signal?.aborted) setBusy(false)
    }
  }

  async function withdraw() {
    const signal = lifetime.current?.signal
    if (!withdrawItem || busyRef.current || signal?.aborted || !data?.canManage) return
    busyRef.current = true
    setBusy(true)
    setOperationError('')
    try {
      const result = await withdrawActivityMaterial(scope, withdrawItem.id, signal)
      if (!result.ok) throw result.error
      if (signal?.aborted) return
      setData(current => current ? { ...current, items: current.items.filter(item => item.id !== result.data.id) } : current)
      setWithdrawItem(null)
    } catch (error) {
      if (!signal?.aborted) setOperationError(publicErrorMessage(error, '资料撤下失败，请重试'))
    } finally {
      busyRef.current = false
      if (!signal?.aborted) setBusy(false)
    }
  }

  async function download(item: ActivityMaterial) {
    const signal = lifetime.current?.signal
    try {
      const result = await downloadActivityFile(item.downloadUrl, signal)
      if (!signal?.aborted) saveBlobDownload(result.blob, item.fileName)
    } catch (error) {
      if (!signal?.aborted) setOperationError(publicErrorMessage(error, '资料下载失败，请重试'))
    }
  }

  if (loadError) return <LoadError compact message={loadError} onRetry={() => setRevision(value => value + 1)} />
  if (!data) return <SkeletonRegion rows={4} label={`${label}正在加载`} />
  if (!data.available) return <p className={styles.state}>{kind === 'contest' ? '比赛开始后可查看资料' : kind === 'training' ? '训练开始后可查看资料' : '作业开放后可查看资料'}</p>
  const items = [...data.items].sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt) || b.id - a.id)
  return <section className={styles.panel} aria-label={label}>
    <div className={styles.header}>
      <div className={styles.headerTitle}>
        <h3>{label}</h3>
        {items.length > 0 && <span className={styles.count}>{items.length}</span>}
      </div>
      {data.canManage && (
        <Button size="sm" variant="outline" icon={<Upload size={15} />} onClick={() => { closeEditor(); setEditor({ kind: 'upload' }) }}>
          上传资料
        </Button>
      )}
    </div>
    {operationError && !editor && !withdrawItem && <p role="alert" className={styles.error}>{operationError}</p>}
    {items.length ? <ActivityFileList files={items} onDownload={item => void download(item)} actions={data.canManage ? item => <>
      <Button size="sm" variant="ghost" iconOnly icon={<Pencil size={16} />} title={`编辑说明 ${item.fileName}`} aria-label={`编辑说明 ${item.fileName}`} onClick={() => {
        closeEditor(); setDescription(item.description || ''); setEditor({ kind: 'edit', item })
      }} />
      <Button size="sm" variant="ghost" iconOnly icon={<Trash2 size={16} />} title={`撤下 ${item.fileName}`} aria-label={`撤下 ${item.fileName}`} onClick={() => { setOperationError(''); setWithdrawItem(item) }} />
    </> : undefined} /> : <p className={styles.state}>暂无{label}</p>}
    <FormDialog isOpen={Boolean(editor)} title={editor?.kind === 'edit' ? '编辑资料说明' : '上传资料'} onClose={closeEditor}
      onSubmit={() => void save()} dirty={dirty} loading={busy} submitText={editor?.kind === 'edit' ? '保存' : '上传'} submitDisabled={editor?.kind === 'upload' && !file}>
      <div className={styles.form}>
        {editor?.kind === 'upload' && <FormField label="文件" required>
          <Input type="file" className={styles.fileInput} onChange={event => setFile(event.target.files?.[0] || null)} />
        </FormField>}
        <FormField label="说明"><Textarea value={description} rows={4} maxLength={1000} onChange={event => setDescription(event.target.value)} /></FormField>
        {operationError && <p role="alert" className={styles.error}>{operationError}</p>}
      </div>
    </FormDialog>
    <ConfirmDialog isOpen={Boolean(withdrawItem)} title="撤下资料？" danger loading={busy} confirmText="撤下"
      onClose={() => { setWithdrawItem(null); setOperationError('') }} onConfirm={() => void withdraw()}
      message={<div className={styles.confirmName}>确认撤下“{withdrawItem?.fileName}”？撤下后其他人将无法下载。
        {operationError && <p role="alert" className={styles.error}>{operationError}</p>}
      </div>} />
  </section>
}
