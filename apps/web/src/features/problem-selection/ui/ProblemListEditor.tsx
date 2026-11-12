'use client'

import { publicErrorMessage } from '@/lib/humanErrors'
import type { ResolvedProblemSelection } from '@oi-manager/contracts'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { activityProblemLabel } from '@/features/activity-content'
import { useAuth } from '@/features/auth'
import { getOjPlatformLabel, OJ_PLATFORMS_NO_ALL, normalizeOjPlatformKey } from '@/lib/oj-platforms'
import { resolveProblemSelection } from '../api/problemSelectionApi'
import { parseProblemReferenceImport } from '../model/problemReferenceImport'
import { problemEditorHasBlockingRows } from '../model/problemEditorDraft'
import {
  orderProblemSelectionResults,
  prepareProblemSelection,
  problemReferenceAddReceipt,
  ProblemReferenceOperation,
  type AddProblemReferences,
  type ProblemDataRequirement,
  type SelectedCanonicalProblem,
  type SelectedProblemReference,
} from '../model/problemSelection'
import { ProblemReferenceLink } from './ProblemReferenceLink'
import styles from './ProblemListEditor.module.css'

type RowStatus = 'editing' | 'resolving' | 'ready' | 'not_found' | 'unavailable' | 'conflict' | 'error'

interface DraftRow {
  clientKey: string
  platform: string
  problemId: string
  alias: string
  status: RowStatus
  problem?: SelectedCanonicalProblem
  message?: string
}

export interface ProblemListEditorProps {
  references: readonly SelectedProblemReference[]
  onReplace: AddProblemReferences
  contextKey?: string
  disabled?: boolean
  dataRequirement?: ProblemDataRequirement
  aliasLabel?: string | null
  onBlockingChange?: (blocked: boolean) => void
  renderRowMeta?: (reference: SelectedProblemReference, index: number) => ReactNode
  renderRowActions?: (reference: SelectedProblemReference, index: number) => ReactNode
  emptyText?: string
  showBatchEdit?: boolean
}

let rowCounter = 0
const nextClientKey = () => `problem-row-${++rowCounter}`

const referenceSignature = (references: readonly SelectedProblemReference[]) => JSON.stringify(
  references.map(reference => [
    reference.problem.id,
    reference.problem.platform,
    reference.problem.problemId,
    reference.alias || '',
  ]),
)

function rowsFromReferences(references: readonly SelectedProblemReference[]): DraftRow[] {
  return references.map(reference => ({
    clientKey: nextClientKey(),
    platform: reference.problem.platform,
    problemId: reference.problem.problemId,
    alias: reference.alias || '',
    status: 'ready',
    problem: reference.problem,
  }))
}

function readyReferences(rows: readonly DraftRow[]): SelectedProblemReference[] {
  return rows.flatMap(row => row.status === 'ready' && row.problem
    ? [{ problem: row.problem, alias: row.alias.trim() || undefined }]
    : [])
}

function rowMessage(status: RowStatus) {
  if (status === 'not_found') return '未找到该题'
  if (status === 'unavailable') return '该题暂不可用'
  if (status === 'conflict') return '平台和题号存在重复记录'
  if (status === 'error') return '暂时无法确认'
  return ''
}

export function ProblemListEditor({
  references,
  onReplace,
  contextKey,
  disabled = false,
  dataRequirement = 'stable',
  aliasLabel = '别名',
  onBlockingChange,
  renderRowMeta,
  renderRowActions,
  emptyText = '还没有题目',
  showBatchEdit = true,
}: ProblemListEditorProps) {
  const { user, sessionKey } = useAuth()
  const pathname = usePathname()
  const scope = JSON.stringify([sessionKey, pathname, contextKey])
  const storageKey = `problem-list-editor:last-platform:${user?.userId || 'anonymous'}`
  const externalSignature = useMemo(() => referenceSignature(references), [references])
  const lastPublishedSignature = useRef(externalSignature)
  const [rows, setRows] = useState<DraftRow[]>(() => rowsFromReferences(references))
  const [editing, setEditing] = useState(false)
  const [editSnapshot, setEditSnapshot] = useState<DraftRow[] | null>(null)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const replaceRows = (next: DraftRow[]) => { rowsRef.current = next; setRows(next) }
  const [textMode, setTextMode] = useState(false)
  const [textValue, setTextValue] = useState('')
  const [textBusy, setTextBusy] = useState(false)
  const [textError, setTextError] = useState('')
  const [businessError, setBusinessError] = useState('')
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [aliasFocusKey, setAliasFocusKey] = useState<string | null>(null)
  const inputRefs = useRef(new Map<string, HTMLInputElement>())
  const aliasRefs = useRef(new Map<string, HTMLInputElement>())
  const mounted = useRef(false)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const controllers = useRef(new Map<string, AbortController>())
  const businessOperation = useRef(new ProblemReferenceOperation())
  const textController = useRef<AbortController | null>(null)
  const composing = useRef(new Set<string>())
  const dragging = useRef<number | null>(null)
  const lastPlatform = useRef('carits')
  const editingRef = useRef(false)

  useEffect(() => {
    try {
      const saved = normalizeOjPlatformKey(window.localStorage.getItem(storageKey) || '')
      if (saved && OJ_PLATFORMS_NO_ALL.some(item => item.value === saved)) lastPlatform.current = saved
    } catch { /* optional */ }
  }, [storageKey])

  useEffect(() => {
    mounted.current = true
    const timerMap = timers.current
    const controllerMap = controllers.current
    const operation = businessOperation.current
    return () => {
      mounted.current = false
      timerMap.forEach(timer => clearTimeout(timer))
      controllerMap.forEach(controller => controller.abort())
      textController.current?.abort()
      operation.cancel()
    }
  }, [])

  useEffect(() => {
    if (focusKey) {
      inputRefs.current.get(focusKey)?.focus()
      setFocusKey(null)
      return
    }
    if (aliasFocusKey) {
      aliasRefs.current.get(aliasFocusKey)?.focus()
      setAliasFocusKey(null)
    }
  }, [aliasFocusKey, focusKey, rows])

  const projectedSignature = referenceSignature(readyReferences(rows))
  useEffect(() => {
    if (externalSignature === projectedSignature) return
    if (textMode) return
    if (externalSignature === lastPublishedSignature.current) return
    setRows(rowsFromReferences(references))
    lastPublishedSignature.current = externalSignature
    setBusinessError('')
  // Only external changes should synchronize the editor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSignature, scope])

  useEffect(() => {
    onBlockingChange?.(textMode || textBusy || Boolean(businessError) || problemEditorHasBlockingRows(rows))
  }, [businessError, onBlockingChange, rows, textBusy, textMode])

  const clearRowWork = (clientKey: string) => {
    const timer = timers.current.get(clientKey)
    if (timer) clearTimeout(timer)
    timers.current.delete(clientKey)
    controllers.current.get(clientKey)?.abort()
    controllers.current.delete(clientKey)
  }

  const resetRows = () => {
    if (disabled || textBusy) return
    timers.current.forEach(timer => clearTimeout(timer))
    timers.current.clear()
    controllers.current.forEach(controller => controller.abort())
    controllers.current.clear()
    textController.current?.abort()
    textController.current = null
    setTextMode(false)
    setTextBusy(false)
    setBusinessError('')
    setTextError('')
    replaceRows(rowsFromReferences(references))
  }

  const publishProjection = async (nextRows: DraftRow[]): Promise<boolean> => {
    if (disabled || !sessionKey || problemEditorHasBlockingRows(nextRows)) return false
    const refs = readyReferences(nextRows)
    const ticket = businessOperation.current.begin('replace')
    setBusinessError('')
    try {
      const receipt = problemReferenceAddReceipt(
        refs,
        await onReplace(refs, { signal: ticket.signal, isCurrent: ticket.isCurrent }),
      )
      if (!ticket.isCurrent()) return false
      lastPublishedSignature.current = referenceSignature(refs)
      if (receipt.rejected?.length) {
        const rejected = new Map(receipt.rejected.map(item => [item.id, item.message]))
        setRows(current => current.map(row => row.problem && rejected.has(row.problem.id)
          ? { ...row, status: 'error', message: rejected.get(row.problem.id) }
          : row))
        return false
      }
      return true
    } catch (error) {
      if (ticket.isCurrent()) setBusinessError(publicErrorMessage(error, '题目列表更新失败'))
      return false
    } finally {
      businessOperation.current.finish(ticket)
    }
  }

  const confirmEdit = async () => {
    if (disabled || textBusy || textMode) return
    if (problemEditorHasBlockingRows(rowsRef.current)) {
      setBusinessError('请先修正题目列表中的无效项')
      return
    }
    const nextRows = rowsRef.current
    editingRef.current = false
    const saved = await commitProjection(nextRows)
    if (!saved) {
      editingRef.current = true
      return
    }
    setEditSnapshot(null)
    setEditing(false)
  }

  const assessResolved = (
    result: ResolvedProblemSelection,
    currentRows: readonly DraftRow[],
    clientKey: string,
  ): Pick<DraftRow, 'status' | 'problem' | 'message'> => {
    if (result.status !== 'resolved' || !result.problem) {
      const status: RowStatus = result.status === 'not_found' ? 'not_found'
        : result.status === 'identity_conflict' ? 'conflict'
          : result.status === 'not_published' ? 'unavailable'
            : 'error'
      return { status, message: rowMessage(status) }
    }
    const problem = result.problem
    const duplicate = currentRows.some(row => row.clientKey !== clientKey && row.status === 'ready' && row.problem?.id === problem.id)
    if (duplicate) return { status: 'conflict', message: '该题已在当前列表中' }
    const assessment = prepareProblemSelection([result], [], dataRequirement)
    const assessed = assessment.rows[0]
    if (assessed.state !== 'ready') return { status: 'unavailable', message: '该题暂时没有可用评测数据' }
    return { status: 'ready', problem, message: '' }
  }

  const resolveRow = async (clientKey: string, appendNext = false) => {
    const row = rowsRef.current.find(item => item.clientKey === clientKey)
    if (!row || disabled || !sessionKey) return false
    const platform = normalizeOjPlatformKey(row.platform)
    const problemId = row.problemId.trim()
    if (!platform || !problemId) return false
    if (problemId.length > 128 || /[\s,;，；]/u.test(problemId) || /:\/\//u.test(problemId)) {
      const next = rowsRef.current.map(item => item.clientKey === clientKey
        ? { ...item, status: 'error' as const, problem: undefined, message: problemId.length > 128 ? '题号不能超过 128 个字符' : '请只填写原始题号' }
        : item)
      replaceRows(next)
      await publishProjection(next)
      return false
    }

    clearRowWork(clientKey)
    const controller = new AbortController()
    controllers.current.set(clientKey, controller)
    setRows(current => current.map(item => item.clientKey === clientKey ? { ...item, status: 'resolving', problem: undefined, message: '' } : item))
    try {
      const response = await resolveProblemSelection({
        items: [{ clientKey, platform, problemId }],
      }, { signal: controller.signal })
      if (!response.ok) throw response.error
      const result = orderProblemSelectionResults([{ clientKey, platform, problemId }], response.data.items)[0]
      const currentRows = rowsRef.current
      const current = currentRows.find(item => item.clientKey === clientKey)
      if (!current || normalizeOjPlatformKey(current.platform) !== platform || current.problemId.trim() !== problemId) return false
      const assessed = assessResolved(result, currentRows, clientKey)
      const shouldFocusAlias = Boolean(aliasLabel && typeof document !== 'undefined' && document.activeElement === inputRefs.current.get(clientKey))
      let next = currentRows.map(item => item.clientKey === clientKey ? { ...item, platform, ...assessed } : item)
      if (assessed.status === 'ready' && appendNext) {
        const blank: DraftRow = { clientKey: nextClientKey(), platform: lastPlatform.current, problemId: '', alias: '', status: 'editing' }
        next = [...next, blank]
        setFocusKey(blank.clientKey)
      } else if (assessed.status === 'ready' && shouldFocusAlias) {
        setAliasFocusKey(clientKey)
      }
      replaceRows(next)
      await publishProjection(next)
      return assessed.status === 'ready'
    } catch (error) {
      if (controller.signal.aborted) return false
      const currentRows = rowsRef.current
      const next = currentRows.map(item => item.clientKey === clientKey
        ? { ...item, status: 'error' as const, problem: undefined, message: publicErrorMessage(error, '暂时无法确认') }
        : item)
      setRows(next)
      await publishProjection(next)
      return false
    } finally {
      if (controllers.current.get(clientKey) === controller) controllers.current.delete(clientKey)
    }
  }

  const scheduleResolve = (clientKey: string) => {
    clearRowWork(clientKey)
    timers.current.set(clientKey, setTimeout(() => {
      timers.current.delete(clientKey)
      const row = rowsRef.current.find(item => item.clientKey === clientKey)
      if (row?.problemId.trim()) void resolveRow(clientKey)
    }, 350))
  }

  const addRow = () => {
    if (disabled || textMode) return
    const row: DraftRow = {
      clientKey: nextClientKey(),
      platform: lastPlatform.current,
      problemId: '',
      alias: '',
      status: 'editing',
    }
    setRows(current => [...current, row])
    setFocusKey(row.clientKey)
  }

  const clearRows = () => {
    if (disabled || textBusy) return
    timers.current.forEach(timer => clearTimeout(timer))
    timers.current.clear()
    controllers.current.forEach(controller => controller.abort())
    controllers.current.clear()
    replaceRows([])
    void publishProjection([])
  }

  const updateIdentity = (clientKey: string, updates: Partial<Pick<DraftRow, 'platform' | 'problemId'>>) => {
    setRows(current => current.map(row => row.clientKey === clientKey
      ? { ...row, ...updates, status: 'editing', problem: undefined, message: '' }
      : row))
    if (updates.platform) {
      const canonical = normalizeOjPlatformKey(updates.platform)
      if (canonical) {
        lastPlatform.current = canonical
        try { window.localStorage.setItem(storageKey, canonical) } catch { /* optional */ }
      }
    }
    if (!composing.current.has(clientKey)) queueMicrotask(() => scheduleResolve(clientKey))
  }

  const updateAlias = (clientKey: string, alias: string) => {
    setRows(current => current.map(row => row.clientKey === clientKey ? { ...row, alias } : row))
  }

  const removeRow = (clientKey: string) => {
    clearRowWork(clientKey)
    const next = rowsRef.current.filter(row => row.clientKey !== clientKey)
    replaceRows(next)
    void publishProjection(next)
  }

  const dropRow = (targetIndex: number) => {
    const sourceIndex = dragging.current
    dragging.current = null
    if (sourceIndex === null || sourceIndex === targetIndex || sourceIndex < 0 || sourceIndex >= rowsRef.current.length) return
    const next = [...rowsRef.current]
    const [moved] = next.splice(sourceIndex, 1)
    next.splice(targetIndex, 0, moved)
    replaceRows(next)
    void publishProjection(next)
  }

  const moveRow = (index: number, offset: -1 | 1) => {
    const target = index + offset
    if (disabled || target < 0 || target >= rowsRef.current.length) return
    const next = [...rowsRef.current]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    replaceRows(next)
    void publishProjection(next)
  }

  const moveRow = (index: number, offset: -1 | 1) => {
    const target = index + offset
    if (disabled || target < 0 || target >= rowsRef.current.length) return
    const next = [...rowsRef.current]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    replaceRows(next)
    void commitProjection(next)
  }

  const beginTextEdit = () => {
    setTextValue(rowsRef.current.filter(row => row.problemId.trim()).map(row =>
      [row.platform, row.problemId, row.alias].filter((_, index) => index < 2 || row.alias.trim()).join(' | ')
    ).join('\n'))
    setTextError('')
    setTextMode(true)
  }

  const applyTextEdit = async () => {
    if (disabled || textBusy) return
    const parsed = parseProblemReferenceImport(textValue)
    if (parsed.error) { setTextError(parsed.error); return }
    const invalid = parsed.rows.find(row => row.error)
    if (invalid) { setTextError(`第 ${invalid.lineNumber} 行：${invalid.error}`); return }

    const existingByIdentity = new Map(rowsRef.current.flatMap(row =>
      row.status === 'ready' && row.problem
        ? [[JSON.stringify([row.platform, row.problemId]), row.problem] as const]
        : []
    ))
    const nextRows: DraftRow[] = parsed.validRows.map(row => {
      const existing = existingByIdentity.get(JSON.stringify([row.platform!, row.problemId]))
      return {
        clientKey: row.clientKey,
        platform: row.platform!,
        problemId: row.problemId,
        alias: row.alias || '',
        status: existing ? 'ready' : 'resolving',
        ...(existing ? { problem: existing } : {}),
      }
    })

    replaceRows(nextRows)
    setTextMode(false)
    setTextBusy(true)
    setTextError('')

    const unresolved = nextRows.filter(row => row.status === 'resolving')
    if (!unresolved.length) {
      const seen = new Set<string>()
      const deduped = nextRows.map(row => {
        if (!row.problem) return row
        if (seen.has(row.problem.id)) return { ...row, status: 'conflict' as const, problem: undefined, message: '该题在列表中重复' }
        seen.add(row.problem.id)
        return row
      })
      replaceRows(deduped)
      await publishProjection(deduped)
      setTextBusy(false)
      return
    }

    try {
      textController.current?.abort()
      const controller = new AbortController()
      textController.current = controller
      const items = unresolved.map(row => ({ clientKey: row.clientKey, platform: row.platform, problemId: row.problemId }))
      const response = await resolveProblemSelection({ items }, { signal: controller.signal })
      if (!response.ok) throw response.error
      const ordered = orderProblemSelectionResults(items, response.data.items)
      const resultByKey = new Map(ordered.map(result => [result.clientKey, result]))
      const seen = new Set<string>()
      const resolvedRows = nextRows.map(row => {
        let candidate = row
        if (row.status === 'resolving') {
          const result = resultByKey.get(row.clientKey)!
          candidate = { ...row, ...assessResolved(result, [], row.clientKey) }
        }
        if (candidate.status === 'ready' && candidate.problem) {
          if (seen.has(candidate.problem.id)) return { ...candidate, status: 'conflict' as const, problem: undefined, message: '该题在列表中重复' }
          seen.add(candidate.problem.id)
        }
        return candidate
      })
      if (!mounted.current) return
      replaceRows(resolvedRows)
      await publishProjection(resolvedRows)
    } catch (error) {
      if (textController.current?.signal.aborted || !mounted.current) return
      setRows(current => current.map(row => row.status === 'resolving'
        ? { ...row, status: 'error' as const, message: publicErrorMessage(error, '暂时无法确认') }
        : row))
    } finally {
      textController.current = null
      if (mounted.current) setTextBusy(false)
    }
  }

  const textSummary = useMemo(() => {
    if (!textMode || !textValue.trim()) return null
    const parsed = parseProblemReferenceImport(textValue)
    if (parsed.error || parsed.validRows.some(row => row.error)) return null
    const current = new Set(rows.filter(row => row.problemId.trim()).map(row => `${normalizeOjPlatformKey(row.platform)}|${row.problemId.trim()}`))
    const next = new Set(parsed.validRows.map(row => `${row.platform}|${row.problemId}`))
    return { added: [...next].filter(key => !current.has(key)).length, kept: [...next].filter(key => current.has(key)).length, removed: [...current].filter(key => !next.has(key)).length }
  }, [rows, textMode, textValue])

  const renderList = () => <div className={styles.list}>
    {rows.length === 0 && <div className={styles.empty}>{emptyText}</div>}
    {rows.map((row, index) => {
      const reference = row.status === 'ready' && row.problem ? { problem: row.problem, alias: row.alias || undefined } : null
      return <div key={row.clientKey} className={`${styles.row} ${row.status === 'ready' ? styles.readyRow : styles.editingRow}`} onDragOver={event => { if (!disabled) event.preventDefault() }} onDrop={() => dropRow(index)}>
        <span className={styles.handle} title={row.status === 'ready' ? '拖动调整顺序' : undefined} draggable={!disabled && row.status === 'ready'} onDragStart={() => { dragging.current = index }}>{row.status === 'ready' ? '⋮⋮' : '+'}</span>
        <span className={styles.order}>{activityProblemLabel(index)}</span>
        <Select aria-label={`第 ${index + 1} 题平台`} value={row.platform} disabled={disabled} onChange={event => updateIdentity(row.clientKey, { platform: event.target.value })}>{OJ_PLATFORMS_NO_ALL.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
        <Input ref={element => { if (element) inputRefs.current.set(row.clientKey, element); else inputRefs.current.delete(row.clientKey) }} aria-label={`第 ${index + 1} 题题号`} value={row.problemId} disabled={disabled} placeholder="题号" autoComplete="off" spellCheck={false} onChange={event => updateIdentity(row.clientKey, { problemId: event.target.value })} onCompositionStart={() => { composing.current.add(row.clientKey); clearRowWork(row.clientKey) }} onCompositionEnd={() => { composing.current.delete(row.clientKey); scheduleResolve(row.clientKey) }} onKeyDown={event => { if (event.key !== 'Enter') return; event.preventDefault(); if (!event.nativeEvent.isComposing && !composing.current.has(row.clientKey)) void resolveRow(row.clientKey, true) }} />
        {reference && renderRowMeta?.(reference, index)}
        {aliasLabel && <Input aria-label={`第 ${index + 1} 题${aliasLabel}`} value={row.alias} maxLength={50} disabled={disabled} placeholder={aliasLabel} onChange={event => updateAlias(row.clientKey, event.target.value)} onKeyDown={event => { if (event.key !== 'Enter') return; event.preventDefault(); if (!event.nativeEvent.isComposing) void resolveRow(row.clientKey, true) }} />}
        {row.problem ? <span className={styles.title}><ProblemReferenceLink problem={row.problem} showIdentity={false} /></span> : <span role="status" className={`${styles.state} ${row.status === 'resolving' ? styles.pending : styles.problemState}`}>{row.status === 'resolving' ? '正在确认…' : row.message || ''}</span>}
        {reference && renderRowActions?.(reference, index)}
        <span className={styles.rowActions}>
          <Button type="button" variant="ghost" size="sm" disabled={disabled || index === 0} onClick={() => moveRow(index, -1)} aria-label={`上移第 ${index + 1} 题`}>↑</Button>
          <Button type="button" variant="ghost" size="sm" disabled={disabled || index === rows.length - 1} onClick={() => moveRow(index, 1)} aria-label={`下移第 ${index + 1} 题`}>↓</Button>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => removeRow(row.clientKey)} aria-label={`移除第 ${index + 1} 题`}>×</Button>
        </span>
      </div>
    })}
  </div>

  const editorBody = textMode ? <div className={styles.textMode}>
    <Textarea aria-label="题目列表文本编辑" rows={Math.max(8, Math.min(20, (textValue.match(/\n/g)?.length || 0) + 3))} value={textValue} disabled={disabled || textBusy} placeholder={'QOJ | 9422 | A\nQOJ | 9423 | B\n洛谷 | P1177 | C'} onChange={event => { setTextValue(event.target.value); setTextError('') }} />
    <div className={styles.textHint}>每行：平台 | 题号 | 别名（可选）。确认后返回题目表格。</div>
    {textSummary && <p className={styles.textSummary} role="status">将新增 {textSummary.added} 道，保留 {textSummary.kept} 道，移除 {textSummary.removed} 道</p>}
    {textError && <p className={styles.error} role="alert">{textError}</p>}
    <div className={styles.textActions}><Button type="button" variant="secondary" onClick={() => setTextMode(false)} disabled={textBusy}>取消</Button><Button type="button" onClick={() => void applyTextEdit()} loading={textBusy} disabled={disabled || textBusy}>确认</Button></div>
  </div> : <div className={styles.editorStack}>
    <div className={styles.editorToolbar}><Button type="button" variant="secondary" size="sm" disabled={disabled || textBusy} onClick={addRow}>＋ 添加一道题目</Button>{showBatchEdit && <Button type="button" variant="ghost" size="sm" disabled={disabled || textBusy} onClick={beginTextEdit}>编辑</Button>}<Button type="button" variant="ghost" size="sm" disabled={disabled || textBusy} onClick={resetRows}>↶ 重置</Button><Button type="button" variant="ghost" size="sm" disabled={disabled || textBusy} onClick={clearRows}>清空</Button><span className={styles.count}>{rows.filter(row => row.status === 'ready').length} 道已确认</span></div>
    <div className={styles.tableHeader} aria-hidden="true"><span /><span>题号</span><span>OJ</span><span>题号</span><span>{aliasLabel || '别名'}</span><span>标题</span><span /></div>
    {renderList()}
    {businessError && <p className={styles.error} role="alert">{businessError}</p>}
  </div>

  return <section className={styles.root} data-testid="problem-list-editor">
    {editorBody}
  </section>
}
