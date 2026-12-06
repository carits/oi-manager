'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Select, Textarea } from '@/components/ui/FormControls'
import { useToast } from '@/components/ui/Toast'
import { createClientUUID } from '@/lib/uuid'
import { autoGenerateProblemTags, listProblemTagDictionary, listProblemTagEvaluations, listProblemTags, proposeProblemTag } from '../api/problemTagsApi'
import { ProblemTagAssignments, ProblemTagEvaluationHistory, type TagAssignment, type TagEvaluation } from './ProblemTagEvaluations'
import { patternEvidenceFields, tagDimensionLabel } from '../model/problemTagPresentation'
import styles from './ProblemTagPanel.module.css'
import { ProblemDifficultyPanel } from './ProblemDifficultyPanel'

type TagOption = NonNullable<TagAssignment['Tag']>
const dimensions = ['K', 'S', 'T', 'P', 'Q'] as const

export function ProblemTagPanel({ problemId, active = true, currentUserId }: { problemId: string; active?: boolean; currentUserId?: number }) {
  const toast = useToast()
  const [assignments, setAssignments] = useState<TagAssignment[]>([])
  const [options, setOptions] = useState<TagOption[]>([])
  const [tagId, setTagId] = useState('')
  const [role, setRole] = useState('PRIMARY')
  const [evidence, setEvidence] = useState('')
  const [pattern, setPattern] = useState<Record<string, string>>({})
  const [records, setRecords] = useState<TagEvaluation[] | null>(null)
  const [historyError, setHistoryError] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [dictionaryError, setDictionaryError] = useState(false)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [canAutoGenerate, setCanAutoGenerate] = useState(false)
  const [message, setMessage] = useState('')
  const generation = useRef(0)
  const invalidateGeneration = useCallback(() => { generation.current++ }, [])
  const load = useCallback(async () => {
    if (!problemId) return
    const request = ++generation.current
    const [current, dictionary, history] = await Promise.allSettled([listProblemTags(problemId), listProblemTagDictionary(), listProblemTagEvaluations(problemId)])
    if (request !== generation.current) return
    setLoadError(current.status === 'rejected')
    setDictionaryError(dictionary.status === 'rejected')
    setHistoryError(history.status === 'rejected')
    setCanAutoGenerate(current.status === 'fulfilled' && current.value.canAutoGenerate === true)
    if (current.status === 'fulfilled') setAssignments(current.value.assignments)
    if (dictionary.status === 'fulfilled') setOptions(dictionary.value.items)
    if (history.status === 'fulfilled') setRecords(history.value)
    setReady(true)
  }, [problemId])
  useEffect(() => { if (active) void load(); return invalidateGeneration }, [active, load, invalidateGeneration])
  const selectedTag = options.find(option => String(option.id) === tagId)
  const generate = async () => {
    if (busy) return
    setBusy(true)
    setMessage('')
    const scopeGeneration = generation.current
    try {
      const response = await autoGenerateProblemTags(problemId)
      if (scopeGeneration !== generation.current) return
      if (!response.ok) throw response.error
      const result = response.data
      if (result.generated.length) toast.success(`已自动生成 ${result.generated.length} 个正式标签`)
      else if (result.unchanged.length) toast.success('已有标签已生效，无需重复生成')
      else setMessage(result.skipped.length ? '保留已有记录或未启用字典，未生成新标签' : '题面暂无匹配依据，未生成标签')
      await load()
    } catch { setMessage('自动生成失败，请重试；已有标签不会被覆盖') }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (busy) return
    if (!tagId) { setMessage('请选择标签'); return }
    const parsed: Record<string, unknown> = selectedTag?.dimension === 'P' ? pattern : { statement: evidence.trim() }
    if (selectedTag?.dimension === 'P' ? patternEvidenceFields.some(([key]) => !pattern[key]?.trim()) : !evidence.trim()) { setMessage('请填写完整的标签证据'); return }
    setBusy(true)
    try {
      await proposeProblemTag(problemId, { tagId: Number(tagId), role: role as 'PRIMARY' | 'SECONDARY' | 'REQUIRED' | 'ALTERNATIVE' | 'OPTIONAL', source: 'MANUAL', evidence: parsed, expectedUpdatedAt: assignments.find(item => item.tagId === Number(tagId))?.updatedAt as string | undefined, idempotencyKey: createClientUUID() })
      toast.success('标签候选已提交，等待审核')
      setMessage('')
      await load()
    } catch { setMessage('标签候选提交失败，请检查权限和证据') }
    finally { setBusy(false) }
  }
  return <section className={styles.panel} aria-label="标签与难度">
    <div className={styles.header}><h3>标签与难度</h3><div className={styles.actions}><Button variant="ghost" onClick={() => void load()}>刷新</Button></div></div>
    <ProblemDifficultyPanel key={problemId} problemId={problemId} active={active} />
    {message && <p className={styles.error} role="alert">{message}</p>}
    {loadError ? <p className={styles.error} role="alert">题目标签暂时无法读取，请重试</p> : !ready ? <p role="status" className={styles.muted}>正在读取标签记录…</p> : <ProblemTagAssignments problemId={problemId} assignments={assignments.filter(item => item.status === 'APPROVED')} currentUserId={currentUserId} onReviewed={() => void load()} />}
    {ready && assignments.some(item => item.status === 'PROPOSED') && <details>
      <summary>审核标签候选（{assignments.filter(item => item.status === 'PROPOSED').length}）</summary>
      <ProblemTagAssignments title="待审核标签" problemId={problemId} assignments={assignments.filter(item => item.status === 'PROPOSED')} currentUserId={currentUserId} onReviewed={() => void load()} />
    </details>}
    <details><summary>标签评价历史</summary><ProblemTagEvaluationHistory records={records} error={historyError} onRetry={() => void load()} /></details>
    <details className={styles.form}>
      <summary>添加标签候选</summary>
      {canAutoGenerate && <Button variant="outline" onClick={() => void generate()} disabled={busy}>自动生成标签候选</Button>}
      {dictionaryError && <p className={styles.error} role="alert">标签字典暂时无法读取，请重试</p>}
      {ready && !dictionaryError && !options.length && <p className={styles.muted}>标签字典为空，尚无可选标签</p>}
      <Select aria-label="选择标签" value={tagId} onChange={event => setTagId(event.target.value)} disabled={busy || dictionaryError || !options.length}>
        <option value="">选择标签</option>
        {dimensions.map(dimension => <optgroup key={dimension} label={tagDimensionLabel(dimension)}>{options.filter(item => item.dimension === dimension).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}
      </Select>
      <Select aria-label="标签作用" value={role} onChange={event => setRole(event.target.value)} disabled={busy}><option value="PRIMARY">主要</option><option value="SECONDARY">次要</option><option value="ALTERNATIVE">替代解法</option><option value="OPTIONAL">可选</option></Select>
      {selectedTag?.dimension === 'P' ? patternEvidenceFields.map(([key, label]) => <label key={key}>{label}<Textarea value={pattern[key] || ''} onChange={event => setPattern({ ...pattern, [key]: event.target.value })} disabled={busy} /></label>) : <label>题面或题解依据<Textarea value={evidence} onChange={event => setEvidence(event.target.value)} rows={4} disabled={busy} /></label>}
      <Button variant="primary" onClick={() => void submit()} disabled={busy || !ready || dictionaryError || !options.length}>{busy ? '正在提交…' : '提交候选'}</Button>
    </details>
  </section>
}
