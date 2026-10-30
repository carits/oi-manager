'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { TableRoot, TableHead, TableBody, TableRow, TableHeaderCell, TableCell } from '@/components/ui/TablePrimitives'
import { activityProblemLabel } from './model'
import styles from './ActivityContent.module.css'

export interface ActivityProblemListItem {
  id: string | number
  orderIndex: number
  title: string
  status?: ReactNode
  source?: ReactNode
}

export function ActivityProblemList({
  problems,
  onSelect,
  sourceVisible = true,
  emptyText = '暂无题目',
}: {
  problems: readonly ActivityProblemListItem[]
  onSelect?: (id: string | number) => void
  sourceVisible?: boolean
  emptyText?: string
}) {
  return (
    <div className={styles.surface}>
      <div className={styles.scroll}>
        <TableRoot className={`${styles.table} ${styles.problemListTable} ${sourceVisible ? styles.problemListWithSource : styles.problemListWithoutSource}`}>
          <TableHead>
            <TableRow>
              <TableHeaderCell className={styles.problemStatusColumn}>状态</TableHeaderCell>
              <TableHeaderCell className={styles.problemSequenceColumn}>序号</TableHeaderCell>
              {sourceVisible && <TableHeaderCell className={styles.problemSourceColumn}>来源</TableHeaderCell>}
              <TableHeaderCell>标题</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {problems.length === 0 && (
              <TableRow><TableCell colSpan={sourceVisible ? 4 : 3} className={styles.empty}>{emptyText}</TableCell></TableRow>
            )}
            {problems.map(problem => (
              <TableRow key={problem.id}>
                <TableCell className={styles.problemStatusColumn}>{problem.status || null}</TableCell>
                <TableCell className={styles.problemSequenceColumn}>
                  <span className={styles.problemCode}>{activityProblemLabel(problem.orderIndex)}</span>
                </TableCell>
                {sourceVisible && <TableCell className={styles.problemSourceColumn}>{problem.source || null}</TableCell>}
                <TableCell className={styles.problemTitleCell}>
                  {onSelect ? (
                    <Button
                      variant="ghost"
                      type="button"
                      className={styles.problemTitleButton}
                      onClick={() => onSelect(problem.id)}
                      title={problem.title}
                    >
                      {problem.title}
                    </Button>
                  ) : <span className={styles.problemTitleText}>{problem.title}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableRoot>
      </div>
    </div>
  )
}
