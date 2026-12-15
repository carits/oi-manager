'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { normalizeOjPlatformKey, ojPlatformDisplayName, OJ_PLATFORMS_NO_ALL } from '@/lib/oj-platforms'
import { resolveProblemSelection } from '@/features/problem-selection/api/problemSelectionApi'
import type { EditorOjBinding } from '../model/problemEditorBindings'
import styles from './ProblemForm.unified.module.css'

type Result = { id: string; title: string }
type Props = {
  currentId?: string
  pathPrefix?: string
  primary?: EditorOjBinding
  bindings: EditorOjBinding[]
  bindingsError?: string
  onAdd: (binding: EditorOjBinding) => void
  onRemove: (index: number) => void
}

const empty = { platform: '', problemId: '' }
const failed = '查询失败，请重试'

async function lookup(items: EditorOjBinding[], signal: AbortSignal) {
  const response = await resolveProblemSelection({
    items: items.map(({ platform, problemId }, index) => ({ platform, problemId, clientKey: String(index) })),
  }, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
  if (!response.ok) throw response.error
  return response.data.items
}

export function ProblemRelatedSources({ currentId, pathPrefix, primary, bindings, bindingsError, onAdd, onRemove }: Props) {
  const [draft, setDraft] = useState<EditorOjBinding | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [titles, setTitles] = useState<(Result | string)[]>([])
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    setTitles([])
    if (!bindings.length || bindingsError) return
    const controller = new AbortController()
    void lookup(bindings, controller.signal).then(rows => {
      if (controller.signal.aborted) return
      setTitles(bindings.map((_, i) => {
        const row = rows.find(item => item.clientKey === String(i))
        if (!row) return '暂时无法查询'
        return row.problem && row.problem.id !== currentId ? row.problem : '未找到可用题目'
      }))
    }).catch(() => {
      if (!controller.signal.aborted) setTitles(bindings.map(() => '暂时无法查询'))
    })
    return () => controller.abort()
  }, [bindings, bindingsError, currentId])

  function change(next: EditorOjBinding | null) {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setResult(null)
    setError('')
    setDraft(next)
  }

  const number = draft?.problemId.trim() ?? ''
  const same = (item: EditorOjBinding) => normalizeOjPlatformKey(item.platform) === draft?.platform && item.problemId.trim() === number
  const conflict = primary && same(primary) ? '不能关联当前题目的主来源'
    : bindings.some(same) ? '该来源已添加' : ''

  async function query() {
    if (!draft?.platform || !number || request.current) return
    if (conflict) { setError(conflict); return }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const [row] = await lookup([{ platform: draft.platform, problemId: number }], controller.signal)
      if (controller.signal.aborted) return
      if (row?.status === 'identity_conflict') setError('对应题目不唯一，请核对平台和题号')
      else if (row?.status === 'not_published') setError('该题尚未发布或已归档，暂不能添加')
      else if (!row?.problem) setError('未找到可用题目，请检查平台及题号')
      else if (row.problem.id === currentId) setError('不能关联当前题目')
      else setResult(row.problem)
    } catch {
      if (!controller.signal.aborted) setError(failed)
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  function title(value?: Result | string) {
    if (typeof value === 'string') return value
    if (!value) return '查询中…'
    if (!pathPrefix) return value.title
    return <a href={`${pathPrefix}/problems/${encodeURIComponent(value.id)}`} target="_blank" rel="noopener noreferrer">{value.title}</a>
  }

  return (
    <div className={styles.bindingList}>
      <div className={styles.metaSectionHeader}>
        <span className={styles.fieldLabel}>关联来源</span>
        {!bindingsError && !draft && (
          <Button type="button" size="sm" variant="outline" disabled={bindings.length >= 3} onClick={() => change(empty)}>＋ 添加来源</Button>
        )}
      </div>
      <p className={styles.fieldHint}>关联同一道题在其他平台的题号，最多 3 项。</p>
      {bindingsError && <p role="alert" className={styles.fieldError}>{bindingsError}</p>}
      {!bindingsError && bindings.map((item, index) => (
        <div className={styles.sourceRecord} key={index}>
          <span>{ojPlatformDisplayName(item.platform)} {item.problemId}</span>
          <span className={styles.sourceTitle}>{title(titles[index])}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onRemove(index)}>移除</Button>
        </div>
      ))}
      {!bindingsError && draft && (
        <>
          <div className={styles.bindingRow}>
            <Select aria-label="关联来源平台" value={draft.platform} onChange={e => change({ ...draft, platform: e.target.value })}>
              <option value="">选择平台</option>
              {OJ_PLATFORMS_NO_ALL.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
            <Input aria-label="关联来源题号" placeholder="请输入题号" value={draft.problemId} maxLength={128}
              onChange={e => change({ ...draft, problemId: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void query() }
              }} />
            <Button type="button" size="sm" variant="outline" disabled={!draft.platform || !number || busy}
              onClick={() => void query()}>{busy ? '查询中…' : '查询'}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => change(null)}>取消</Button>
          </div>
          {(error || (result && conflict)) && <p role="alert" className={styles.fieldError}>{error || conflict}</p>}
          {result && !conflict && (
            <div className={styles.sourceRecord} role="status">
              <span>{ojPlatformDisplayName(draft.platform)} {number}</span>
              <span className={styles.sourceTitle}>{title(result)}</span>
              <Button type="button" size="sm" onClick={() => {
                onAdd({ platform: draft.platform, problemId: number })
                change(null)
              }}>添加</Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
