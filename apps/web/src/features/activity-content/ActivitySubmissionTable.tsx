'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRoot,
  TableRow,
} from '@/components/ui/TablePrimitives'
import { UserAvatar } from '@/components/user/UserAvatar'
import styles from './ActivityContent.module.css'

export type ActivitySubmissionRow = {
  id: number
  problemLabel?: string | null
  problemTitle?: string | null
  stageLabel?: string | null
  user?: { id: string; displayName: string; username: string; avatar?: string | null } | null
  resultLabel: string
  resultTone?: 'success' | 'danger' | 'warning' | 'neutral' | 'pending'
  score?: number | null
  timeUsed?: number | null
  memoryUsed?: number | null
  codeLength?: number | null
  languageLabel: string
  createdAt: string | Date
  counted?: boolean
  canViewDetail?: boolean
}

export function ActivitySubmissionTable({
  rows,
  filters,
  loading = false,
  emptyMessage = '暂无评测记录',
  showProblem = true,
  showUser = false,
  showScore = true,
  showPerformance = true,
  showCodeLength = false,
  onOpen,
  onOpenLanguage,
  page,
  pageCount,
  onPageChange,
}: {
  rows: ActivitySubmissionRow[]
  filters?: ReactNode
  loading?: boolean
  emptyMessage?: string
  showProblem?: boolean
  showUser?: boolean
  showScore?: boolean
  showPerformance?: boolean
  showCodeLength?: boolean
  onOpen: (id: number) => void
  onOpenLanguage?: (id: number) => void
  page: number
  pageCount: number
  onPageChange: (page: number) => void
}) {
  const columnCount = 4
    + (showProblem ? 1 : 0)
    + (showUser ? 1 : 0)
    + (showScore ? 1 : 0)
    + (showPerformance ? 2 : 0)
    + (showCodeLength ? 1 : 0)
  return <div className={styles.submissionSurface}>
    {filters}
    <div className={styles.submissionScroll}>
      <TableRoot className={loading ? styles.loading : undefined}>
        <TableHead><TableRow>
          <TableHeaderCell>评测 ID</TableHeaderCell>
          {showProblem && <TableHeaderCell>题目</TableHeaderCell>}
          {showUser && <TableHeaderCell>学生</TableHeaderCell>}
          <TableHeaderCell>评测结果</TableHeaderCell>
          {showScore && <TableHeaderCell>分数</TableHeaderCell>}
          {showPerformance && <><TableHeaderCell>耗时</TableHeaderCell><TableHeaderCell>内存</TableHeaderCell></>}
          {showCodeLength && <TableHeaderCell>代码长度</TableHeaderCell>}
          <TableHeaderCell>语言</TableHeaderCell>
          <TableHeaderCell>提交时间</TableHeaderCell>
        </TableRow></TableHead>
        <TableBody>
          {!rows.length ? <TableRow><TableCell colSpan={columnCount} className={styles.emptyCell}>{emptyMessage}</TableCell></TableRow> : rows.map(row => <TableRow key={row.id}>
            <TableCell><Button variant="ghost" onClick={() => onOpen(row.id)} disabled={row.canViewDetail === false}>#{row.id}</Button></TableCell>
            {showProblem && <TableCell>
              <span className={styles.problemIdentity}><strong>{row.problemLabel || '-'}</strong>{row.problemTitle && <small>{row.problemTitle}</small>}{row.stageLabel && <small>{row.stageLabel}</small>}</span>
            </TableCell>}
            {showUser && <TableCell>{row.user && <span className={styles.userIdentity}>
              <UserAvatar avatar={row.user.avatar} username={row.user.username} name={row.user.displayName} size="xs" decorative />
              <span><strong>{row.user.displayName}</strong><small>@{row.user.username}</small></span>
            </span>}</TableCell>}
            <TableCell><span className={styles.resultText} data-tone={row.resultTone || 'neutral'}>{row.resultLabel}</span>{row.counted && <small className={styles.counted}>计入当前成绩</small>}</TableCell>
            {showScore && <TableCell>{row.score ?? '-'}</TableCell>}
            {showPerformance && <><TableCell>{row.timeUsed == null ? '-' : `${row.timeUsed} ms`}</TableCell><TableCell>{row.memoryUsed == null ? '-' : `${(row.memoryUsed / 1024).toFixed(2)} MB`}</TableCell></>}
            {showCodeLength && <TableCell>{row.codeLength ?? '-'}</TableCell>}
            <TableCell>{onOpenLanguage && row.canViewDetail !== false
              ? <Button variant="ghost" onClick={() => onOpenLanguage(row.id)}>{row.languageLabel}</Button>
              : row.languageLabel}</TableCell>
            <TableCell>{new Date(row.createdAt).toLocaleString('zh-CN')}</TableCell>
          </TableRow>)}
        </TableBody>
      </TableRoot>
    </div>
    {pageCount > 1 && <div className={styles.pager}>
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>上一页</Button>
      <span>{page} / {pageCount}</span>
      <Button variant="secondary" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>下一页</Button>
    </div>}
  </div>
}
