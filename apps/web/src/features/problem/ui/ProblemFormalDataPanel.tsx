'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/FormControls'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { ApiError } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import { captureProblemPromotion, completeProblemPromotion, getProblemTestSetSlots, getProblemPromotion, listProblemPromotions } from '../api/problemTestGraphApi'
import { getProblemQualityEvaluation, requestProblemQualityEvaluation } from '../api/problemQualityApi'
import styles from './ProblemJudgeAssetsPanel.module.css'
import type { ProblemTechnicalRow } from './ProblemTechnicalDetails'
import { qualityIssueMessage } from '../model/problem-quality-display'

type Promotion = Awaited<ReturnType<typeof listProblemPromotions>>['jobs'][number]
type Evaluation = Awaited<ReturnType<typeof getProblemQualityEvaluation>>
type Slots = Awaited<ReturnType<typeof getProblemTestSetSlots>>['slots']
const labels: Record<string, string> = { captured: '待检查', validation_failed: '检查未通过', validated: '等待数据更新', waiting_stable_barrier: '等待安全写入', succeeded: '正式数据已生效', failed: '更新失败', cancelled: '已取消' }
const checks = [['standardReady', '标准答案'], ['validatorReady', '输入校验'], ['checkerReady', '答案检查'], ['testSetComplete', '数据完整性'], ['classifierReady', '子任务分类'], ['corpusReady', '错误样本'], ['acceptedReplayPassed', '已通过代码回放']] as const

export function ProblemFormalDataPanel({ problemId, active, onTechnicalRows }: { problemId: string; active: boolean; onTechnicalRows?: (rows: ProblemTechnicalRow[]) => void }) {
  const [slots, setSlots] = useState<Slots>([])
  const [jobs, setJobs] = useState<Promotion[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [unknownId, setUnknownId] = useState('')
  const [reload, setReload] = useState(0)
  const request = useRef(0)
  const busyRef = useRef(false)
  const unknownAction = useRef<'capture' | 'check' | 'apply'>('capture')
  const invalidateRequest = useCallback(() => { request.current++ }, [])
  const isCurrentRequest = useCallback((generation: number) => generation === request.current, [])
  const selected = jobs.find(job => job.id === selectedId)

  useEffect(() => {
    if (!active) return
    const rows = slots.map(slot => ({
      label: slot.slot === 'STABLE' ? '正式数据版本' : '训练增强数据版本',
      value: slot.mode.toUpperCase() + ' · 版本 ' + slot.fencingToken + (slot.writerGateClosed ? ' · 等待安全写入' : ''),
    }))
    if (selected) rows.push({ label: '本次正式更新', value: labels[selected.status] || '待确认' })
    onTechnicalRows?.(rows)
  }, [active, slots, selected, onTechnicalRows])

  const read = useCallback(async (id: string, generation: number) => {
    const [state, history] = await Promise.all([getProblemTestSetSlots(problemId), listProblemPromotions(problemId)])
    if (generation !== request.current) return null
    const current = id ? history.jobs.find(job => job.id === id) || await getProblemPromotion(problemId, id) : null
    if (generation !== request.current) return null
    setSlots(state.slots); setJobs(current && !history.jobs.some(job => job.id === current.id) ? [current, ...history.jobs] : history.jobs)
    let qualityPending = false
    if (current?.qualityJobId) {
      const result = await getProblemQualityEvaluation(problemId, current.qualityJobId)
      if (generation !== request.current) return null
      if (result.promotionJobId !== current.id) throw new Error('检查任务不属于本次更新')
      setEvaluation(result)
      qualityPending = ['QUEUED', 'RUNNING'].includes(result.status)
    } else setEvaluation(null)
    return current ? { ...current, qualityPending } : null
  }, [problemId])

  useEffect(() => {
    const generation = ++request.current
    if (!active) return
    let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, failures = 0, unknownPolls = 0, polls = 0
    const refresh = async () => {
      try {
        const current = await read(unknownId || selectedId, generation)
        if (stopped || generation !== request.current) return
        setError(''); failures = 0
        if (unknownId && current) {
          setSelectedId(current.id)
          const observed = unknownAction.current === 'capture' || (unknownAction.current === 'check' ? Boolean(current.qualityJobId) : Boolean(current.writerId) || ['succeeded', 'failed', 'cancelled'].includes(current.status))
          if (observed) { setUnknownId(''); setMessage('已读取原操作的处理记录，请核对检查和写入状态。'); return }
          setMessage('已找到更新任务，但本次操作的处理结果尚未确认；不会重复发起。')
          if (++unknownPolls <= 3) timer = setTimeout(refresh, unknownPolls * 3000)
          return
        }
        if (current && (['validated', 'waiting_stable_barrier'].includes(current.status) || (current.qualityPending && current.status === 'captured')) && ++polls < 120) timer = setTimeout(refresh, 3000)
      } catch (cause) {
        if (stopped || generation !== request.current) return
        setError('读取更新状态失败，当前结果未确认。')
        if (!(cause instanceof ApiError && [401, 403, 404].includes(cause.status)) && ++failures <= 3) timer = setTimeout(refresh, failures * 3000)
      }
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer); if (isCurrentRequest(generation)) invalidateRequest() }
  }, [active, problemId, selectedId, unknownId, reload, read, invalidateRequest, isCurrentRequest])

  const run = async (action: () => Promise<void>, originalId: string, kind: 'capture' | 'check' | 'apply') => {
    if (busyRef.current) return
    unknownAction.current = kind
    busyRef.current = true; setBusy(true); setError('')
    try { await action() } catch (cause) {
      if ((cause instanceof ApiError || (typeof cause === 'object' && cause !== null && 'status' in cause)) && Number((cause as { status: number }).status) >= 400 && Number((cause as { status: number }).status) < 500) setError('当前操作未通过，请核对评测配置、程序和数据后再处理。')
      else { setUnknownId(originalId); setError('请求结果未确认，请读取原任务，不要重复发起更新。') }
    } finally { busyRef.current = false; setBusy(false); setReload(value => value + 1) }
  }

  const capture = () => {
    const id = createClientUUID()
    void run(async () => {
      const response = await captureProblemPromotion(problemId, id)
      if (!response.ok) throw response.error
      const result = response.data
      setSelectedId(result.jobId); setEvaluation(null); setMessage('已固定本次检查的数据。后续修改不会加入本次更新。')
    }, id, 'capture')
  }
  const check = () => {
    if (!selected) return
    void run(async () => {
      const response = await requestProblemQualityEvaluation(problemId, 'EVOLVING', selected.id)
      if (!response.ok) throw response.error
      setMessage('检查任务已创建，等待实际检查结果。')
    }, selected.id, 'check')
  }
  const apply = () => {
    setConfirm(false)
    if (!selected || !evaluation?.snapshot) return
    void run(async () => {
      const response = await completeProblemPromotion(problemId, selected.id, evaluation.snapshot!.id)
      if (!response.ok) throw response.error
      const writer = response.data
      setMessage(writer.status === 'SUCCEEDED' ? '正式数据已生效。' : ['FAILED', 'CANCELLED'].includes(writer.status) ? '本次更新未生效，请查看原任务。' : '更新已排队，等待在安全窗口写入；当前正式数据尚未改变。')
    }, selected.id, 'apply')
  }

  const snapshot = evaluation?.snapshot
  const gates = snapshot?.evidence?.gates
  const ready = evaluation?.status === 'SUCCEEDED' && snapshot?.qualityStatus === 'READY' && !selected?.writerId
  return <section className={styles.card} aria-label="正式评测数据更新">
    <h3>当前评测数据</h3>
    <dl className={styles.protocolCard}>{slots.map(slot => <div key={slot.slot}><dt>{slot.slot === 'STABLE' ? '正式评测数据' : '训练增强数据'}</dt><dd>{slot.mode.toUpperCase()} · {slot.caseCount ?? '待确认'} 个测试点{slot.mode === 'oi' ? ` · ${slot.subtaskCount ?? '待确认'} 个子任务` : ''} · {new Date(slot.updatedAt).toLocaleString('zh-CN')}{slot.writerGateClosed ? ' · 正在等待安全更新' : ''}</dd></div>)}</dl>
    {!slots.length && <p>尚未配置评测数据</p>}
    <div className={styles.actions}><Button variant="outline" disabled={busy || confirm || Boolean(unknownId) || !slots.some(slot => slot.slot === 'EVOLVING')} onClick={capture}>选择当前训练增强数据</Button><Button variant="outline" disabled={busy} onClick={() => setReload(value => value + 1)}>刷新状态</Button></div>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {jobs.length > 0 && <label>更新任务<Select aria-label="选择数据更新任务" disabled={busy || confirm || Boolean(unknownId)} value={selectedId} onChange={event => { setSelectedId(event.target.value); setEvaluation(null); setMessage('') }}><option value="">选择任务</option>{jobs.map(job => <option key={job.id} value={job.id}>{new Date(job.createdAt).toLocaleString('zh-CN')} · {labels[job.status] || '待确认'}</option>)}</Select></label>}
    {selected && <><p>本次固定数据：{selected.capturedMode ? selected.capturedMode.toUpperCase() : '模式待确认'} · {selected.capturedCaseCount ?? '待确认'} 个测试点</p><p>{labels[selected.status] || '待确认'}{selected.writerStatus && ` · ${selected.writerStatus === 'SUCCEEDED' ? '已生效' : ['FAILED', 'CANCELLED'].includes(selected.writerStatus) ? '未生效' : '写入排队中'}`}</p>
      {evaluation && <p>质量检查：{evaluation.status === 'SUCCEEDED' ? snapshot?.qualityStatus === 'READY' ? '通过' : '未通过' : evaluation.status === 'FAILED' ? '失败' : '检查中'}</p>}
      {gates && <dl className={styles.protocolCard}>{checks.filter(([key]) => key !== 'classifierReady' || selected.capturedMode !== 'acm').map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{gates[key] === true ? '通过' : gates[key] === false ? '未通过' : '尚未确认'}</dd></div>)}</dl>}
      {snapshot?.evidence?.criticalIssues?.map((issue, index) => <p role="alert" key={index}>{qualityIssueMessage(issue.code)}</p>)}
      {snapshot?.evidence?.warnings?.map((issue, index) => <p key={index}>{qualityIssueMessage(issue.code)}</p>)}
      <div className={styles.actions}><Button variant="outline" disabled={busy || Boolean(unknownId) || !['captured', 'validation_failed'].includes(selected.status) || Boolean(evaluation && ['QUEUED', 'RUNNING'].includes(evaluation.status))} onClick={check}>检查本次数据</Button><Button variant="primary" disabled={busy || Boolean(unknownId) || !ready} onClick={() => setConfirm(true)}>更新正式数据</Button></div>
    </>}
    <ConfirmDialog isOpen={confirm} onClose={() => setConfirm(false)} onConfirm={apply} title="更新正式评测数据？" message="仅采用本次捕获且检查通过的数据。正在进行的评测会完成后再安全写入，不会混入后续修改。" confirmText="确认更新" loading={busy} />
  </section>
}
