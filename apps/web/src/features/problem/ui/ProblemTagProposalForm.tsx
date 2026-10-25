'use client'

import { useEffect, useRef, useState } from 'react'
import type { EndpointData, ProblemTagContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Select, Textarea } from '@/components/ui/FormControls'
import { createClientUUID } from '@/lib/uuid'
import { listProblemTagDictionary, proposeProblemTag } from '../api/problemTagsApi'
import { patternEvidenceFields, tagDimensionLabel } from '../model/problemTagPresentation'
import styles from './ProblemTagPanel.module.css'

type Tag = EndpointData<typeof ProblemTagContracts.listTags>['items'][number]
type Assignment = EndpointData<typeof ProblemTagContracts.listProblemTags>['assignments'][number]
export function ProblemTagProposalForm({ problemId, onSubmitted, assignments = [] }: { problemId: string; onSubmitted: () => void; assignments?: Assignment[] }) {
  const [options, setOptions] = useState<Tag[] | null>(null)
  const [tagId, setTagId] = useState('')
  const [role, setRole] = useState<'PRIMARY' | 'SECONDARY' | 'ALTERNATIVE' | 'OPTIONAL'>('PRIMARY')
  const [evidence, setEvidence] = useState('')
  const [pattern, setPattern] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const requestKey = useRef<{ signature: string; key: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    setError('')
    void (async () => {
      const tags: Tag[] = []
      for (let page = 1;; page++) {
        const data = await listProblemTagDictionary('', page)
        if (cancelled) return
        tags.push(...data.items)
        if (tags.length >= data.total || !data.items.length) break
      }
      if (!cancelled) setOptions(tags.filter(tag => tag.dimension !== 'L'))
    })().catch(() => { if (!cancelled) setError('标签字典暂时无法读取，请重试') })
    return () => { cancelled = true }
  }, [problemId, reload])
  const selected = options?.find(tag => String(tag.id) === tagId)
  const save = async () => {
    if (busy || !selected) return
    const fields = selected.dimension === 'P' ? pattern : { statement: evidence.trim() }
    if (selected.dimension === 'P' ? patternEvidenceFields.some(([key]) => !pattern[key]?.trim()) : !evidence.trim()) { setError('请填写完整的标签证据'); return }
    const body = { tagId: selected.id, role, source: 'MANUAL' as const, evidence: fields, expectedUpdatedAt: assignments.find(item => item.tagId === selected.id)?.updatedAt as string | undefined }
    const signature = JSON.stringify(body)
    if (requestKey.current?.signature !== signature) requestKey.current = { signature, key: createClientUUID() }
    setBusy(true); setError('')
    try { await proposeProblemTag(problemId, { ...body, idempotencyKey: requestKey.current!.key }); onSubmitted() }
    catch { setError('候选提交未成功，请检查权限或重新读取当前标签；输入已保留') }
    finally { setBusy(false) }
  }
  return <section className={styles.form} aria-label="提交标签候选"><h4>提交标签候选</h4>
    {error && <div role="alert"><p className={styles.error}>{error}</p>{options === null && <Button variant="ghost" onClick={() => setReload(value => value + 1)}>重试读取字典</Button>}</div>}
    {options !== null && !options.length && <p className={styles.muted}>标签字典为空，尚无可选标签</p>}
    <label>标签<Select value={tagId} onChange={event => setTagId(event.target.value)} disabled={busy || !options?.length}><option value="">选择标签</option>{['K', 'S', 'T', 'P', 'Q'].map(dimension => <optgroup label={tagDimensionLabel(dimension)} key={dimension}>{options?.filter(tag => tag.dimension === dimension).map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</optgroup>)}</Select></label>
    {selected && <p className={styles.muted}>{selected.definition}</p>}
    <label>标签作用<Select value={role} onChange={event => setRole(event.target.value as typeof role)} disabled={busy}><option value="PRIMARY">主要</option><option value="SECONDARY">次要</option><option value="ALTERNATIVE">替代解法</option><option value="OPTIONAL">可选</option></Select></label>
    {selected?.dimension === 'P' ? patternEvidenceFields.map(([key, label]) => <label key={key}>{label}<Textarea value={pattern[key] || ''} onChange={event => setPattern({ ...pattern, [key]: event.target.value })} disabled={busy} /></label>) : <label>题面或题解依据<Textarea value={evidence} onChange={event => setEvidence(event.target.value)} disabled={busy} rows={4} /></label>}
    <Button onClick={() => void save()} disabled={busy || !selected}>{busy ? '正在提交…' : '提交候选'}</Button>
  </section>
}
