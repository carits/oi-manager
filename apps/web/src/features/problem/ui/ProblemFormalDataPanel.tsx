'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/Dialogs'
import { Select } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ApiError } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'
import { getProblemQualityEvaluation, requestProblemQualityEvaluation } from '../api/problemQualityApi'
import {
  captureProblemPromotion,
  completeProblemPromotion,
  getProblemPromotion,
  getProblemTestSetSlots,
  listProblemPromotions,
} from '../api/problemTestGraphApi'
import { qualityIssueMessage } from '../model/problem-quality-display'
import styles from './ProblemJudgeAssetsPanel.module.css'
import type { ProblemTechnicalRow } from './ProblemTechnicalDetails'

type Promotion = Awaited<ReturnType<typeof listProblemPromotions>>['jobs'][number]
type Evaluation = Awaited<ReturnType<typeof getProblemQualityEvaluation>>
type Slots = Awaited<ReturnType<typeof getProblemTestSetSlots>>['slots']

const JOB_LABELS: Record<string, string> = {
  captured: '已准备，待检查',
  validation_failed: '质量检查未通过',
  validated: '检查通过，等待更新',
  waiting_stable_barrier: '等待当前评测结束',
  succeeded: '正式数据已生效（贡献已自动结算）',
  failed: '正式数据更新失败',
  cancelled: '已取消',
}

const GATE_CHECKS = [
  ['testSetComplete', '数据完整性'],
  ['standardReady', '标准答案'],
  ['validatorReady', '输入校验'],
  ['checkerReady', '答案检查'],
  ['classifierReady', '子任务分类'],
  ['corpusReady', '错误样本质量'],
  ['acceptedReplayPassed', '已通过代码回放'],
] as const

export function ProblemFormalDataPanel({
  problemId,
  active,
  refreshKey,
  onTechnicalRows,
}: {
  problemId: string
  active: boolean
  refreshKey?: number
  onTechnicalRows?: (rows: ProblemTechnicalRow[]) => void
}) {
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
      label: slot.slot === 'STABLE' ? '正式评测数据' : '训练增强数据',
      value: `${slot.mode.toUpperCase()} · ${slot.caseCount ?? 0} 个测试点${slot.writerGateClosed ? ' · 等待安全写入' : ''}`,
    }))
    if (selected) rows.push({ label: '本次正式更新', value: JOB_LABELS[selected.status] || '待确认' })
    onTechnicalRows?.(rows)
  }, [active, slots, selected, onTechnicalRows])

  const read = useCallback(async (id: string, generation: number) => {
    const [state, history] = await Promise.all([
      getProblemTestSetSlots(problemId),
      listProblemPromotions(problemId),
    ])
    if (generation !== request.current) return null
    const current = id ? history.jobs.find(job => job.id === id) || await getProblemPromotion(problemId, id) : null
    if (generation !== request.current) return null
    setSlots(state.slots)
    setJobs(current && !history.jobs.some(job => job.id === current.id) ? [current, ...history.jobs] : history.jobs)
    let qualityPending = false
    if (current?.qualityJobId) {
      const result = await getProblemQualityEvaluation(problemId, current.qualityJobId)
      if (generation !== request.current) return null
      if (result.promotionJobId !== current.id) throw new Error('检查任务不属于本次更新')
      setEvaluation(result)
      qualityPending = ['QUEUED', 'RUNNING'].includes(result.status)
    } else {
      setEvaluation(null)
    }
    return current ? { ...current, qualityPending } : null
  }, [problemId])

  useEffect(() => {
    const generation = ++request.current
    if (!active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    let unknownPolls = 0
    let polls = 0
    const refresh = async () => {
      try {
        const current = await read(unknownId || selectedId, generation)
        if (stopped || generation !== request.current) return
        setError('')
        failures = 0
        if (unknownId && current) {
          setSelectedId(current.id)
          const observed =
            unknownAction.current === 'capture'
            || (unknownAction.current === 'check'
              ? Boolean(current.qualityJobId)
              : Boolean(current.writerId) || ['succeeded', 'failed', 'cancelled'].includes(current.status))
          if (observed) {
            setUnknownId('')
            setMessage('已读取原更新任务状态，请核对下方检查与写入结果。')
            return
          }
          setMessage('已找到原更新任务，正在等待处理结果确认，不会重复发起。')
          if (++unknownPolls <= 3) timer = setTimeout(refresh, unknownPolls * 3000)
          return
        }
        if (
          current
          && (['validated', 'waiting_stable_barrier'].includes(current.status)
            || (current.qualityPending && current.status === 'captured'))
          && ++polls < 120
        ) {
          timer = setTimeout(refresh, 3000)
        }
      } catch (cause) {
        if (stopped || generation !== request.current) return
        setError('正式数据更新状态读取失败，请点击刷新重试。')
        if (!(cause instanceof ApiError && [401, 403, 404].includes(cause.status)) && ++failures <= 3) {
          timer = setTimeout(refresh, failures * 3000)
        }
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
      if (isCurrentRequest(generation)) invalidateRequest()
    }
  }, [active, problemId, selectedId, unknownId, reload, refreshKey, read, invalidateRequest, isCurrentRequest])

  const run = async (action: () => Promise<void>, originalId: string, kind: 'capture' | 'check' | 'apply') => {
    if (busyRef.current) return
    unknownAction.current = kind
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      if (
        (cause instanceof ApiError || (typeof cause === 'object' && cause !== null && 'status' in cause))
        && Number((cause as { status: number }).status) >= 400
        && Number((cause as { status: number }).status) < 500
      ) {
        setError('当前操作未通过前置校验，请核对评测程序与测试数据状态后再试。')
      } else {
        setUnknownId(originalId)
        setError('请求响应未确认，系统正在读取原任务以避免重复更新。')
      }
    } finally {
      busyRef.current = false
      setBusy(false)
      setReload(value => value + 1)
    }
  }

  const capture = () => {
    const id = createClientUUID()
    void run(async () => {
      const response = await captureProblemPromotion(problemId, id)
      if (!response.ok) throw response.error
      setSelectedId(response.data.jobId)
      setEvaluation(null)
      setMessage('本次数据已准备好，请开始质量检查。之后新增的数据将在下次更新时处理。')
    }, id, 'capture')
  }

  const check = () => {
    if (!selected) return
    void run(async () => {
      const response = await requestProblemQualityEvaluation(problemId, 'EVOLVING', selected.id)
      if (!response.ok) throw response.error
      setMessage('正式数据质量检查已启动，正在验证标准答案、输入合法性与已通过代码回放…')
    }, selected.id, 'check')
  }

  const apply = () => {
    setConfirm(false)
    if (!selected || !evaluation?.snapshot) return
    void run(async () => {
      const response = await completeProblemPromotion(problemId, selected.id, evaluation.snapshot!.id)
      if (!response.ok) throw response.error
      const writer = response.data
      setMessage(
        writer.status === 'SUCCEEDED'
          ? '正式评测数据已更新生效，关联的有效贡献已自动完成贡献值结算。'
          : ['FAILED', 'CANCELLED'].includes(writer.status)
            ? '本次更新未生效，原正式评测数据保持不变。'
            : '更新已进入安全写入队列；在途评测完成后自动切换并结算贡献值。',
      )
    }, selected.id, 'apply')
  }

  const stableSlot = slots.find(item => item.slot === 'STABLE')
  const evolvingSlot = slots.find(item => item.slot === 'EVOLVING')
  const addedCount =
    evolvingSlot?.caseCount != null && stableSlot?.caseCount != null
      ? Math.max(0, evolvingSlot.caseCount - stableSlot.caseCount)
      : 0

  const snapshot = evaluation?.snapshot
  const gates = snapshot?.evidence?.gates
  const ready = evaluation?.status === 'SUCCEEDED' && snapshot?.qualityStatus === 'READY' && !selected?.writerId

  return (
    <section className={styles.card} aria-label="正式数据更新">
      <div className={styles.sectionHeader}>
        <div>
          <h3>正式数据更新</h3>
          <p className={styles.muted}>
            先准备数据并检查，确认后才会更新正式数据。更新成功后自动结算贡献值。
          </p>
        </div>
        {addedCount > 0 && <StatusBadge variant="info">增强集新增 {addedCount} 个测试点</StatusBadge>}
      </div>

      {slots.length > 0 ? (
        <dl className={styles.readinessChecks}>
          {stableSlot && (
            <div>
              <dt>正式评测数据</dt>
              <dd>
                {stableSlot.mode.toUpperCase()} · {stableSlot.caseCount ?? 0} 个测试点
                {stableSlot.mode === 'oi' ? ` · ${stableSlot.subtaskCount ?? 0} 个子任务` : ''}
                {stableSlot.writerGateClosed ? ' · 等待安全更新' : ''}
              </dd>
            </div>
          )}
          {evolvingSlot && (
            <div>
              <dt>训练数据</dt>
              <dd>
                {evolvingSlot.mode.toUpperCase()} · {evolvingSlot.caseCount ?? 0} 个测试点
                {evolvingSlot.mode === 'oi' ? ` · ${evolvingSlot.subtaskCount ?? 0} 个子任务` : ''}
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <p className={styles.muted}>尚未初始化正式或训练增强测试数据。</p>
      )}

      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          disabled={busy || confirm || Boolean(unknownId) || !evolvingSlot}
          onClick={capture}
        >
          准备更新数据
        </Button>
        {refreshKey === undefined && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setReload(value => value + 1)}
          >
            刷新更新状态
          </Button>
        )}
      </div>

      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}

      {jobs.length > 0 && (
        <label>
          更新记录
          <Select
            aria-label="选择正式数据更新任务"
            disabled={busy || confirm || Boolean(unknownId)}
            value={selectedId}
            onChange={event => {
              setSelectedId(event.target.value)
              setEvaluation(null)
              setMessage('')
            }}
          >
            <option value="">选择更新任务查看检查详情…</option>
            {jobs.map(job => (
              <option key={job.id} value={job.id}>
                {new Date(job.createdAt).toLocaleString('zh-CN')} · {JOB_LABELS[job.status] || '状态待确认'}
              </option>
            ))}
          </Select>
        </label>
      )}

      {selected && (
        <div className={styles.protocolCard}>
          <strong>
            本次更新：{selected.capturedMode ? selected.capturedMode.toUpperCase() : '赛制待确认'} ·{' '}
            {selected.capturedCaseCount ?? '待确认'} 个测试点
          </strong>
          <span>
            任务状态：{JOB_LABELS[selected.status] || '状态待确认'}
            {selected.writerStatus
              ? ` · ${
                  selected.writerStatus === 'SUCCEEDED'
                    ? '正式数据已切换生效'
                    : ['FAILED', 'CANCELLED'].includes(selected.writerStatus)
                      ? '未切换（保持原正式数据）'
                      : '等待当前评测结束'
                }`
              : ''}
          </span>

          {evaluation && (
            <span>
              质量检查：
              {evaluation.status === 'SUCCEEDED'
                ? snapshot?.qualityStatus === 'READY'
                  ? '全部通过'
                  : '未通过'
                : evaluation.status === 'FAILED'
                  ? '执行失败'
                  : '正在检查…'}
            </span>
          )}

          {gates && (
            <dl className={styles.readinessChecks}>
              {GATE_CHECKS.filter(([key]) => key !== 'classifierReady' || selected.capturedMode !== 'acm').map(
                ([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{gates[key] === true ? '通过' : gates[key] === false ? '未通过' : '待检查'}</dd>
                  </div>
                ),
              )}
            </dl>
          )}

          {snapshot?.evidence?.criticalIssues?.map((issue, index) => (
            <p role="alert" key={index}>{qualityIssueMessage(issue.code)}</p>
          ))}
          {snapshot?.evidence?.warnings?.map((issue, index) => (
            <p key={index}>{qualityIssueMessage(issue.code)}</p>
          ))}

          <div className={styles.actions}>
            <Button
              type="button"
              variant="outline"
              disabled={
                busy
                || Boolean(unknownId)
                || !['captured', 'validation_failed'].includes(selected.status)
                || Boolean(evaluation && ['QUEUED', 'RUNNING'].includes(evaluation.status))
              }
              onClick={check}
            >
              开始质量检查
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={busy || Boolean(unknownId) || !ready}
              onClick={() => setConfirm(true)}
            >
              更新正式数据
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={apply}
        title="确认更新正式评测数据？"
        message="当前评测结束后，系统将切换正式数据并结算贡献值。若更新失败，原正式数据保持不变。"
        confirmText="确认更新"
        loading={busy}
      />
    </section>
  )
}
