'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Save } from 'lucide-react'
import type { ChatReportDetail, ChatReportStatus, ChatReportSummary } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog, FormDialog } from '@/components/ui/Dialogs'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import { Section } from '@/components/ui/Section'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Table } from '@/components/ui/Table'
import { useToast } from '@/components/ui/Toast'
import { reviewStatusLabel } from '@/lib/humanPresentation'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getPlatformChatReport, getPlatformChatStorage, listPlatformChatReports, reviewPlatformChatReport, updatePlatformChatStorage } from '../api/chatApi'
import styles from './ChatReportWorkbench.module.css'

const errorMessage = publicErrorMessage
const bytesPerMB = 1024 * 1024
type ChatStorageAdmin = Awaited<ReturnType<typeof getPlatformChatStorage>>
type ChatStorageUpdate = Parameters<typeof updatePlatformChatStorage>[0]

function storageLimit(value: string) {
  const mb = value.trim() ? Number(value) : NaN
  const bytes = mb * bytesPerMB
  return Number.isSafeInteger(bytes) && mb >= 1 && mb <= 1024 ? bytes : undefined
}

function storageSize(bytes: number) {
  if (bytes > 0 && bytes < bytesPerMB / 100) return '不足 0.01 MB'
  return `${(bytes / bytesPerMB).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} MB`
}

export function ChatStorageAdminSection() {
  const toast = useToast()
  const [storage, setStorage] = useState<ChatStorageAdmin>()
  const [globalMB, setGlobalMB] = useState('100')
  const [perUserMB, setPerUserMB] = useState('10')
  const [reading, setReading] = useState(true)
  const [readError, setReadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [needsReload, setNeedsReload] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmation, setConfirmation] = useState<ChatStorageUpdate | null>(null)
  const readController = useRef<AbortController | null>(null)
  const saveInFlight = useRef(false)

  const acceptStorage = useCallback((data: ChatStorageAdmin) => {
    setStorage(data)
    setGlobalMB(String(data.policy.globalLimitBytes / bytesPerMB))
    setPerUserMB(String(data.policy.perUserLimitBytes / bytesPerMB))
    setNeedsReload(false)
  }, [])

  const loadStorage = useCallback(async () => {
    readController.current?.abort()
    const controller = new AbortController()
    readController.current = controller
    setReading(true)
    setReadError('')
    setSaveError('')
    setStorage(undefined)
    try {
      const data = await getPlatformChatStorage(controller.signal)
      if (controller.signal.aborted) return
      acceptStorage(data)
    } catch (error) {
      if (!controller.signal.aborted) setReadError(errorMessage(error, '聊天容量读取失败，请重试。'))
    } finally {
      if (!controller.signal.aborted) setReading(false)
    }
  }, [acceptStorage])

  useEffect(() => {
    void loadStorage()
    return () => readController.current?.abort()
  }, [loadStorage])

  const globalLimitBytes = storageLimit(globalMB)
  const perUserLimitBytes = storageLimit(perUserMB)
  const globalError = globalLimitBytes === undefined ? '全站容量须为 1 至 1024 MB，且精确到整数字节。' : undefined
  const perUserError = perUserLimitBytes === undefined ? '单人容量须为 1 至 1024 MB，且精确到整数字节。'
    : globalLimitBytes !== undefined && perUserLimitBytes > globalLimitBytes ? '单人容量不能超过全站容量。' : undefined
  const disabled = reading || !storage || saving || Boolean(confirmation)

  const requestSave = () => {
    if (disabled || needsReload || globalError || perUserError || globalLimitBytes === undefined || perUserLimitBytes === undefined) return
    setConfirmation({ globalLimitBytes, perUserLimitBytes, revision: storage.policy.revision })
  }

  const saveStorage = async () => {
    if (!confirmation || saveInFlight.current) return
    saveInFlight.current = true
    setSaving(true)
    setSaveError('')
    try {
      const response = await updatePlatformChatStorage(confirmation)
      if (!response.ok) throw response.error
      acceptStorage(response.data)
      toast.success('聊天容量已保存')
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
      setSaveError(status === 409
        ? '容量设置已被其他管理员修改。当前输入已保留，请重新读取并核对后再保存。'
        : `${errorMessage(error, '聊天容量保存失败。')} 当前输入已保留，请重新读取设置后核对。`)
      setNeedsReload(true)
    } finally {
      saveInFlight.current = false
      setSaving(false)
      setConfirmation(null)
    }
  }

  return <Section title="聊天容量" aria-label="聊天容量" className={styles.storageSection}>
    <div className={styles.storageBody}>
      <form className={styles.storageForm} noValidate onSubmit={event => { event.preventDefault(); requestSave() }}>
        <FormField label="全站容量（MB）" error={storage ? globalError : undefined}>
          <Input type="number" inputMode="decimal" min={1} max={1024} step="any" value={globalMB} disabled={disabled} onChange={event => setGlobalMB(event.target.value)} />
        </FormField>
        <FormField label="单人容量（MB）" error={storage ? perUserError : undefined}>
          <Input type="number" inputMode="decimal" min={1} max={1024} step="any" value={perUserMB} disabled={disabled} onChange={event => setPerUserMB(event.target.value)} />
        </FormField>
        <Button type="submit" icon={<Save size={16} aria-hidden="true" />} loading={saving} disabled={disabled || needsReload || Boolean(globalError || perUserError)}>保存</Button>
      </form>
      <details className={styles.storageUnit}><summary>容量换算说明</summary><p>1 MB 按 1,048,576 字节计。</p></details>
      {reading && <p className={styles.storageStatus} role="status" aria-busy="true">正在读取聊天容量…</p>}
      {readError && <div className={styles.storageError} role="alert"><p>{readError}</p><Button variant="secondary" size="sm" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void loadStorage()}>重试</Button></div>}
      {saveError && <div className={styles.storageError} role="alert"><p>{saveError}</p><Button variant="secondary" size="sm" icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void loadStorage()}>重新读取设置</Button></div>}
      {storage && <dl className={styles.storageSummary}>
        <div><dt>当前全站使用量</dt><dd>{storageSize(storage.usageBytes)}</dd></div>
        {storage.lastCleanup ? <>
          <div><dt>最近清理时间</dt><dd><time dateTime={storage.lastCleanup.createdAt}>{new Date(storage.lastCleanup.createdAt).toLocaleString('zh-CN')}</time></dd></div>
          <div><dt>清理消息数量</dt><dd>{storage.lastCleanup.deletedMessages.toLocaleString('zh-CN')} 条</dd></div>
          <div><dt>释放容量</dt><dd>{storageSize(storage.lastCleanup.freedBytes)}</dd></div>
        </> : <div><dt>最近清理</dt><dd>暂无清理记录</dd></div>}
      </dl>}
    </div>
    <ConfirmDialog isOpen={Boolean(confirmation)} onClose={() => { if (!saveInFlight.current) setConfirmation(null) }} onConfirm={() => void saveStorage()} title="保存聊天容量？" message={`保存后，仅在超限时清理至新限额的 90%，永久删除最旧消息且无法恢复；未超限不会删除。确认将全站容量设为 ${confirmation ? confirmation.globalLimitBytes / bytesPerMB : ''} MB、单人容量设为 ${confirmation ? confirmation.perUserLimitBytes / bytesPerMB : ''} MB？`} confirmText="确认保存" danger loading={saving} />
  </Section>
}

export function ChatReportWorkbench() {
  const toast = useToast()
  const [items, setItems] = useState<ChatReportSummary[]>([])
  const [status, setStatus] = useState<ChatReportStatus>('pending')
  const [selected, setSelected] = useState<ChatReportSummary>()
  const [detail, setDetail] = useState<ChatReportDetail>()
  const [accessReason, setAccessReason] = useState('处理用户举报')
  const [resolutionNote, setResolutionNote] = useState('')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await listPlatformChatReports(status)
      setItems(response.items)
    } catch (error) {
      toast.error(errorMessage(error, '举报列表加载失败'))
    }
  }, [status, toast])

  useEffect(() => { void load() }, [load])

  const reveal = async () => {
    if (!selected || !accessReason.trim()) return
    setLoading(true)
    try {
      setDetail(await getPlatformChatReport(selected.id, accessReason.trim()))
    } catch (error) {
      toast.error(errorMessage(error, '详情加载失败'))
    } finally {
      setLoading(false)
    }
  }

  const decide = async (action: 'resolve' | 'dismiss') => {
    if (!selected || !resolutionNote.trim()) return
    setLoading(true)
    try {
      const response = await reviewPlatformChatReport(selected.id, action, resolutionNote.trim())
      if (!response.ok) return toast.error(response.error.userMessage || '处理失败')
      toast.success('举报已处理')
      setSelected(undefined)
      setDetail(undefined)
      setResolutionNote('')
      await load()
    } finally {
      setLoading(false)
    }
  }

  return <PageFrame>
    <PageHeader title="私信举报" description="仅可查看用户主动举报的有限上下文；每次查看都会记录平台审计。" actions={<Select aria-label="举报状态" value={status} onChange={event => setStatus(event.target.value as ChatReportStatus)}><option value="pending">待处理</option><option value="resolved">已处理</option><option value="dismissed">已驳回</option></Select>} />
    <ChatStorageAdminSection />
    <Table data={items} columns={[{ key: 'createdAt', label: '举报时间', render: item => new Date(item.createdAt).toLocaleString('zh-CN') }, { key: 'Reporter.username', label: '举报人' }, { key: 'Target.username', label: '被举报人' }, { key: 'reason', label: '原因' }, { key: 'status', label: '状态', render: item => <StatusBadge variant={item.status === 'pending' ? 'warning' : item.status === 'resolved' ? 'success' : 'neutral'}>{reviewStatusLabel(item.status)}</StatusBadge> }]} actions={item => <Button variant="secondary" onClick={() => { setSelected(item); setDetail(undefined); setResolutionNote(''); setAccessReason('处理用户举报') }}>审核</Button>} emptyText="暂无举报" />
    <FormDialog isOpen={Boolean(selected)} onClose={() => { setSelected(undefined); setDetail(undefined) }} title="举报审核" description="查看证据需要填写原因，系统将记录操作者、举报和原因。" size="lg" footer={detail ? <><Button variant="secondary" onClick={() => { setSelected(undefined); setDetail(undefined) }}>关闭</Button>{selected?.status === 'pending' && <><Button variant="secondary" loading={loading} disabled={!resolutionNote.trim()} onClick={() => void decide('dismiss')}>驳回</Button><Button loading={loading} disabled={!resolutionNote.trim()} onClick={() => void decide('resolve')}>确认处理</Button></>}</> : <><Button variant="secondary" onClick={() => setSelected(undefined)}>取消</Button><Button loading={loading} disabled={!accessReason.trim()} onClick={() => void reveal()}>查看证据</Button></>}>
      {!detail ? <label className={styles.field}>查看原因<Input value={accessReason} maxLength={500} onChange={event => setAccessReason(event.target.value)} /></label> : <div className={styles.detail}><dl><div><dt>举报人</dt><dd>{detail.Reporter.username}</dd></div><div><dt>被举报人</dt><dd>{detail.Target.username}</dd></div><div><dt>原因</dt><dd>{detail.reason}</dd></div></dl><h3>举报上下文</h3>{Array.isArray(detail.evidenceSnapshot) ? <div className={styles.evidence}>{detail.evidenceSnapshot.map(message => <article key={message.id} data-reported={String(message.id) === String(detail.messageId)}><strong>{message.Sender?.username || '用户'}</strong>{message.messageType === 'sticker' && message.Sticker ? <img className={styles.sticker} src={`/api/chat/stickers/${message.Sticker.id}/poster`} alt={message.Sticker.label} /> : <p>{message.content}</p>}<time>{new Date(message.createdAt).toLocaleString('zh-CN')}</time></article>)}</div> : <p>证据已超过保留期，原文已清理，审计记录仍保留摘要。</p>}{selected?.status === 'pending' && <label className={styles.field}>处理说明<Textarea rows={4} maxLength={2000} value={resolutionNote} onChange={event => setResolutionNote(event.target.value)} /></label>}</div>}
    </FormDialog>
  </PageFrame>
}
