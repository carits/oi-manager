'use client'

import { getLanguageLabel } from '@/lib/judge-constants'

import { publicErrorMessage } from '@/lib/humanErrors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import unifiedStyles from './StatementVersionWorkspace.unified.module.css'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { Button } from '@/components/ui/Button'
import type {
  ProblemStatementVersion as Version,
  ProblemStatementVersionCreateInput,
  ProblemStatementVersionList as VersionList,
  ProblemStatementVersionMetadataInput,
} from '@oi-manager/contracts'
import { ActivityDocument, ProblemReadingSurface } from '@/features/activity-content'
import { useSearchParams } from 'next/navigation'
import { MarkdownEditor } from '@/components/ui/MarkdownEditor'
import { ConfirmDialog, DetailDialog, FormDialog } from '@/components/ui/Dialogs'
import { useToast } from '@/components/ui/Toast'
import {
  createProblemStatementVersion,
  deleteProblemStatementVersion,
  getProblemStatementVersion,
  listProblemStatementVersions,
  problemStatementVersionFileUrl,
  updateProblemStatementVersionContent,
  updateProblemStatementVersionMetadata,
  uploadProblemStatementVersionPdf,
} from '../api/problemStatementVersionApi'

export function StatementVersionWorkspace({ problemId, managementOpen, onManagementClose, onSelectionChange, refreshKey = 0 }: {
  problemId: string
  managementOpen: boolean
  onManagementClose: () => void
  onSelectionChange: (version: Version | null) => void
  refreshKey?: number
}) {
  const toast = useToast()
  const requestedVersion = useSearchParams().get('statementVersion')
  const [selectionPending, setSelectionPending] = useState(false)
  const [data, setData] = useState<VersionList | null>(null)
  const [selected, setSelected] = useState<Version | null>(null)
  const [loading, setLoading] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [language, setLanguage] = useState('zh')
  const [visibility, setVisibility] = useState<'private' | 'public'>('private')
  const [createMode, setCreateMode] = useState<'current' | 'blank'>('current')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const removing = useRef(false)
  const [deleteTarget, setDeleteTarget] = useState<Version | null>(null)
  const [saving, setSaving] = useState(false)
  const pdfInputRef = useRef<HTMLInputElement>(null)
  const selectedRef = useRef<Version | null>(null)
  const selectionRevision = useRef(0)
  const loadRevision = useRef(0)

  const selectVersion = (version: Version | null) => {
    selectionRevision.current += 1
    selectedRef.current = version
    setSelected(version)
  }

  const load = useCallback(async (all = showAll) => {
    const requestRevision = ++loadRevision.current
    const initialSelectionRevision = selectionRevision.current
    setLoading(true)
    try {
      const response = await listProblemStatementVersions(problemId, { pageSize: all ? 50 : 10 })
      if (requestRevision !== loadRevision.current) return
      setData(response)
      const requested = new URL(window.location.href).searchParams.get('statementVersion')
      const allRows = [...response.official, ...response.mine, ...response.public]
      let next = requested ? allRows.find(item => item.id === requested) : null
      if (requested && !next) {
        try {
          next = await getProblemStatementVersion(problemId, requested)
        } catch {
          toast.warning('指定题面不可访问，已回到默认官方题面')
        }
      }
      next ||= selectedRef.current ? allRows.find(item => item.id === selectedRef.current?.id) : null
      next ||= response.official[0] || response.mine[0] || response.public[0] || null
      if (next && !next.isOfficial && next.content === undefined) next = await getProblemStatementVersion(problemId, next.id)
      // 列表刷新不能覆盖请求期间用户新选择的题面。
      if (requestRevision !== loadRevision.current || initialSelectionRevision !== selectionRevision.current) return
      selectedRef.current = next
      setSelected(next)
    } catch (error) {
      if (requestRevision === loadRevision.current) toast.error(publicErrorMessage(error, '加载题面版本失败'))
    } finally {
      if (requestRevision === loadRevision.current) setLoading(false)
    }
  }, [problemId, showAll, toast])

  useEffect(() => { void load() }, [problemId, showAll, requestedVersion, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onSelectionChange(selectionPending ? null : selected)
  }, [selected, selectionPending, onSelectionChange])

  useEffect(() => () => {
    loadRevision.current += 1
    selectionRevision.current += 1
  }, [])

  const choose = async (item: Version) => {
    const revision = ++selectionRevision.current
    setSelectionPending(true)
    let detail = item
    if (!item.isOfficial && item.content === undefined) {
      try {
        detail = await getProblemStatementVersion(problemId, item.id)
      } catch (error) {
        if (revision === selectionRevision.current) {
          setSelectionPending(false)
          toast.error(publicErrorMessage(error, '题面不可访问'))
        }
        return
      }
    }
    if (revision !== selectionRevision.current) return
    selectedRef.current = detail
    setSelected(detail)
    setSelectionPending(false)
    setEditing(false)
    const url = new URL(window.location.href)
    url.searchParams.set('statementVersion', item.id)
    window.history.replaceState({}, '', url)
  }

  const openCreate = (base?: Version | null) => {
    if (base) selectVersion(base)
    setName('')
    setLanguage(base?.language || 'zh')
    setVisibility('private')
    setCreateMode(base ? 'current' : 'blank')
    onManagementClose()
    setCreateOpen(true)
  }

  const create = async () => {
    setSaving(true)
    const source: ProblemStatementVersionCreateInput['source'] = createMode === 'blank' || !selected
      ? { type: 'blank' }
      : selected.isOfficial ? { type: 'canonical', id: selected.id } : { type: 'user', id: selected.id }
    try {
      const response = await createProblemStatementVersion(problemId, {
        name, language, visibility, format: selected?.format || 'markdown', source,
      })
      if (!response.ok) {
        toast.error(response.error.userMessage || '创建失败')
        return
      }
      setCreateOpen(false)
      await choose(response.data)
      setShowAll(true)
      await load(true)
      if (response.data.format === 'markdown') { setDraft(response.data.content || ''); setEditing(true) }
      toast.success('题面版本已创建')
    } finally {
      setSaving(false)
    }
  }

  const saveContent = async () => {
    if (!selected?.isMine) return
    setSaving(true)
    try {
      const response = await updateProblemStatementVersionContent(problemId, selected.id, { content: draft, title: selected.title })
      if (response.ok) {
        selectVersion(response.data)
        setEditing(false)
        toast.success('题面已保存')
        await load(showAll)
      } else toast.error(response.error.userMessage || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const patchSelected = async (body: ProblemStatementVersionMetadataInput) => {
    if (!selected?.isMine) return
    const response = await updateProblemStatementVersionMetadata(problemId, selected.id, body)
    if (response.ok) { selectVersion(response.data); await load(showAll) }
    else toast.error(response.error.userMessage || '修改失败')
  }

  const remove = async () => {
    if (saving || removing.current || !selected?.isMine || selected.id !== deleteTarget?.id) return
    removing.current = true
    setSaving(true)
    try {
      const response = await deleteProblemStatementVersion(problemId, selected.id)
      if (response.ok) {
        toast.success('题面已删除')
        selectVersion(null)
        const url = new URL(window.location.href)
        url.searchParams.delete('statementVersion')
        window.history.replaceState({}, '', url)
        await load(showAll)
      }
      else toast.error(response.error.userMessage || '删除失败')
    } catch {
      toast.error('删除失败，请重试')
    } finally {
      removing.current = false
      setSaving(false)
      setDeleteTarget(null)
    }
  }

  const uploadPdf = async (file: File | undefined) => {
    if (!selected?.isMine || !file) return
    const body = new FormData()
    body.append('file', file)
    setSaving(true)
    const response = await uploadProblemStatementVersionPdf(problemId, selected.id, body)
    if (response.success && response.data) {
      selectVersion(response.data)
      setEditing(false)
      toast.success('PDF 题面已上传')
      await load(showAll)
    } else console.error('Statement PDF upload response:', response); toast.error('PDF 上传失败')
    if (pdfInputRef.current) pdfInputRef.current.value = ''
    setSaving(false)
  }

  const groups = useMemo(() => data ? [
    { title: '官方', rows: data.official },
    { title: '我的题面', rows: data.mine },
    { title: '公开题面', rows: data.public },
  ] : [], [data])

  const versions = useMemo(() => {
    const rows = groups.flatMap(group => group.rows)
    if (selected && !rows.some(item => item.id === selected.id)) rows.push(selected)
    return rows.filter((item, index) => rows.findIndex(row => row.id === item.id) === index)
  }, [groups, selected])

  const itemButton = (item: Version) => (
    <Button variant="ghost" key={`${item.isOfficial ? 'official' : 'user'}-${item.id}`} onClick={() => choose(item)} className={unifiedStyles.versionButton} aria-selected={selected?.id === item.id}>
      <strong className={unifiedStyles.versionName}>{item.name}</strong>
      <span className={unifiedStyles.versionMeta}>
        {item.isOfficial ? '系统 · 官方' : `${item.authorUsername || ''} · ${item.isMine ? (item.visibility === 'public' ? '我的 · 公开' : '我的 · 私有') : '公开'}`} · {getLanguageLabel(item.language)}
      </span>
    </Button>
  )

  if (loading && !data) return <div className={unifiedStyles.loading}>正在加载题面版本…</div>

  return (
    <div className={unifiedStyles.workspace} data-testid="problem-statement-workspace">
      <ConfirmDialog isOpen={Boolean(deleteTarget && selected?.id === deleteTarget.id)}
        onClose={() => setDeleteTarget(null)} onConfirm={remove} loading={saving}
        title={`删除题面「${deleteTarget?.name}」？`}
        message="之前已在活动中使用的内容不会受影响。" confirmText="删除" danger />
      <ProblemReadingSurface
        statements={versions.map(item => ({
          id: item.id, label: item.name, detail: item.isOfficial ? '官方题面' : item.authorUsername || undefined,
          format: item.format, content: item.content, fileUrl: item.fileUrl,
        }))}
        selectedStatementId={selected?.id}
        onSelectStatement={id => { const item = versions.find(row => row.id === id); if (item) void choose(item) }}
        contentState={<div data-testid="problem-statement-content">
          {!selected ? <div className={unifiedStyles.emptyStatement}>暂无题面</div>
            : editing ? <div className={unifiedStyles.editor}>
              <MarkdownEditor value={draft} onChange={setDraft} minHeight="480px" showPreview />
              <div className={unifiedStyles.editorActions}><Button variant="ghost" onClick={() => setEditing(false)}>取消</Button><Button variant="ghost" onClick={saveContent} disabled={saving}>{saving ? '保存中…' : '保存'}</Button></div>
            </div>
            : <ActivityDocument document={{
              id: selected.id, label: selected.name, format: selected.format,
              content: selected.content || '暂无题面内容',
              fileUrl: selected.fileUrl ? problemStatementVersionFileUrl(problemId, selected.id) : null,
            }} />}
        </div>}
      />
      <DetailDialog isOpen={managementOpen} onClose={onManagementClose} title="管理题面" size="md">
        <div className={unifiedStyles.versionPanel}>
          <div className={unifiedStyles.panelHeader}>
            <strong>题面版本</strong><Button variant="ghost" onClick={() => openCreate(selected)} className={unifiedStyles.createButton}>+ 创建</Button>
          </div>
          {groups.map(group => <section key={group.title} className={unifiedStyles.versionGroup}>
            <div className={unifiedStyles.groupTitle}>{group.title}</div>
            {group.rows.length ? group.rows.map(itemButton) : <div className={unifiedStyles.emptyGroup}>暂无</div>}
          </section>)}
          {data && data.publicPagination.total > data.public.length && <Button variant="ghost" onClick={() => setShowAll(true)} className={unifiedStyles.showMore}>查看全部公开题面</Button>}
          {selected?.isMine && <div className={unifiedStyles.ownerActions}>
            {selected.format === 'markdown' && <Button variant="ghost" onClick={() => { setDraft(selected.content || ''); setEditing(true); onManagementClose() }}>编辑</Button>}
            <Input ref={pdfInputRef} type="file" accept="application/pdf,.pdf" hidden onChange={event => void uploadPdf(event.target.files?.[0])} />
            <Button variant="ghost" onClick={() => pdfInputRef.current?.click()} disabled={saving}>{selected.format === 'pdf' ? '替换 PDF' : '改用 PDF'}</Button>
            <Button variant="ghost" onClick={() => { const next = window.prompt('新的题面名称', selected.name); if (next) void patchSelected({ name: next }) }}>重命名</Button>
            <Button variant="ghost" onClick={() => patchSelected({ visibility: selected.visibility === 'public' ? 'private' : 'public' })}>{selected.visibility === 'public' ? '设为私有' : '设为公开'}</Button>
            <Button variant="ghost" onClick={() => setDeleteTarget(selected)} disabled={saving} className={unifiedStyles.deleteButton}>删除</Button>
          </div>}
        </div>
      </DetailDialog>
      <FormDialog isOpen={createOpen} onClose={() => setCreateOpen(false)} title="创建题面版本" size="md" footer={<div className={unifiedStyles.dialogActions}><Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button><Button variant="ghost" onClick={create} disabled={saving || !name.trim()}>{saving ? '创建中…' : '创建并编辑'}</Button></div>}>
        <div className={unifiedStyles.createForm}>
          {createMode === 'current' && selected && <div className={unifiedStyles.sourceNote}>基于：{selected.authorUsername || '系统'} / {selected.name}</div>}
          <label>创建方式<Select value={createMode} onChange={event => setCreateMode(event.target.value as 'current' | 'blank')} className={unifiedStyles.selectControl}><option value="current">基于当前题面创建</option><option value="blank">创建空白题面</option></Select></label>
          <label>题面名称 *<Input value={name} onChange={event => setName(event.target.value)} maxLength={80} className={unifiedStyles.nameInput} /></label>
          <label>语言<Select value={language} onChange={event => setLanguage(event.target.value)} className={unifiedStyles.selectControl}><option value="zh">中文</option><option value="en">English</option></Select></label>
          <label>可见性<Select value={visibility} onChange={event => setVisibility(event.target.value as 'private' | 'public')} className={unifiedStyles.selectControl}><option value="private">私有</option><option value="public">公开</option></Select></label>
        </div>
      </FormDialog>
    </div>
  )
}
