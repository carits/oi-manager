'use client'

import type { CSSProperties, ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRoot,
  TableRow,
} from '@/components/ui/TablePrimitives'
import { UserIdentityLink } from '@/features/user-profile'
import { JudgeResultBadge } from '@/components/ui/JudgeResultBadge'
import type { StatusBadgeVariant } from '@/components/ui/StatusBadge'
import { submissionColumns, submissionTime } from './submissionLayout'
import styles from './ActivityContent.module.css'

export type ActivitySubmissionRow = {
  id: string | number
  problemId?: string | number | null
  problemLabel?: string | null
  problemTitle?: string | null
  stageLabel?: string | null
  user?: { id: string | number; displayName: string; username: string; avatar?: string | null } | null
  resultLabel: string
  result?: string | null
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

const resultToneVariant: Record<NonNullable<ActivitySubmissionRow['resultTone']>, StatusBadgeVariant> = {
  success: 'success', danger: 'error', warning: 'warning', neutral: 'neutral', pending: 'pending',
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
  showCounted = true,
  onOpen,
  onOpenProblem,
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
  /** Whether to repeat the score-accounting label below the result badge. */
  showCounted?: boolean
  onOpen: (id: string | number) => void
  onOpenProblem?: (id: string | number) => void
  onOpenLanguage?: (id: string | number) => void
  page: number
  pageCount: number
  onPageChange: (page: number) => void
}) {
  const columns = submissionColumns({ showProblem, showUser, showScore, showPerformance, showCodeLength })
  const columnCount = columns.length
  const tableStyle = { '--submission-min-width': `${columns.reduce((sum, column) => sum + column.width, 0)}px` } as CSSProperties
  return <div className={styles.submissionSurface}>
    {filters}
    <div className={styles.submissionScroll}>
      <TableRoot className={`${styles.submissionTable} ${loading ? styles.loading : ''} `} style={tableStyle} aria-label="活动评测记录" aria-busy={loading}>
        <colgroup>{columns.map(column => <col key={column.key} width={column.width} />)}</colgroup>
        <TableHead><TableRow>{columns.map(column => <TableHeaderCell key={column.key} scope="col">{column.label}</TableHeaderCell>)}</TableRow></TableHead>
        <TableBody>
          {!rows.length ? <TableRow><TableCell colSpan={columnCount} className={styles.emptyCell}><span className={styles.submissionEmpty}>{emptyMessage}</span></TableCell></TableRow> : rows.map(row => {
            const canOpen = row.canViewDetail !== false
            const openDetail = () => { if (canOpen) onOpen(row.id) }
            return <TableRow
              key={row.id}
              className={canOpen ? styles.submissionRow : undefined}
              tabIndex={canOpen ? 0 : undefined}
              role={canOpen ? 'button' : undefined}
              aria-label={canOpen ? `查看评测详情 #${row.id}` : undefined}
              onClick={event => {
                if (!canOpen || (event.target as HTMLElement).closest('button,a')) return
                openDetail()
              }}
              onKeyDown={event => {
                if (canOpen && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  openDetail()
                }
              }}
            >
            <TableCell><Button variant="ghost" className={styles.submissionIdButton} aria-label={`查看评测详情 #${row.id}`} onClick={openDetail} disabled={!canOpen}>#{row.id}</Button></TableCell>
            {showProblem && <TableCell>
              <span className={styles.problemIdentity}>
                {onOpenProblem && row.problemId != null
                  ? <Button variant="ghost" className={styles.problemLink} title={[row.problemLabel, row.problemTitle].filter(Boolean).join(' - ')} aria-label={`查看题目 ${row.problemLabel || row.problemTitle || ''}`} onClick={() => onOpenProblem(row.problemId!)}>{[row.problemLabel, row.problemTitle].filter(Boolean).join(' - ') || '-'}</Button>
                  : <strong title={[row.problemLabel, row.problemTitle].filter(Boolean).join(' - ')}>{[row.problemLabel, row.problemTitle].filter(Boolean).join(' - ') || '-'}</strong>}
                {row.stageLabel && <small title={row.stageLabel}>{row.stageLabel}</small>}
              </span>
            </TableCell>}
            {showUser && <TableCell>{row.user && <span className={styles.userIdentity}>
              <UserIdentityLink id={row.user.id} name={row.user.displayName} username={row.user.username} avatar={row.user.avatar} avatarOnly size={32} className={styles.submissionAvatar} />
              <span className={styles.userText}>
                <UserIdentityLink id={row.user.id} name={row.user.displayName} username={row.user.username} className={styles.submissionUserLink} />
                <small title={row.user.username}>{row.user.username}</small>
              </span>
            </span>}</TableCell>}
            <TableCell><JudgeResultBadge result={row.result || row.resultLabel} label={row.resultLabel} variant={row.resultTone ? resultToneVariant[row.resultTone] : undefined} />{showCounted && row.counted && <small className={styles.counted}>计入当前成绩</small>}</TableCell>
            {showScore && <TableCell className={`${styles.numericCell} ${styles.scoreCell}`}>{row.score ?? '-'}</TableCell>}
            {showPerformance && <><TableCell className={styles.numericCell}>{row.timeUsed == null ? '-' : `${row.timeUsed} ms`}</TableCell><TableCell className={styles.numericCell}>{row.memoryUsed == null ? '-' : `${(row.memoryUsed / 1024).toFixed(2)} MB`}</TableCell></>}
            {showCodeLength && <TableCell className={styles.numericCell}>{row.codeLength == null ? '-' : `${row.codeLength} B`}</TableCell>}
            <TableCell className={styles.languageCell}>{onOpenLanguage && row.canViewDetail !== false
              ? <Button variant="ghost" className={styles.languageButton} onClick={() => onOpenLanguage(row.id)}>{row.languageLabel}</Button>
              : row.languageLabel}</TableCell>
            <TableCell className={styles.timeCell}>{submissionTime(row.createdAt)}</TableCell>
          </TableRow>
          })}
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
