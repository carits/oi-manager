'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { type EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/FormControls'
import { FormDialog } from '@/components/ui/Dialogs'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getPlatformAdmission, approvePlatformAdmission, listPlatformAdmissions, qualifyPlatformAdmission, reviewPlatformAdmission } from '@/features/problem'
import styles from './page.module.css'

type Admission = EndpointData<typeof ProblemContracts.listPlatformAdmissions>['items'][number]
const statusLabels: Record<Admission['status'], string> = {
  NOT_APPLIED: '未申请', SUBMITTED: '待审核', REVIEWING: '审核中', NEEDS_WORK: '待补充', QUALIFYING: '资格检查中', APPROVED: '已收录', REJECTED: '已拒绝', WITHDRAWN: '已撤回',
}

function admissionChecks(snapshot: unknown): Array<{ code: string; passed: boolean; message: string }> {
  if (!snapshot || typeof snapshot !== 'object' || !('checks' in snapshot) || !Array.isArray(snapshot.checks)) return []
  return snapshot.checks.filter((item): item is { code: string; passed: boolean; message: string } => Boolean(item && typeof item.code === 'string' && typeof item.message === 'string' && typeof item.passed === 'boolean'))
}

function evidenceText(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value === 'number') return [String(value)]
  if (!value || typeof value !== 'object') return []
  return Object.values(value).flatMap(evidenceText).slice(0, 20)
}

export default function PlatformAdmissionsPage() {
  const toast = useToast()
  const deepLink=useSearchParams().get('admission')
  const [items, setItems] = useState<Admission[]>([])
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [review, setReview] = useState<{ item: Admission; decision: 'request_changes' | 'reject' } | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const pageSize = 20

  const load = useCallback(async () => {
    setLoading(true)
    try {
      if(deepLink) {
        const item=await getPlatformAdmission(deepLink)
        setItems([item]);setTotal(1)
        return
      }
      const result = await listPlatformAdmissions({ page, pageSize, ...(status ? { status: status as Admission['status'] } : {}), ...(q.trim() ? { q: q.trim() } : {}) })
      setItems(result.items); setTotal(result.total)
    } catch (error) {
      toast.error(publicErrorMessage(error, '收录申请加载失败'))
    } finally { setLoading(false) }
  }, [deepLink, page, q, status, toast])

  useEffect(() => { void load() }, [load])

  const run = async (item: Admission, action: 'review' | 'qualify' | 'approve') => {
    setBusy(item.id)
    try {
      const result = action === 'review'
        ? await reviewPlatformAdmission(item.id, { decision: 'advance', expectedRevision: item.revision })
        : action === 'qualify'
          ? await qualifyPlatformAdmission(item.id, item.revision)
          : await approvePlatformAdmission(item.id, item.revision)
      if (!result.ok) { toast.error(result.error.userMessage); await load(); return }
      toast.success(action === 'approve' ? '独立平台题已完成收录' : action === 'qualify' ? '候选准备和检查结果已更新' : '已进入审核流程')
      await load()
    } catch (error) { toast.error(publicErrorMessage(error, '操作失败')) } finally { setBusy(null) }
  }

  const decide = async () => {
    if (!review || !reviewNote.trim()) return
    setBusy(review.item.id)
    try {
      const result = await reviewPlatformAdmission(review.item.id, { decision: review.decision, note: reviewNote, expectedRevision: review.item.revision })
      if (!result.ok) { toast.error(result.error.userMessage); return }
      setReview(null); setReviewNote(''); await load()
    } catch (error) { toast.error(publicErrorMessage(error, '审核操作失败')) }
    finally { setBusy(null) }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  return <main className={styles.root}>
    <header className={styles.header}><div><h1>平台收录申请</h1><p>冻结校内题资产，在独立平台候选题中完成验证后批准收录。</p></div><span className={styles.count}>{total} 条</span></header>
    {deepLink&&<Link href="/platform-admin/platform-admissions">查看全部申请</Link>}
    {!deepLink&&<section className={styles.toolbar}><Input value={q} onChange={event => setQ(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { setPage(1); void load() } }} placeholder="搜索题号或标题" /><Select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}><option value="">全部状态</option>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</Select><Button onClick={() => { setPage(1); void load() }}>搜索</Button></section>}
    <section className={styles.table}><TableRoot><TableHead><TableRow><TableHeaderCell>来源题目</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>版本</TableHeaderCell><TableHeaderCell>申请时间</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>{loading ? <TableRow><TableCell colSpan={5}>正在加载申请…</TableCell></TableRow> : items.length === 0 ? <TableRow><TableCell colSpan={5}>暂无收录申请</TableCell></TableRow> : items.map(item => <TableRow key={item.id}><TableCell><strong>{item.sourceProblem?.title || '未命名题目'}</strong><small>{item.sourceProblem?.platform} · {item.sourceProblem?.problemId}</small><details><summary>申请说明与检查结果</summary><p>{item.requestReason || '未填写申请说明'}</p>{evidenceText(item.evidence).map((text, index) => <p key={index}>{text}</p>)}{item.reviewNote && <p>{item.reviewNote}</p>}{admissionChecks(item.snapshot).map(check => <p key={check.code}>{check.passed ? '✓' : '待完成'} · {check.message}</p>)}</details></TableCell><TableCell><span className={styles.status}>{statusLabels[item.status]}</span></TableCell><TableCell>v{item.revision}</TableCell><TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell><TableCell><div className={styles.actions}>{item.status === 'SUBMITTED' && <Button size="sm" loading={busy === item.id} onClick={() => void run(item, 'review')}>开始审核</Button>}{['REVIEWING', 'QUALIFYING'].includes(item.status) && <Button size="sm" variant="secondary" loading={busy === item.id} onClick={() => void run(item, 'qualify')}>资格检查</Button>}{item.status === 'QUALIFYING' && <Button size="sm" loading={busy === item.id} onClick={() => void run(item, 'approve')}>批准收录</Button>}{['SUBMITTED', 'REVIEWING', 'QUALIFYING', 'NEEDS_WORK'].includes(item.status) && <><Button size="sm" variant="secondary" disabled={busy === item.id} onClick={() => { setReview({ item, decision: 'request_changes' }); setReviewNote('') }}>退回补充</Button><Button size="sm" variant="ghost" disabled={busy === item.id} onClick={() => { setReview({ item, decision: 'reject' }); setReviewNote('') }}>拒绝收录</Button></>}{item.candidate?.problemId && <Link href={`/platform-admin/problems/${item.candidate.problemId}/manage`}>准备独立候选题</Link>}{item.candidate?.hasError && <span className={styles.muted}>资产交付未完成，可重试</span>}{item.status === 'NEEDS_WORK' && <span className={styles.muted}>等待申请人补充</span>}{item.status === 'APPROVED' && item.approvedProblemId && <span className={styles.muted}>平台题 #{item.approvedProblemId}</span>}</div></TableCell></TableRow>)}</TableBody></TableRoot></section>
    <FormDialog isOpen={Boolean(review)} onClose={() => { if (!busy) setReview(null) }} onSubmit={() => void decide()} title={review?.decision === 'reject' ? '拒绝收录' : '退回补充'} submitText="提交审核意见" loading={Boolean(busy)} dirty={Boolean(reviewNote)}><label>审核原因<Textarea rows={5} maxLength={2000} value={reviewNote} onChange={event => setReviewNote(event.target.value)} required /></label></FormDialog>
    <footer className={styles.footer}><span>第 {page} / {totalPages} 页</span><div><Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>上一页</Button><Button variant="secondary" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(value => value + 1)}>下一页</Button></div></footer>
  </main>
}
