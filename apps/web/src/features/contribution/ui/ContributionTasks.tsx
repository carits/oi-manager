'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/features/auth'
import type { ContributionTask } from '@oi-manager/contracts'
import { Button } from '@/components/ui/Button'
import { Pagination } from '@/components/ui/Pagination'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { ApiError } from '@/lib/apiClient'
import { listMyContributionTasks } from '../api/contributionApi'
import { ContributionTaskDialog } from './ContributionTaskDialog'
import { contributionTaskOngoing, contributionTaskReference, contributionTaskStatus, rewardStatusLabels, taskStatusCounts } from './contribution-task-display'
import styles from './ContributionPage.module.css'

export function ContributionTasks(props: { active: boolean; problemId?: string }) {
  const { sessionKey } = useAuth()
  return <ScopedContributionTasks key={`${sessionKey}:${props.problemId || 'all'}`} {...props} />
}

function ScopedContributionTasks({ active, problemId }: { active: boolean; problemId?: string }) {
  const [items, setItems] = useState<ContributionTask[]>([])
  const [page, setPage] = useState(1), [pageSize, setPageSize] = useState(20)
  const [total, setTotal] = useState(0), [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [selected, setSelected] = useState<{ id: string; kind: ContributionTask['kind'] } | null>(null)
  const [reload, setReload] = useState(0)
  const sequence = useRef(0)
  const invalidateSequence = useCallback(() => { sequence.current++ }, [])
  const load = useCallback(async () => {
    const request = ++sequence.current
    const data = await listMyContributionTasks({ page, pageSize, problemId })
    if (request !== sequence.current) return null
    setItems(data.items); setTotal(data.total); setTotalPages(data.totalPages); setLoading(false); setError('')
    return data
  }, [page, pageSize, problemId])

  useEffect(() => {
    if (!active) return
    let stopped = false, failures = 0, timer: ReturnType<typeof setTimeout> | undefined, polls = 0
    const refresh = async () => {
      try {
        const result = await load()
        if (stopped || !result) return
        failures = 0
        if (result.items.some(contributionTaskOngoing) && ++polls < 120) timer = setTimeout(refresh, 5000)
      } catch (cause) {
        if (stopped) return
        setLoading(false); setError('贡献任务加载失败，请刷新重试。')
        if (!(cause instanceof ApiError && [401, 403, 404].includes(cause.status)) && ++failures <= 3) timer = setTimeout(refresh, failures * 5000)
      }
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer); invalidateSequence() }
  }, [active, load, reload, invalidateSequence])

  return <>
    {error && <p role="alert">{error}</p>}
    <Button variant="outline" onClick={() => setReload(value => value + 1)}>刷新任务</Button>
    {(items.length > 0 || loading || !error) && <div className={styles.tableWrap}>{items.length ? <TableRoot><TableHead><TableRow><TableHeaderCell>题目</TableHeaderCell><TableHeaderCell>方式</TableHeaderCell><TableHeaderCell>时间</TableHeaderCell><TableHeaderCell>当前状态</TableHeaderCell><TableHeaderCell>奖励</TableHeaderCell><TableHeaderCell>详情</TableHeaderCell></TableRow></TableHead><TableBody>{items.map(item => <TableRow key={item.kind + item.id}>
      <TableCell>{item.problem ? <Link href={`/personal/problems/${encodeURIComponent(item.problem.id)}`}>{item.problem.title}</Link> : '题目当前不可访问'}</TableCell>
      <TableCell>{item.kind === 'hack' ? 'Hack 反例' : item.kind === 'program' ? '程序贡献' : '数据贡献'}</TableCell><TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell>
      <TableCell>{contributionTaskStatus(item)}</TableCell><TableCell>{taskStatusCounts(item.rewards, rewardStatusLabels, '尚无奖励记录')}</TableCell>
      <TableCell><Button size="sm" variant="ghost" onClick={() => setSelected({ id: item.id, kind: item.kind })} aria-label={`查看任务 ${contributionTaskReference(item)}`}>{contributionTaskReference(item)}</Button></TableCell>
    </TableRow>)}</TableBody></TableRoot> : <p className={styles.empty}>{loading ? '正在读取贡献任务…' : '暂无贡献任务'}</p>}</div>}
    {total > 0 && <Pagination currentPage={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={value => { setPageSize(value); setPage(1) }} pageSizeOptions={[10, 20, 50]} />}
    <ContributionTaskDialog selected={selected} onClose={() => setSelected(null)} />
  </>
}
