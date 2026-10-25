'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { learningTagFilterHref } from '../model/learningTagLinks'
import type { ContextTagProposal, ContextTagReview, ContextTagScope } from '@oi-manager/contracts'
import { Tags, Plus, RefreshCw, Check, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Select, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { useAuth } from '@/features/auth'
import { createClientUUID } from '@/lib/uuid'
import { setContextTeachingTag, contextualLearningTagHistory, contextualTagOptions, proposeContextualLearningTag, readContextualLearningTags, reviewContextualLearningTag } from '../api/contextualLearningTagsApi'
import { tagDecisionLabel, tagDimensionLabel, tagRoleLabel, tagStatusLabel, tagReviewChecks, patternEvidenceFields } from '../model/problemTagPresentation'
import styles from './ContextualLearningTags.module.css'

type Data = Awaited<ReturnType<typeof readContextualLearningTags>>
type Candidate = Data['candidates'][number]
export function ContextualLearningTags({ scope, expanded = false, problemListId }: { scope: ContextTagScope; expanded?: boolean; problemListId?: number }) {
  const { sessionKey } = useAuth()
  const signature = JSON.stringify(scope)
  const stableScope = useMemo(() => scope, [signature])
  return <ContextTags key={`${sessionKey}:${signature}`} scope={stableScope} expanded={expanded} problemListId={problemListId} />
}
function ContextTags({ scope, expanded, problemListId }: { scope: ContextTagScope; expanded: boolean; problemListId?: number }) {
  const { user } = useAuth()
  const pathname = usePathname()
  const solution = Boolean(scope.solutionVersionId)
  const [open, setOpen] = useState(expanded)
  const [data, setData] = useState<Data>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [proposalOpen, setProposalOpen] = useState(false)
  const [reviewing, setReviewing] = useState<Candidate>()
  const [history, setHistory] = useState<Awaited<ReturnType<typeof contextualLearningTagHistory>>>()
  const [editing, setEditing] = useState<Candidate>()
  const [historyError, setHistoryError] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [removing, setRemoving] = useState<number>()
  useEffect(() => {
    if (!open) return
    let current = true
    setData(undefined); setError(''); setHistory(undefined)
    void readContextualLearningTags(scope).then(value => { if (current) setData(value) }).catch(() => { if (current) setError('标签暂时无法读取或当前无权访问') })
    return () => { current = false }
  }, [open, revision, scope])
  const refresh = () => setRevision(value => value + 1)
  const remove = async (row: Candidate) => {
    if (removing) return
    setRemoving(row.id); setError('')
    try {
      await setContextTeachingTag({ action: 'remove', scope, assignmentId: row.id,
        expectedUpdatedAt: String(row.updatedAt), idempotencyKey: createClientUUID() })
      refresh()
    } catch { setError('学习用途未移除，请刷新核对权限及其他人的修改后重试') }
    finally { setRemoving(undefined) }
  }
  const loadHistory = async () => {
    setHistoryLoading(true); setHistoryError(false)
    try { setHistory(await contextualLearningTagHistory(scope)) } catch { setHistoryError(true) }
    finally { setHistoryLoading(false) }
  }
  return <section className={styles.root} aria-label={solution ? '题解版本标签' : '学习用途'}>
    {!expanded && <Button size="sm" variant="ghost" icon={<Tags size={14} />} aria-expanded={open} onClick={() => setOpen(value => !value)}>学习用途</Button>}
    {open && <>
      <div className={styles.heading}><strong>{solution ? '题解版本标签' : '学习用途与训练目标'}</strong><Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} title="刷新标签" aria-label="刷新标签" onClick={refresh} /></div>
      {error ? <p role="alert">{error}</p> : !data ? <p role="status">正在读取标签</p> : <>
        <ul className={styles.tags}>{data.tags.map(tag => {
          const href = tag.dimension === 'L' ? learningTagFilterHref(pathname, tag.tagId, { problemListId, trainingRoundId: scope.trainingRoundId ?? undefined }) : null
          return <li key={tag.id}><span>{tagDimensionLabel(tag.dimension)}：{tag.name}</span>{tag.teacherSet && <small>教师设置</small>}{tag.learningGoal && <p>{tag.learningGoal}</p>}{href && <Link href={href}>筛选同用途题目</Link>}</li>
        })}</ul>
        {!data.tags.length && <p>{solution ? '暂无已审核标签' : '尚未设置学习用途'}</p>}
        {data.canPropose && <Button size="sm" variant="outline" icon={<Plus size={14} />} onClick={() => { setEditing(undefined); setProposalOpen(true) }}>{solution ? '提议版本标签' : '设置学习用途'}</Button>}
        {(data.canManage || data.canPropose) && <details className={styles.candidates}><summary>{solution ? (data.canManage ? '候选与评价' : '我的候选') : '教学设置与历史'}</summary>
          {data.candidates.map(row => <article className={styles.candidate} key={row.id}><strong>{row.Tag?.name || '标签'} · {solution ? tagStatusLabel(row.status) : row.source === 'TEACHER_SET' ? (row.status === 'APPROVED' ? '教师设置' : '已移除') : '原有候选，请明确保存'}</strong>
            <dl>{Object.entries(row.evidence).map(([key, value]) => {
              const label = key === 'learningGoal' ? '训练目标' : key === 'solution' ? '题解依据' : patternEvidenceFields.find(([field]) => field === key)?.[1]
              return label && typeof value === 'string' ? <div key={key}><dt>{label}</dt><dd>{value}</dd></div> : null
            })}</dl>
            {solution && row.status !== 'APPROVED' && Number(user?.userId) === row.proposedBy && <Button size="sm" variant="outline" icon={<Pencil size={14} />} onClick={() => { setEditing(row); setProposalOpen(true) }}>修订候选</Button>}
            {!solution && data.canManage && <Button size="sm" variant="outline" icon={<Pencil size={14} />} onClick={() => { setEditing(row); setProposalOpen(true) }}>{row.source === 'TEACHER_SET' ? '修改用途' : '保存为教学设置'}</Button>}
            {!solution && data.canManage && row.status === 'APPROVED' && <Button size="sm" variant="ghost" disabled={Boolean(removing)} onClick={() => void remove(row)}>移除用途</Button>}
            {solution && data.canManage && row.status === 'PROPOSED' && row.reviewedAt === null && <Button size="sm" variant="outline" icon={<Check size={14} />} disabled={Number(user?.userId) === row.proposedBy} title={Number(user?.userId) === row.proposedBy ? '不能审核自己提交的标签' : '审核标签'} onClick={() => setReviewing(row)}>审核</Button>}
          </article>)}
          {data.canManage && <Button size="sm" variant="ghost" disabled={historyLoading} onClick={() => void loadHistory()}>读取评价历史</Button>}
          {data.canManage && historyError && <p role="alert">评价历史读取失败</p>}
          {data.canManage && history && <ol>{history.map(record => <li key={record.id}>{tagDecisionLabel(record.decision)}：{record.reason || '已记录'} <time>{new Date(record.createdAt).toLocaleString('zh-CN')}</time></li>)}</ol>}
        </details>}
      </>}
    </>}
    {proposalOpen && <Proposal scope={scope} row={editing} candidates={data?.candidates || []} onClose={() => { setProposalOpen(false); setEditing(undefined) }} onSaved={() => { setProposalOpen(false); setEditing(undefined); refresh() }} />}
    {reviewing && <Review scope={scope} row={reviewing} onClose={() => setReviewing(undefined)} onSaved={() => { setReviewing(undefined); refresh() }} />}
  </section>
}
function useRequestKey() {
  const request = useRef<{ signature: string; key: string }>()
  return (value: unknown) => {
    const signature = JSON.stringify(value)
    if (request.current?.signature !== signature) request.current = { signature, key: createClientUUID() }
    return request.current.key
  }
}
function Proposal({ scope, row, candidates, onClose, onSaved }: { scope: ContextTagScope; row?: Candidate; candidates: Candidate[]; onClose: () => void; onSaved: () => void }) {
  const [options, setOptions] = useState<Awaited<ReturnType<typeof contextualTagOptions>>>()
  const [tagId, setTagId] = useState(row ? String(row.tagId) : '')
  const [evidence, setEvidence] = useState<ContextTagProposal['evidence']>(row?.evidence || {})
  const [role, setRole] = useState<ContextTagProposal['role']>(row?.role || 'PRIMARY')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const requestKey = useRequestKey()
  const solution = Boolean(scope.solutionVersionId)
  useEffect(() => {
    let current = true
    void contextualTagOptions(solution).then(value => { if (current) setOptions(value) }).catch(() => { if (current) setError('标签字典读取失败，请关闭后重试') })
    return () => { current = false }
  }, [solution])
  const selected = options?.find(tag => tag.id === Number(tagId))
  const fields = solution ? [['solution', '当前版本题解依据'], ...(selected?.dimension === 'P' ? patternEvidenceFields : [])] : [['learningGoal', '训练目标']]
  const save = async () => {
    if (busy) return
    if (!selected || fields.some(([key]) => !evidence[key as keyof typeof evidence]?.trim())) { setError('请选择标签并填写完整依据'); return }
    const existing = row || (!solution ? candidates.find(item => item.tagId === selected.id) : undefined)
    const body = { scope, tagId: selected.id, role, evidence, ...(existing ? { expectedUpdatedAt: String(existing.updatedAt) } : {}) }
    setBusy(true); setError('')
    try {
      if (solution) await proposeContextualLearningTag({ ...body, idempotencyKey: requestKey(body) })
      else await setContextTeachingTag({ ...body, action: 'set', idempotencyKey: requestKey(body) })
      onSaved()
    }
    catch { setError(solution ? '候选提交失败，请核对上下文权限或是否已有候选；可重试' : '学习用途未保存，请刷新核对权限及其他人的修改后重试') }
    finally { setBusy(false) }
  }
  return <FormDialog isOpen onClose={onClose} title={solution ? '提议版本标签' : '设置学习用途'} size="md" loading={busy} dirty={Boolean(tagId || Object.values(evidence).some(Boolean))}
    onSubmit={() => void save()} submitText={solution ? '提交候选' : '保存教学设置'} submitDisabled={!options?.length}>
    <div className={styles.form}><label>标签<Select aria-label="标签" value={tagId} disabled={busy || Boolean(row)} onChange={event => { setTagId(event.target.value); setEvidence({}) }}><option value="">请选择</option>{options?.map(tag => <option key={tag.id} value={tag.id}>{tagDimensionLabel(tag.dimension)} · {tag.name}</option>)}</Select></label>
      {solution && <label>标签作用<Select value={role} disabled={busy} onChange={event => setRole(event.target.value as typeof role)}>{(['PRIMARY', 'SECONDARY', 'REQUIRED', 'ALTERNATIVE', 'OPTIONAL'] as const).map(value => <option key={value} value={value}>{tagRoleLabel(value)}</option>)}</Select></label>}
      {options && !options.length && <p>暂无可用标签</p>}
      {fields.map(([key, label]) => <label key={key}>{label}<Textarea value={evidence[key as keyof typeof evidence] || ''} maxLength={4000} rows={3} disabled={busy} onChange={event => setEvidence(value => ({ ...value, [key]: event.target.value }))} /></label>)}
      {error && <p role="alert">{error}</p>}
    </div>
  </FormDialog>
}
function Review({ scope, row, onClose, onSaved }: { scope: ContextTagScope; row: Candidate; onClose: () => void; onSaved: () => void }) {
  const checks = [...tagReviewChecks, ['notAlternativeRequired', '未将替代解法标为必需知识'], ...(row.Tag?.dimension === 'P' ? [['patternComplete', '思维模式证据完整']] : row.Tag?.dimension === 'L' ? [['learningGoalClear', '训练目标清晰']] : [])]
  const [checklist, setChecklist] = useState<Record<string, boolean>>(Object.fromEntries(checks.map(([key]) => [key, false])))
  const [decision, setDecision] = useState<ContextTagReview['decision']>('APPROVED')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestKey = useRequestKey()
  const save = async () => {
    if (busy) return
    if (!reason.trim() || (decision === 'APPROVED' && checks.some(([key]) => !checklist[key]))) { setError('请填写原因并完成审核检查'); return }
    const body = { scope, assignmentId: row.id, expectedUpdatedAt: String(row.updatedAt), decision, checklist: checklist as ContextTagReview['checklist'], reason: reason.trim() }
    setBusy(true); setError('')
    try { await reviewContextualLearningTag({ ...body, idempotencyKey: requestKey(body) }); onSaved() }
    catch { setError('评价未保存，请刷新核对候选、审核权限和自审限制') }
    finally { setBusy(false) }
  }
  return <FormDialog isOpen onClose={onClose} title="审核标签候选" size="md" loading={busy} dirty={Boolean(reason || Object.values(checklist).some(Boolean))}
    onSubmit={() => void save()} submitText="保存评价">
    <div className={styles.form}><fieldset disabled={busy}><legend>审核检查</legend>{checks.map(([key, label]) => <Checkbox key={key} label={label} checked={checklist[key]} onChange={event => setChecklist(value => ({ ...value, [key]: event.target.checked }))} />)}</fieldset>
      <label>结论<Select value={decision} disabled={busy} onChange={event => setDecision(event.target.value as typeof decision)}><option value="APPROVED">通过</option><option value="REQUEST_CHANGES">退回修改</option><option value="REJECTED">拒绝</option></Select></label>
      <label>原因<Textarea value={reason} disabled={busy} maxLength={4000} onChange={event => setReason(event.target.value)} /></label>{error && <p role="alert">{error}</p>}
    </div>
  </FormDialog>
}
