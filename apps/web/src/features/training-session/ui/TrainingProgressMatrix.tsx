'use client'

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { TableBody, TableCaption, TableCell, TableHead, TableHeaderCell, TableRoot, TableRow } from '@/components/ui/TablePrimitives'
import { UserAvatar } from '@/components/user/UserAvatar'
import { judgeResultLabel } from '@/lib/judge-constants'
import { getTrainingPeerProgress } from '../api/trainingSessionApi'
import styles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Entry = Ranking['entries'][number]
type Problem = Ranking['problems'][number]
type Cell = Entry['cells'][number]

function problemLabel(index: number) {
  let value = index + 1
  let label = ''
  while (value > 0) {
    value--
    label = String.fromCharCode(65 + value % 26) + label
    value = Math.floor(value / 26)
  }
  return label
}

function primaryText(format: Ranking['format'], cell: Cell) {
  if (cell.state === 'NO_SUBMISSION') return '未提交'
  if (cell.state === 'JUDGING') return '评测中'
  if (format === 'ACM') {
    if (cell.state === 'FULL') return '已通过'
    return judgeResultLabel(cell.countedResult || cell.latestResult || 'unknown')
  }
  return `${cell.score ?? 0} 分`
}

function latestText(cell: Cell) {
  if (!cell.latestStatus) return ''
  if (cell.latestStatus !== 'FINALIZED') return '最新：评测中'
  if (!cell.latestResult || cell.latestResult === cell.countedResult) return ''
  return `最新：${judgeResultLabel(cell.latestResult)}`
}

export function TrainingProgressMatrix({
  ranking,
  manager,
  onOpenCell,
  onSelectProblem,
}: {
  ranking: Ranking
  manager: boolean
  onOpenCell: (entry: Entry, problem: Problem) => void
  onSelectProblem: (problem: Problem) => void
}) {
  const [selectedStudent, setSelectedStudent] = useState<Entry>()
  const [selectedProblem, setSelectedProblem] = useState<Problem>()

  return <>
    <div className={styles.matrixScroller} data-testid="training-progress-matrix">
      <TableRoot className={styles.progressMatrix}>
        <TableCaption className="sr-only">{ranking.groupName}逐人逐题排名与进度</TableCaption>
        <TableHead>
          <TableRow>
            <TableHeaderCell className={styles.stickyRank}>排名</TableHeaderCell>
            <TableHeaderCell className={styles.stickyStudent}>学生</TableHeaderCell>
            <TableHeaderCell>{ranking.format === 'ACM' ? '通过' : '总分'}</TableHeaderCell>
            <TableHeaderCell>{ranking.format === 'ACM' ? '罚时' : '满分题'}</TableHeaderCell>
            {ranking.problems.map(problem => <TableHeaderCell key={problem.sessionProblemId}>
              <Button variant="ghost" className={styles.problemHeaderButton} onClick={() => setSelectedProblem(problem)}>
                <strong>{problemLabel(problem.orderIndex)}</strong>
                <span>{problem.alias || problem.title}</span>
                <small>本阶段 {problem.stageSubmittedCount}/{ranking.entries.length} 人提交</small>
              </Button>
            </TableHeaderCell>)}
          </TableRow>
        </TableHead>
        <TableBody>
          {ranking.entries.map(entry => <TableRow key={entry.user.id}>
            <TableCell className={styles.stickyRank}>{entry.rank}</TableCell>
            <TableCell className={styles.stickyStudent}>
              <Button variant="ghost" className={styles.studentButton} disabled={!manager} onClick={() => setSelectedStudent(entry)}>
                <UserAvatar avatar={entry.user.avatar} username={entry.user.username} name={entry.user.displayName} size="sm" decorative />
                <span><strong>{entry.user.displayName}</strong><small>@{entry.user.username}</small></span>
              </Button>
            </TableCell>
            <TableCell className={styles.matrixTotal}>{ranking.format === 'ACM' ? `${entry.completed} / ${entry.total}` : `${entry.score || 0}`}</TableCell>
            <TableCell>{ranking.format === 'ACM' ? `${entry.penaltyMinutes || 0} 分钟` : `${entry.completed} / ${entry.total}`}</TableCell>
            {ranking.problems.map(problem => {
              const cell = entry.cells.find(item => item.sessionProblemId === problem.sessionProblemId)!
              return <TableCell key={problem.sessionProblemId} data-state={cell.state}>
                <Button variant="ghost" className={styles.matrixCellButton} disabled={!manager} onClick={() => onOpenCell(entry, problem)}>
                  <strong>{primaryText(ranking.format, cell)}</strong>
                  <small>{cell.carriedFromPreviousStage ? `计分沿用此前提交 · 本阶段提交：${cell.stageSubmissionCount} 次` : `本阶段提交：${cell.stageSubmissionCount} 次`}</small>
                  {latestText(cell) && <small>{latestText(cell)}</small>}
                </Button>
              </TableCell>
            })}
          </TableRow>)}
        </TableBody>
      </TableRoot>
    </div>

    <DetailDialog
      isOpen={Boolean(selectedStudent)}
      onClose={() => setSelectedStudent(undefined)}
      title={selectedStudent ? `${selectedStudent.user.displayName}的逐题情况` : '学生逐题情况'}
      description={`${ranking.stageName} · ${ranking.groupName} · ${ranking.format}`}
      size="lg"
    >
      {selectedStudent && <div className={styles.studentProblemList}>
        {ranking.problems.map(problem => {
          const cell = selectedStudent.cells.find(item => item.sessionProblemId === problem.sessionProblemId)!
          return <Button variant="ghost" key={problem.sessionProblemId} onClick={() => {
            setSelectedStudent(undefined)
            onOpenCell(selectedStudent, problem)
          }}>
            <span><strong>{problemLabel(problem.orderIndex)} · {problem.alias || problem.title}</strong><small>{cell.carriedFromPreviousStage ? `计分沿用此前提交 · 本阶段提交 ${cell.stageSubmissionCount} 次` : `本阶段提交 ${cell.stageSubmissionCount} 次`}</small></span>
            <span>{primaryText(ranking.format, cell)} <ChevronRight size={16} /></span>
          </Button>
        })}
      </div>}
    </DetailDialog>

    <DetailDialog
      isOpen={Boolean(selectedProblem)}
      onClose={() => setSelectedProblem(undefined)}
      title={selectedProblem ? `${problemLabel(selectedProblem.orderIndex)} · ${selectedProblem.alias || selectedProblem.title}` : '题目统计'}
      description={selectedProblem ? `本阶段已提交 ${selectedProblem.stageSubmittedCount} / ${ranking.entries.length} 人 · 未提交 ${selectedProblem.stageNotSubmittedCount} 人 · 当前计分满分 ${selectedProblem.currentFullCount} 人` : undefined}
      size="lg"
      footer={selectedProblem ? <Button onClick={() => {
        const problem = selectedProblem
        setSelectedProblem(undefined)
        onSelectProblem(problem)
      }}>查看完整题目</Button> : undefined}
    >
      {selectedProblem && <div className={styles.problemStats}>
        <dl>
          <div><dt>本阶段已提交</dt><dd>{selectedProblem.stageSubmittedCount} / {ranking.entries.length} 人</dd></div>
          <div><dt>本阶段未提交</dt><dd>{selectedProblem.stageNotSubmittedCount} 人</dd></div>
          <div><dt>当前计分满分</dt><dd>{selectedProblem.currentFullCount} 人</dd></div>
        </dl>
        <details>
          <summary>查看本阶段未提交名单（{selectedProblem.noSubmissionUsers.length} 人）</summary>
          {!selectedProblem.noSubmissionUsers.length ? <p>本组学生均已在本阶段提交。</p> : <ul>{selectedProblem.noSubmissionUsers.map(user => <li key={user.id}>
            <UserAvatar avatar={user.avatar} username={user.username} name={user.displayName} size="xs" decorative />
            <span>{user.displayName} <small>@{user.username}</small></span>
          </li>)}</ul>}
        </details>
      </div>}
    </DetailDialog>
  </>
}
