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
import {
  contributionTaskOngoing,
  contributionTaskReference,
  contributionTaskStatus,
  rewardStatusLabels,
  taskStatusCounts,
} from './contribution-task-display'
import styles from './ContributionPage.module.css'

export function summarizeContributionTasks(items: ContributionTask[], total: number) {
  let validHacks = 0
  let formallyAdopted = 0
  for (const item of items) {
    if (item.kind === 'hack' && item.technicalStatus === 'accepted') validHacks += 1
    if (item.data.some(row => row.usage === 'formal')) formallyAdopted += 1
  }
  return { total, validHacks, formallyAdopted }
}

export function ContributionTasks(props: {
  active: boolean
  problemId?: string
  refreshKey?: number
  showSummary?: boolean
}) {
  const { sessionKey } = useAuth()
  return <ScopedContributionTasks key={`${sessionKey}:${props.problemId || 'all'}`} {...props} />
}

function ScopedContributionTasks({
  active,
  problemId,
  refreshKey = 0,
  showSummary = false,
}: {
  active: boolean
  problemId?: string
  refreshKey?: number
  showSummary?: boolean
}) {
  const [items, setItems] = useState<ContributionTask[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<{ id: string; kind: ContributionTask['kind'] } | null>(null)
  const [reload, setReload] = useState(0)
  const sequence = useRef(0)
  const invalidateSequence = useCallback(() => { sequence.current++ }, [])

  const load = useCallback(async () => {
    const request = ++sequence.current
    const data = await listMyContributionTasks({ page, pageSize, problemId })
    if (request !== sequence.current) return null
    setItems(data.items)
    setTotal(data.total)
    setTotalPages(data.totalPages)
    setLoading(false)
    setError('')
    return data
  }, [page, pageSize, problemId])

  useEffect(() => {
    if (!active) return
    let stopped = false
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let polls = 0
    const refresh = async () => {
      try {
        const result = await load()
        if (stopped || !result) return
        failures = 0
        if (result.items.some(contributionTaskOngoing) && ++polls < 120) {
          timer = setTimeout(refresh, 5000)
        }
      } catch (cause) {
        if (stopped) return
        setLoading(false)
        setError('贡献任务加载失败，请刷新重试。')
        if (!(cause instanceof ApiError && [401, 403, 404].includes(cause.status)) && ++failures <= 3) {
          timer = setTimeout(refresh, failures * 5000)
        }
      }
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
      invalidateSequence()
    }
  }, [active, load, reload, refreshKey, invalidateSequence])

  const summary = summarizeContributionTasks(items, total)

  const formatSettlement = (item: ContributionTask) => {
    const score = item.recognition.reduce(
      (sum, row) => sum + (row.status === 'accepted' && typeof row.score === 'number' ? row.score : 0),
      0,
    )
    if (score > 0) return `已认可（+${score} 贡献值）`
    if (item.rewards.length > 0) return taskStatusCounts(item.rewards, rewardStatusLabels, '待正式采用后结算')
    if (item.data.some(row => row.usage === 'formal')) return '已正式采用'
    return '待正式采用后结算'
  }

  return (
    <div className={styles.stack}>
      {error && (
        <div className={styles.loadError} role="alert">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => setReload(value => value + 1)}>
            重新加载
          </Button>
        </div>
      )}

      {showSummary && (
        <div className={styles.summary} aria-label="我的贡献统计">
          <article>
            <span>提交任务</span>
            <strong>{summary.total}</strong>
          </article>
          <article>
            <span>有效 Hack</span>
            <strong>{summary.validHacks}</strong>
          </article>
          <article>
            <span>正式采用</span>
            <strong>{summary.formallyAdopted}</strong>
          </article>
        </div>
      )}

      <div>
        <Button variant="outline" size="sm" onClick={() => setReload(value => value + 1)}>
          刷新记录
        </Button>
      </div>

      {(items.length > 0 || loading || !error) && (
        <div className={styles.tableWrap}>
          {items.length ? (
            <TableRoot>
              <TableHead>
                <TableRow>
                  {!problemId && <TableHeaderCell>题目</TableHeaderCell>}
                  <TableHeaderCell>类型</TableHeaderCell>
                  <TableHeaderCell>贡献归属</TableHeaderCell>
                  <TableHeaderCell>提交时间</TableHeaderCell>
                  <TableHeaderCell>处理状态</TableHeaderCell>
                  <TableHeaderCell>贡献结算</TableHeaderCell>
                  <TableHeaderCell>详情</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map(item => (
                  <TableRow key={item.kind + item.id}>
                    {!problemId && (
                      <TableCell>
                        {item.problem ? (
                          <Link prefetch={false} href={`/personal/problems/${encodeURIComponent(item.problem.id)}`}>
                            {item.problem.title}
                          </Link>
                        ) : (
                          '题目当前不可访问'
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      {item.kind === 'hack' ? 'Hack 反例' : item.kind === 'program' ? '程序贡献' : '普通数据贡献'}
                    </TableCell>
                    <TableCell>{item.organizationName || '个人贡献'}</TableCell>
                    <TableCell>{new Date(item.createdAt).toLocaleString('zh-CN')}</TableCell>
                    <TableCell>{contributionTaskStatus(item)}</TableCell>
                    <TableCell>{formatSettlement(item)}</TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelected({ id: item.id, kind: item.kind })}
                        aria-label={`查看任务 ${contributionTaskReference(item)}`}
                      >
                        {contributionTaskReference(item)}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </TableRoot>
          ) : (
            <p className={styles.empty}>{loading ? '正在读取贡献记录…' : '暂无贡献记录'}</p>
          )}
        </div>
      )}

      {total > 0 && (
        <Pagination
          currentPage={page}
          totalPages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={value => {
            setPageSize(value)
            setPage(1)
          }}
          pageSizeOptions={[10, 20, 50]}
        />
      )}

      <ContributionTaskDialog selected={selected} onClose={() => setSelected(null)} />
    </div>
  )
}
