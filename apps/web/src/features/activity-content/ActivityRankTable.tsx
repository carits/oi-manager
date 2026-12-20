'use client'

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
import { UserIdentityLink } from '@/features/user-profile'
import { activityProblemLabel } from './model'
import styles from './ActivityContent.module.css'

export type ActivityRankProblem = {
  id: string | number
  orderIndex: number
  alias?: string | null
  title: string
  secondary?: string | null
}

export type ActivityRankCell = {
  problemId: string | number
  primary: string
  secondary?: string | null
  tertiary?: string | null
  tone: 'empty' | 'pending' | 'failed' | 'partial' | 'full' | 'first'
  clickable?: boolean
  description?: string
}

export type ActivityRankRow = {
  id: string | number
  rank: number
  user: { id: string | number; displayName: string; username: string; avatar?: string | null; userType?: string | null }
  summaries: string[]
  details?: string[]
  current?: boolean
  cells: ActivityRankCell[]
}

export function ActivityRankTable({
  caption,
  summaryHeaders,
  problems,
  rows,
  participantLabel = '参赛者',
  canOpenUser = false,
  onOpenUser,
  onOpenProblem,
  onOpenCell,
}: {
  caption: string
  summaryHeaders: string[]
  problems: ActivityRankProblem[]
  rows: ActivityRankRow[]
  participantLabel?: string
  canOpenUser?: boolean
  onOpenUser?: (row: ActivityRankRow) => void
  onOpenProblem?: (problem: ActivityRankProblem) => void
  onOpenCell?: (row: ActivityRankRow, problem: ActivityRankProblem, cell: ActivityRankCell) => void
}) {
  return <div className={styles.rankScroll} role="region" aria-label={`${caption}，可横向滚动`} tabIndex={0}>
    <TableRoot className={styles.rankTable}>
      <caption className="sr-only">{caption}</caption>
      <TableHead><TableRow>
        <TableHeaderCell className={styles.rankStickyPosition}>#</TableHeaderCell>
        <TableHeaderCell className={styles.rankStickyParticipant}>{participantLabel}</TableHeaderCell>
        {summaryHeaders.map(header => <TableHeaderCell key={header} className={styles.rankSummaryHeader}>{header}</TableHeaderCell>)}
        {problems.map(problem => <TableHeaderCell key={problem.id} className={styles.rankProblemHeaderCell}>
          <Button variant="ghost" className={styles.rankProblemHeader} onClick={() => onOpenProblem?.(problem)}>
            <strong>{activityProblemLabel(problem.orderIndex)}</strong>
            {problem.secondary && <small>{problem.secondary}</small>}
          </Button>
        </TableHeaderCell>)}
      </TableRow></TableHead>
      <TableBody>
        {rows.map(row => <TableRow key={row.id} className={row.current ? styles.rankCurrent : undefined}>
          <TableCell className={styles.rankStickyPosition} data-medal={row.rank <= 3 ? row.rank : undefined}>{row.rank}</TableCell>
          <TableCell className={styles.rankStickyParticipant}>
            {canOpenUser ? <Button variant="ghost" className={styles.rankUser} onClick={() => onOpenUser?.(row)}>
              <UserAvatar avatar={row.user.avatar} username={row.user.username} name={row.user.displayName} size="sm" decorative />
              <span>
                <strong>{row.user.displayName}</strong>
                <small>{row.user.username}</small>
                {row.details?.map(detail => <small key={detail}>{detail}</small>)}
              </span>
            </Button> : <span className={styles.rankUser}>
              <UserIdentityLink id={String(row.user.id)} userType={row.user.userType} name={row.user.displayName} username={row.user.username} avatar={row.user.avatar} avatarOnly size={32} />
              <span>
                <UserIdentityLink id={String(row.user.id)} userType={row.user.userType} name={row.user.displayName} username={row.user.username} currentSuffix={row.current ? '（我）' : ''} />
                <small>{row.user.username}</small>
                {row.details?.map(detail => <small key={detail}>{detail}</small>)}
              </span>
            </span>}
          </TableCell>
          {row.summaries.map((summary, index) => <TableCell key={index} className={styles.rankSummaryCell}>{summary}</TableCell>)}
          {problems.map(problem => {
            const cell = row.cells.find(item => item.problemId === problem.id) || {
              problemId: problem.id,
              primary: '',
              tone: 'empty' as const,
            }
            const content = <>
              <strong>{cell.primary}</strong>
              {cell.secondary && <small>{cell.secondary}</small>}
              {cell.tertiary && <small>{cell.tertiary}</small>}
            </>
            return <TableCell
              key={problem.id}
              className={styles.rankResultCell}
              data-tone={cell.tone}
              title={cell.description}
            >
              {cell.clickable
                ? <Button
                    variant="ghost"
                    className={styles.rankCellButton}
                    aria-label={cell.description}
                    onClick={() => onOpenCell?.(row, problem, cell)}
                  >{content}</Button>
                : <span className={styles.rankCellButton}>{content}</span>}
            </TableCell>
          })}
        </TableRow>)}
      </TableBody>
    </TableRoot>
  </div>
}
