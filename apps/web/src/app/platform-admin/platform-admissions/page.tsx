'use client'

import { useCallback, useEffect, useState } from 'react'
import type { EndpointData, ProblemContracts } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/FormControls'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { useToast } from '@/components/ui/Toast'
import { approvePlatformAdmission, listPlatformAdmissions, qualifyPlatformAdmission, reviewPlatformAdmission } from '@/features/problem'
import styles from './page.module.css'

type Admission = EndpointData<typeof ProblemContracts.listPlatformAdmissions>['items'][number]
const statusLabels: Record<Admission['status'], string> = {
  NOT_APPLIED: '未申请', SUBMITTED: '待审核', REVIEWING: '审核中', NEEDS_WORK: '待补充', QUALIFYING: '资格检查中', APPROVED: '已收录', REJECTED: '已拒绝', WITHDRAWN: '已撤回',
}

export default function PlatformAdmissionsPage() {
  const toast = useToast()
  const [items, setItems] = useState<Admission[]>([])
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const pageSize = 20

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await listPlatformAdmissions({ page, pageSize, ...(status ? { status: status as Admission['status'] } : {}), ...(q.trim() ? { q: q.trim() } : {}) })
      setItems(result.items); setTotal(result.total)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '收录申请加载失败')
    } finally { setLoading(false) }
  }, [page, q, status, toast])

  useEffect(() => { void load() }, [load])

  const run = async (item: Admission, action: 'review' | 'qualify' | 'approve') => {
    setBusy(item.id)
    try {
      const result = action === 'review'
        ? await reviewPlatformAdmission(item.id, { decision: 'advance', expectedRevision: item.revision })
        : action === 'qualify'
          ? await qualifyPlatformAdmission(item.id, item.revision)
          : await approvePlatformAdmission(item.id, item.revision)
      if (!result.ok) throw new Error(result.error.userMessage)
      toast.success(action === 'approve' ? '已创建独立平台题副本' : action === 'qualify' ? '资格检查已完成' : '已进入审核流程')
      await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : '操作失败') } finally { setBusy(null) }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  return <main className={styles.root}>
    <header className={styles.header}><div><h1>平台收录申请</h1><p>校内题先完成冻结快照、资格检查，再复制为独立平台题。</p></div><span className={styles.count}>{total} 条</span></header>
    <section className={styles.toolbar}><Input value={q} onChange={event => setQ(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { setPage(1); void load() } }} placeholder="搜索题号或标题" /><Select value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}><option value="">全部状态</option>{Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</Select><Button onClick={() => { setPage(1); void load() }}>搜索</Button></section>
    <section className={styles.table}><TableRoot><TableHead><TableRow><TableHeaderCell>来源题目</TableHeaderCell><TableHeaderCell>状态</TableHeaderCell><TableHeaderCell>版本</TableHeaderCell><TableHeaderCell>申请时间</TableHeaderCell><TableHeaderCell>操作</TableHeaderCell></TableRow></TableHead><TableBody>{loading ? <TableRow><TableCell colSpan={5}>正在加载申请…</TableCell></TableRow> : items.length === 0 ? <TableRow><TableCell colSpan={5}>暂无收录申请</TableCell></TableRow> : items.map(item => <TableRow key={item.id}><TableCell><strong>{item.sourceProblem?.title || '未命名题目'}</strong><small>{item.sourceProblem?.platform} · {item.sourceProblem?.problemId}</small></TableCell><TableCell><span className={styles.status}>{statusLabels[item.status]}</span></TableCell><TableCell>v{item.revision}</TableCell><TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell><TableCell><div className={styles.actions}>{item.status === 'SUBMITTED' && <Button size="sm" loading={busy === item.id} onClick={() => void run(item, 'review')}>开始审核</Button>}{['REVIEWING', 'QUALIFYING'].includes(item.status) && <Button size="sm" variant="secondary" loading={busy === item.id} onClick={() => void run(item, 'qualify')}>资格检查</Button>}{item.status === 'QUALIFYING' && <Button size="sm" loading={busy === item.id} onClick={() => void run(item, 'approve')}>批准收录</Button>}{item.status === 'NEEDS_WORK' && <span className={styles.muted}>等待申请人补充</span>}{item.status === 'APPROVED' && item.approvedProblemId && <span className={styles.muted}>平台题 #{item.approvedProblemId}</span>}</div></TableCell></TableRow>)}</TableBody></TableRoot></section>
    <footer className={styles.footer}><span>第 {page} / {totalPages} 页</span><div><Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>上一页</Button><Button variant="secondary" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(value => value + 1)}>下一页</Button></div></footer>
  </main>
}
