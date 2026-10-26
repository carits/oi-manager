'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/Button'
import { FormDialog } from '@/components/ui/Dialogs'
import { FormField } from '@/components/ui/FormField'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { useToast } from '@/components/ui/Toast'
import { createClientUUID } from '@/lib/uuid'
import { createAssignmentBatchCorrection, createAssignmentConsolidation } from '../api/assignmentApi'
import type { Assignment } from '../model/types'
import styles from './Assignment.module.css'

function localTime(value: number) {
  const date = new Date(value)
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function AssignmentRemediationActions({ assignment, recipientIds, disabled, onComplete }: {
  assignment: Assignment; recipientIds: number[]; disabled: boolean; onComplete: () => void
}) {
  const router = useRouter()
  const toast = useToast()
  const [mode, setMode] = useState<'correction' | 'consolidation' | null>(null)
  const [problemId, setProblemId] = useState(String(assignment.Problems[0]?.id || ''))
  const [requiredScore, setRequiredScore] = useState(assignment.Problems[0]?.targetScore || 0)
  const [reason, setReason] = useState('')
  const [title, setTitle] = useState((assignment.title + ' · 巩固练习').slice(0, 200))
  const [openAt, setOpenAt] = useState(() => localTime(Date.now()))
  const [dueAt, setDueAt] = useState(() => localTime(Date.now() + 86400000))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const receipt = useRef({ fingerprint: '', requestKey: '' })
  const problem = assignment.Problems.find(row => String(row.id) === problemId)
  const unavailable = disabled || assignment.status === 'CANCELLED'
  const valid = recipientIds.length > 0 && !unavailable && (mode === 'correction'
    ? Boolean(problem && reason.trim() && Number.isInteger(requiredScore) && requiredScore >= 0 && requiredScore <= problem.maxScore)
    : Boolean(title.trim() && Number.isFinite(Date.parse(openAt)) && Date.parse(dueAt) > Date.parse(openAt)))
  const submit = async () => {
    if (!valid || !mode || saving) return
    setSaving(true); setError('')
    try {
      const selection = { recipientIds, expectedRevision: assignment.statusRevision }
      const body = mode === 'correction'
        ? { ...selection, assignmentProblemId: Number(problemId), requiredScore, reason: reason.trim() }
        : { ...selection, title: title.trim(), openAt: new Date(openAt).toISOString(), dueAt: new Date(dueAt).toISOString(), closeAt: new Date(dueAt).toISOString() }
      const fingerprint = JSON.stringify({ mode, body })
      if (receipt.current.fingerprint !== fingerprint) receipt.current = { fingerprint, requestKey: createClientUUID() }
      if (mode === 'correction') {
        const result = await createAssignmentBatchCorrection(assignment.id, { ...selection, requestKey: receipt.current.requestKey, assignmentProblemId: Number(problemId), requiredScore, reason: reason.trim() })
        if (!result.ok) { setError(result.error.userMessage); return }
        const created = result.data.items.filter(item => item.status === 'created').length
        toast.success(`已布置 ${created} 人；${result.data.items.length - created} 人已有待完成订正，保持原任务`)
        setMode(null); onComplete()
      } else {
        const result = await createAssignmentConsolidation(assignment.id, { ...selection, requestKey: receipt.current.requestKey, title: title.trim(), openAt: new Date(openAt).toISOString(), dueAt: new Date(dueAt).toISOString(), closeAt: new Date(dueAt).toISOString() })
        if (!result.ok) { setError(result.error.userMessage); return }
        toast.success('巩固草稿已创建，请选择新题并检查发布')
        setMode(null); onComplete()
        router.push(`/org/${assignment.organizationId}/homeworks/${result.data.assignmentId}`)
      }
    } catch { setError('操作暂时无法完成，请重试；不会重复创建已处理的任务。') }
    finally { setSaving(false) }
  }
  const start = (next: 'correction' | 'consolidation') => { setError(''); setMode(next) }
  return <>
    <div className={styles.matrixRemediation}>
      <span className={styles.matrixSelectionCount} role="status">已选 {recipientIds.length} 人<span className={styles.matrixSelectionHint}>仅处理本页明确勾选的学生</span></span>
      <Button variant="secondary" disabled={unavailable || !recipientIds.length || assignment.status === 'ARCHIVED'} onClick={() => start('correction')}>布置原题订正</Button>
      <Button disabled={unavailable || !recipientIds.length} onClick={() => start('consolidation')}>创建巩固草稿</Button>
    </div>
    <FormDialog isOpen={Boolean(mode)} onClose={() => setMode(null)} onSubmit={() => void submit()} title={mode === 'correction' ? '布置原题订正' : '创建巩固草稿'} description={mode === 'correction' ? `为所选 ${recipientIds.length} 人布置同一道原题；已有未完成订正保持不变。` : `保留所选 ${recipientIds.length} 人的名单；进入草稿后选择新题，检查通过再发布。不会复制旧成绩或自动发布。`} submitText={mode === 'correction' ? '确认布置订正' : '创建并选择新题'} loading={saving} dirty={Boolean(reason || mode === 'consolidation')} submitDisabled={!valid}>
      <div className={styles.stack}>
        {mode === 'correction' ? <>
          <FormField label="订正原题" required><Select value={problemId} onChange={event => { setProblemId(event.target.value); setRequiredScore(assignment.Problems.find(row => String(row.id) === event.target.value)?.targetScore || 0) }}>{assignment.Problems.map(row => <option key={row.id} value={row.id}>{row.Problem.problemId} · {row.Problem.title}</option>)}</Select></FormField>
          <FormField label="订正达标分" required><Input type="number" min={0} max={problem?.maxScore || 0} value={requiredScore} onChange={event => setRequiredScore(Number(event.target.value))} /></FormField>
          <FormField label="订正说明" required><Textarea rows={3} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></FormField>
        </> : <>
          <FormField label="巩固作业名称" required><Input maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></FormField>
          <div className={styles.settingsGrid}>
            <FormField label="开放时间" required><Input type="datetime-local" value={openAt} onChange={event => setOpenAt(event.target.value)} /></FormField>
            <FormField label="截止时间" required><Input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></FormField>
          </div>
        </>}
        {error && <LoadError compact message={error} onRetry={() => void submit()} />}
      </div>
    </FormDialog>
  </>
}
