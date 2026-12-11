'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatProblemDifficulty, ProblemDifficultyLevels } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { useUnsavedChanges } from '@/components/navigation/UnsavedChangesProvider'
import { useAuth } from '@/features/auth'
import { createClientUUID } from '@/lib/uuid'
import { ojPlatformDisplayName } from '@/lib/oj-platforms'
import { evaluateProblemDifficulty, readDifficultyHistory, readDifficultyStandard, readProblemDifficulty, type DifficultyEvaluation } from '../api/problemDifficultyApi'
import { difficultyColorStyle } from '../model/problemDifficultyColors'
import { difficultyActionLabel, difficultyEvidenceFields, difficultyMethodLabel, difficultyStatusLabel } from '../model/problemDifficultyPresentation'
import styles from './ProblemDifficultyPanel.module.css'

type Current = Awaited<ReturnType<typeof readProblemDifficulty>>
type History = Awaited<ReturnType<typeof readDifficultyHistory>>
type Standard = Awaited<ReturnType<typeof readDifficultyStandard>>
type Action = DifficultyEvaluation['action']
type Level = NonNullable<DifficultyEvaluation['level']>
const emptyEvidence = { knowledge: '', modeling: '', implementation: '', representativeSolution: '', complexity: '', simplerAlternativeChecked: false }
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
const text = (value: unknown) => typeof value === 'string' ? value : ''

function EvidenceSummary({ value }: { value: unknown }) {
  const evidence = object(value)
  const performance = object(evidence.performance)
  return <dl className={styles.evidence}>
    {difficultyEvidenceFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{text(evidence[key]) || '未记录'}</dd></div>)}
    <div><dt>更简单解法核查</dt><dd>{evidence.simplerAlternativeChecked === true ? '已核查' : '未确认'}</dd></div>
    {Object.keys(performance).length > 0 && <><div><dt>表现数据来源</dt><dd>{text(performance.source) || '未记录'}</dd></div><div><dt>统计时段</dt><dd>{text(performance.timeRange) || '未记录'}</dd></div><div><dt>目标人群</dt><dd>{text(performance.targetAudience) || '未记录'}</dd></div><div><dt>样本量</dt><dd>{typeof performance.sampleSize === 'number' ? performance.sampleSize : '未记录'}</dd></div></>}
  </dl>
}

export function ProblemDifficultyPanel({ problemId, active = true }: { problemId: string; active?: boolean }) {
  const { sessionKey } = useAuth()
  const [current, setCurrent] = useState<Current | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [standard, setStandard] = useState<Standard | null>(null)
  const [errors, setErrors] = useState({ current: false, history: false, standard: false })
  const [baseline, setBaseline] = useState<{ revision: number; basisHash: string } | null>(null)
  const [action, setAction] = useState<Action>('SUGGEST')
  const [level, setLevel] = useState<Level | ''>('')
  const [reason, setReason] = useState('')
  const [evidence, setEvidence] = useState({ ...emptyEvidence })
  const [performance, setPerformance] = useState({ source: '', timeRange: '', targetAudience: '', sampleSize: '' })
  const [includePerformance, setIncludePerformance] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const generation = useRef(0)
  const submitting = useRef(false)
  const retry = useRef<{ fingerprint: string; key: string } | null>(null)
  const invalidateGeneration = useCallback(() => { generation.current++ }, [])
  const resetProblemEditor = useCallback(() => {
    setCurrent(null); setHistory(null); setStandard(null); setBaseline(null)
    setReason(''); setEvidence({ ...emptyEvidence }); setLevel(''); setMessage('')
    setPerformance({ source: '', timeRange: '', targetAudience: '', sampleSize: '' }); setIncludePerformance(false)
    retry.current = null
  }, [])
  useUnsavedChanges(`problem-difficulty:${problemId}`, baseline !== null || busy, JSON.stringify({ baseline, action, level, reason, evidence, performance, includePerformance, busy }))
  const load = useCallback(async () => {
    const request = ++generation.current
    try {
      const state = await readProblemDifficulty(problemId)
      if (request !== generation.current) return
      setCurrent(state)
      setHistory(null); setStandard(null)
      if (!state.canSuggest && !state.canEvaluate) {
        setHistory(null); setStandard(null)
        setErrors({ current: false, history: false, standard: false })
        return
      }
      const [records, dictionary] = await Promise.allSettled([readDifficultyHistory(problemId), readDifficultyStandard()])
      if (request !== generation.current) return
      setErrors({ current: false, history: records.status === 'rejected', standard: dictionary.status === 'rejected' })
      setHistory(records.status === 'fulfilled' ? records.value : null)
      setStandard(dictionary.status === 'fulfilled' ? dictionary.value : null)
    } catch {
      if (request !== generation.current) return
      setCurrent(null); setHistory(null); setStandard(null)
      setErrors({ current: true, history: false, standard: false })
    }
    // 权限来自当前会话。切换身份后重新读取，普通刷新仍沿用编辑中的基准。
  }, [problemId, sessionKey])
  useEffect(() => {
    resetProblemEditor()
    return invalidateGeneration
  }, [problemId, sessionKey, invalidateGeneration, resetProblemEditor])
  useEffect(() => { if (active) void load(); return invalidateGeneration }, [active, load, invalidateGeneration])
  const actions: Action[] = [...(current?.canSuggest ? ['SUGGEST' as const] : []), ...(current?.canEvaluate ? ['CONFIRM' as const, 'REVIEW_REQUIRED' as const, 'CALIBRATE' as const] : [])]
  const changed = baseline !== null && current !== null && (baseline.revision !== current.revision || baseline.basisHash !== current.basisHash)
  const begin = () => {
    if (!current || errors.current) return
    setBaseline({ revision: current.revision, basisHash: current.basisHash })
    setAction(current.canEvaluate ? 'CONFIRM' : 'SUGGEST')
    setLevel(ProblemDifficultyLevels.some(item => item.code === current.difficulty) ? current.difficulty as Level : '')
    retry.current = null
    setMessage('')
  }
  const submit = async () => {
    if (submitting.current || baseline === null || changed || errors.current || !actions.includes(action)) return
    if ((action !== 'REVIEW_REQUIRED' && !level) || !reason.trim() || difficultyEvidenceFields.some(([key]) => !evidence[key].trim())) {
      setMessage('请选择难度并填写理由和完整的评定证据'); return
    }
    if (includePerformance && (!performance.source.trim() || !performance.timeRange.trim() || !performance.targetAudience.trim() || !Number.isSafeInteger(Number(performance.sampleSize)) || Number(performance.sampleSize) < 1)) {
      setMessage('请填写完整的表现数据来源、时段、人群和正整数样本量'); return
    }
    if (!evidence.simplerAlternativeChecked) { setMessage('请先核查并确认更简单的替代解法'); return }
    const body = {
      action, level: level || null, expectedRevision: baseline.revision, expectedBasisHash: baseline.basisHash, reason: reason.trim(),
      evidence: { ...evidence, simplerAlternativeChecked: true as const, ...(includePerformance ? { performance: { ...performance, sampleSize: Number(performance.sampleSize) } } : {}) },
      method: 'MANUAL' as const,
    }
    const fingerprint = JSON.stringify(body)
    const idempotencyKey = retry.current?.fingerprint === fingerprint ? retry.current.key : createClientUUID()
    retry.current = { fingerprint, key: idempotencyKey }
    submitting.current = true; setBusy(true); setMessage('')
    const scope = generation.current
    try {
      const result = await evaluateProblemDifficulty(problemId, { ...body, idempotencyKey })
      if (scope !== generation.current) return
      if (!result.ok) { setMessage(result.error.userMessage); return }
      setBaseline(null); setReason(''); setEvidence({ ...emptyEvidence }); setLevel('')
      setIncludePerformance(false); retry.current = null
      setMessage('难度评价已提交')
      await load()
    } catch {
      if (scope === generation.current) setMessage('提交结果暂未确认，请刷新记录后核对；原内容重试不会重复提交')
    } finally { submitting.current = false; setBusy(false) }
  }
  const externalSummary = current?.externalRatingSummary?.length ? <p className={styles.muted}>外部评级：{current.externalRatingSummary.map(item => `${ojPlatformDisplayName(item.platform)} ${item.value}`).join('；')}（仅供参考）</p> : null
  if (!current || (!current.canSuggest && !current.canEvaluate)) return <section className={styles.panel} aria-label="平台统一难度">
    <div className={styles.heading}><h4>平台统一难度</h4><Button variant="ghost" onClick={() => void load()}>刷新难度</Button></div>
    {errors.current ? <p role="alert">难度暂时无法读取，请重试</p> : current ? <p>{formatProblemDifficulty(current.status === 'CONFIRMED' ? current.difficulty : null)}</p> : <p role="status">正在读取难度…</p>}
    {externalSummary}
  </section>
  return <section className={styles.panel} aria-label="平台统一难度">
    <div className={styles.heading}><h4>平台统一难度</h4><Button variant="ghost" disabled={busy} onClick={() => void load()}>刷新难度</Button></div>
    {errors.current ? <p role="alert">难度暂时无法读取，请重试</p> : current ? <p>{formatProblemDifficulty(current.difficulty)} · {difficultyStatusLabel(current.status)}</p> : <p role="status">正在读取难度…</p>}
    {externalSummary}
    {message && <p role="status" className={styles.message}>{message}</p>}
    {baseline === null ? actions.length > 0 && <Button disabled={busy || errors.current} onClick={begin}>{current.canEvaluate ? '评定难度' : '建议难度'}</Button> : <div className={styles.form}>
      {changed && <p role="alert">难度记录已变化。当前填写内容已保留，请核对最新记录后重新开始评价。</p>}
      <FormField label="评定操作"><Select value={action} disabled={busy} onChange={event => { const next = event.target.value as Action; setAction(next); if (next === 'CALIBRATE') setLevel('') }}>{actions.map(value => <option key={value} value={value}>{difficultyActionLabel(value)}</option>)}</Select></FormField>
      {(action === 'SUGGEST' || action === 'CALIBRATE') && (
        <p className={styles.muted}>
          {action === 'SUGGEST'
            ? '建议不会替换已确认的有效等级。'
            : '校准仅追加独立人工评定，不改变当前等级和状态；完成自己的评定前，历史不展示他人的校准。'}
        </p>
      )}
      <FormField label="难度等级" required={action !== 'REVIEW_REQUIRED'}><Select value={level} disabled={busy} onChange={event => setLevel(event.target.value as Level | '')}><option value="">待评定</option>{ProblemDifficultyLevels.map(item => <option key={item.code} value={item.code}>{formatProblemDifficulty(item.code)}</option>)}</Select></FormField>
      <FormField label="评定理由" required><Textarea value={reason} maxLength={4000} disabled={busy} onChange={event => setReason(event.target.value)} /></FormField>
      {difficultyEvidenceFields.map(([key, label]) => <FormField key={key} label={label} required><Textarea value={evidence[key]} maxLength={key === 'representativeSolution' ? 12000 : key === 'complexity' ? 2000 : 4000} disabled={busy} onChange={event => setEvidence({ ...evidence, [key]: event.target.value })} /></FormField>)}
      <Checkbox label="已核查更简单的替代解法" checked={evidence.simplerAlternativeChecked} disabled={busy} onChange={event => setEvidence({ ...evidence, simplerAlternativeChecked: event.target.checked })} />
      <Checkbox label="补充表现数据" checked={includePerformance} disabled={busy} onChange={event => setIncludePerformance(event.target.checked)} />
      {includePerformance && <div className={styles.performance}>{([['source', '数据来源'], ['timeRange', '统计时段'], ['targetAudience', '目标人群'], ['sampleSize', '样本量']] as const).map(([key, label]) => <FormField key={key} label={label} required><Input type={key === 'sampleSize' ? 'number' : 'text'} min={key === 'sampleSize' ? 1 : undefined} step={key === 'sampleSize' ? 1 : undefined} value={performance[key]} disabled={busy} onChange={event => setPerformance({ ...performance, [key]: event.target.value })} /></FormField>)}</div>}
      <div className={styles.actions}><Button disabled={busy || changed || errors.current || !actions.includes(action)} onClick={() => void submit()}>{busy ? '正在提交…' : '提交难度评价'}</Button><Button variant="ghost" disabled={busy} onClick={() => { setBaseline(null); setMessage(''); retry.current = null }}>结束本次填写</Button></div>
    </div>}
    <details><summary>难度标准</summary>{errors.standard ? <p role="alert">难度标准暂时无法读取，请刷新重试</p> : standard ? <dl className={styles.evidence}>{standard.levels.slice().sort((left, right) => Number(left.code.slice(1)) - Number(right.code.slice(1))).map(item => <div key={item.code}><dt><span className={styles.difficultyLevel} style={difficultyColorStyle(item.code)}>{formatProblemDifficulty(item.code)}</span></dt><dd>{item.definition}<p>边界：{item.boundary}</p></dd></div>)}</dl> : <p role="status">正在读取标准…</p>}</details>
    <details><summary>难度评价历史</summary>{errors.history ? <p role="alert">评价历史暂时无法读取，请刷新重试</p> : history ? <ol className={styles.history}>{history.items.map(item => <li key={item.id}><p>{difficultyActionLabel(item.action)} · {formatProblemDifficulty(item.level)} · {difficultyStatusLabel(item.status)}</p><p>{item.actor?.username || '评定人员'} · {new Date(item.createdAt).toLocaleString('zh-CN')} · {difficultyMethodLabel(item.method)}</p><p className={styles.longText}>{item.reason}</p><details><summary>评定证据与变更</summary><EvidenceSummary value={item.evidence} />{([['变更前', item.beforeSnapshot], ['变更后', item.afterSnapshot]] as const).map(([label, snapshot]) => <p key={label}>{label}：{formatProblemDifficulty(text(object(snapshot).difficulty))} · {difficultyStatusLabel(object(snapshot).status)}</p>)}</details></li>)}{!history.items.length && <li>暂无难度评价记录</li>}</ol> : <p role="status">正在读取评价历史…</p>}</details>
  </section>
}
