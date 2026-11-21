'use client'

import { useRef, useState } from 'react'
import type { EndpointData, ProblemTagContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Checkbox, Select, Textarea } from '@/components/ui/FormControls'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { createClientUUID } from '@/lib/uuid'
import { evaluateProblemTag } from '../api/problemTagsApi'
import { tagDecisionLabel, tagDimensionLabel, tagEvidenceSummary, tagReviewChecks, tagReviewChecksFor, tagRoleLabel, tagSnapshotStatus, tagStatusLabel } from '../model/problemTagPresentation'
import styles from './ProblemTagPanel.module.css'

export type TagAssignment = EndpointData<typeof ProblemTagContracts.listProblemTags>['assignments'][number]
export type TagEvaluation = EndpointData<typeof ProblemTagContracts.listEvaluations>[number]

export function TagEvidence({ value }: { value: Record<string, unknown> }) {
  const fields = tagEvidenceSummary(value)
  return fields.length ? <dl className={styles.evidence}>{fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.text}</dd></div>)}</dl> : <p className={styles.muted}>暂无可展示的证据说明</p>
}

function TagReview({ problemId, assignment, onSaved, onCancel }: { problemId: string; assignment: TagAssignment; onSaved: () => void; onCancel: () => void }) {
  const applicableChecks = tagReviewChecksFor(assignment.Tag?.dimension)
  const [decision, setDecision] = useState<'APPROVED' | 'REQUEST_CHANGES' | 'REJECTED'>('APPROVED')
  const [checks, setChecks] = useState<Record<string, boolean>>(Object.fromEntries(applicableChecks.map(([key]) => [key, false])))
  const [comment, setComment] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<{ signature: string; key: string } | null>(null)
  const save = async () => {
    if (busy) return
    if (decision === 'APPROVED' && !applicableChecks.every(([key]) => checks[key])) { setError('审核通过前，请确认全部检查项'); return }
    if (decision !== 'APPROVED' && !reason.trim()) { setError('请填写退回或拒绝的原因'); return }
    const body = { decision, checklist: checks, comment: comment.trim(), reason: reason.trim(), expectedUpdatedAt: String(assignment.updatedAt) }
    const signature = JSON.stringify(body)
    if (request.current?.signature !== signature) request.current = { signature, key: createClientUUID() }
    setBusy(true)
    setError('')
    try {
      await evaluateProblemTag(problemId, assignment.id, { ...body, idempotencyKey: request.current!.key })
      onSaved()
    } catch { setError('评价未能保存，请重试；原有评价记录不会被覆盖') }
    finally { setBusy(false) }
  }
  return <div className={styles.review} aria-label={`审核${assignment.Tag?.name || '标签'}`}>
    <fieldset disabled={busy}><legend>审核检查</legend>{applicableChecks.map(([key, label]) => <Checkbox key={key} label={label} checked={checks[key]} onChange={event => setChecks({ ...checks, [key]: event.target.checked })} />)}</fieldset>
    <label>审核结论<Select value={decision} onChange={event => setDecision(event.target.value as typeof decision)} disabled={busy}><option value="APPROVED">通过</option><option value="REQUEST_CHANGES">退回修改</option><option value="REJECTED">拒绝</option></Select></label>
    <label>审核意见<Textarea value={comment} onChange={event => setComment(event.target.value)} maxLength={4000} disabled={busy} /></label>
    <label>变更原因{decision !== 'APPROVED' && '（必填）'}<Textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={4000} disabled={busy} /></label>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><Button onClick={() => void save()} disabled={busy}>{busy ? '正在保存评价…' : '保存评价'}</Button><Button variant="ghost" onClick={onCancel} disabled={busy}>取消</Button></div>
  </div>
}

export function ProblemTagAssignments({ problemId, assignments, currentUserId, onReviewed, title = '当前标签' }: { problemId: string; assignments: TagAssignment[]; currentUserId?: number; onReviewed: () => void; title?: string }) {
  const [reviewing, setReviewing] = useState<number | null>(null)
  return <section aria-label={title}><h4>{title}</h4><div className={styles.list}>
    {assignments.map(assignment => <article className={styles.row} key={assignment.id}>
      <div className={styles.rowHeading}><div><strong>{assignment.Tag?.name || '标签'}</strong><p>{tagDimensionLabel(assignment.Tag?.dimension || '')} · {tagRoleLabel(assignment.role)}</p></div><StatusBadge variant={assignment.status === 'APPROVED' ? 'success' : assignment.status === 'REJECTED' ? 'error' : 'pending'}>{tagStatusLabel(assignment.status)}</StatusBadge></div>
      <TagEvidence value={assignment.evidence} />
      {assignment.status === 'PROPOSED' && <div className={styles.actions}><Button variant="outline" disabled={!currentUserId || currentUserId === assignment.proposedBy} title={currentUserId === assignment.proposedBy ? '不能审核自己提交的标签' : '审核标签候选'} onClick={() => setReviewing(assignment.id)}>审核标签</Button>{currentUserId === assignment.proposedBy && <span className={styles.muted}>需由另一位题目维护者审核</span>}</div>}
      {reviewing === assignment.id && <TagReview key={assignment.id} problemId={problemId} assignment={assignment} onCancel={() => setReviewing(null)} onSaved={() => { setReviewing(null); onReviewed() }} />}
    </article>)}
    {!assignments.length && <p className={styles.muted}>暂无标签</p>}
  </div></section>
}

export function ProblemTagEvaluationHistory({ records, error, onRetry }: { records: TagEvaluation[] | null; error: boolean; onRetry: () => void }) {
  return <section aria-label="评价历史"><h4>评价历史</h4>
    {error ? <div role="alert"><p className={styles.error}>评价记录暂时无法读取</p><Button variant="ghost" onClick={onRetry}>重试读取评价</Button></div> : records === null ? <p role="status" className={styles.muted}>正在读取评价记录…</p> : !records.length ? <p className={styles.muted}>暂无评价记录</p> : <ol className={styles.history}>{records.map(record => <li key={record.id}>
      <div className={styles.rowHeading}><strong>{record.evaluatorRole === 'automatic' ? '自动生成并生效' : record.decision === 'RESUBMITTED' && !record.beforeSnapshot ? '提交候选' : tagDecisionLabel(record.decision)} · {record.tag?.name || '标签'}</strong><time dateTime={String(record.createdAt)}>{new Date(record.createdAt).toLocaleString('zh-CN', { hour12: false })}</time></div>
      <p className={styles.muted}>{record.evaluatorRole === 'automatic' ? '自动评价' : record.evaluator ? `@${record.evaluator.username}` : '评价人员'}{record.taxonomyVersion && ` · 标签体系 ${record.taxonomyVersion}`}</p>
      {(tagSnapshotStatus(record.beforeSnapshot) || tagSnapshotStatus(record.afterSnapshot)) && <p>{tagSnapshotStatus(record.beforeSnapshot) || '无先前状态'} → {tagSnapshotStatus(record.afterSnapshot) || '未注明状态'}</p>}
      {record.comment && <p className={styles.longText}>审核意见：{record.comment}</p>}{record.reason && <p className={styles.longText}>变更原因：{record.reason}</p>}
      <details><summary>查看评价依据</summary><TagEvidence value={record.evidenceSnapshot} /><ul className={styles.checklist}>{tagReviewChecks.map(([key, label]) => typeof record.checklist[key] === 'boolean' && <li key={key}>{label}：{record.checklist[key] ? '符合' : '不符合'}</li>)}</ul></details>
    </li>)}</ol>}
  </section>
}
