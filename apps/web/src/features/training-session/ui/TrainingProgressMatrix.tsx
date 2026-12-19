'use client'

import { useMemo } from 'react'
import { EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/FormControls'
import {
  ActivityRankPanel,
  ActivityRankTable,
  type ActivityRankCell,
  type ActivityRankProblem,
  type ActivityRankRow,
} from '@/features/activity-content'
import { judgeResultLabel } from '@/lib/judge-constants'
import { getTrainingPeerProgress } from '../api/trainingSessionApi'
import styles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Entry = Ranking['entries'][number]
type Problem = Ranking['problems'][number]
type Cell = Entry['cells'][number]

function cellPresentation(format: Ranking['format'], cell: Cell): ActivityRankCell {
  if (cell.state === 'NO_SUBMISSION') {
    return {
      problemId: cell.sessionProblemId,
      primary: '',
      tone: 'empty',
      description: '未提交',
      clickable: false,
    }
  }
  if (cell.state === 'JUDGING') {
    return {
      problemId: cell.sessionProblemId,
      primary: '评测中',
      tone: 'pending',
      description: '评测中',
      clickable: cell.totalSubmissionCount > 0,
    }
  }
  if (format === 'ACM') {
    if (cell.state === 'FULL') {
      const attempts = cell.attempts && cell.attempts > 0 ? cell.attempts : Math.max(1, cell.totalSubmissionCount)
      const minute = typeof cell.acceptedAtMinutes === 'number' && Number.isFinite(cell.acceptedAtMinutes)
        ? Math.max(0, Math.floor(cell.acceptedAtMinutes))
        : '?'
      return {
        problemId: cell.sessionProblemId,
        primary: `${attempts}/${minute}`,
        tone: cell.isFirstAccepted ? 'first' : 'full',
        description: `${cell.isFirstAccepted ? '首个通过 · ' : '已通过 · '}第 ${attempts} 次提交 · 第 ${minute} 分钟通过`,
        clickable: cell.totalSubmissionCount > 0,
      }
    }
    const attempts = cell.attempts ?? 0
    return {
      problemId: cell.sessionProblemId,
      primary: attempts > 0 ? `-${attempts}` : judgeResultLabel(cell.countedResult || cell.latestResult || 'unknown'),
      tone: 'failed',
      description: attempts > 0
        ? `未通过 · ${attempts} 次错误提交`
        : judgeResultLabel(cell.countedResult || cell.latestResult || 'unknown'),
      clickable: cell.totalSubmissionCount > 0,
    }
  }
  const score = cell.score ?? 0
  return {
    problemId: cell.sessionProblemId,
    primary: `${score}`,
    secondary: '/ 100',
    tertiary: null,
    tone: cell.state === 'FULL'
      ? 'full'
      : cell.state === 'PARTIAL'
        ? 'partial'
        : 'failed',
    description: `${score} / 100 分`,
    clickable: cell.totalSubmissionCount > 0,
  }
}

export function TrainingProgressMatrix({
  ranking,
  manager,
  currentUserId,
  onOpenCell,
  onSelectProblem,
  onSearch,
  onPageChange,
  query,
}: {
  sessionId: string
  ranking: Ranking
  manager: boolean
  currentUserId?: string | number
  onOpenCell: (entry: Entry, problem: Problem) => void
  onSelectProblem: (problem: Problem) => void
  onSearch: (keyword: string) => void
  onPageChange: (page: number) => void
  query?: string
}) {
  const searchQuery = query || ''
  const entryById = useMemo(() => new Map(ranking.entries.map(entry => [entry.user.id, entry])), [ranking.entries])
  const problemById = useMemo(() => new Map(ranking.problems.map(problem => [problem.sessionProblemId, problem])), [ranking.problems])

  if (ranking.hidden) {
    return (
      <section className={styles.rankingHiddenCard} aria-label="训练排名">
        <EmptyState
          icon={<EyeOff size={32} />}
          title="OI 赛制暂不公开排名"
          description={ranking.hiddenMessage || 'OI 赛制阶段进行中不公开排名与成绩，阶段结束后可查看。'}
        />
      </section>
    )
  }

  const rankProblems: ActivityRankProblem[] = ranking.problems.map(problem => ({
    id: problem.sessionProblemId,
    orderIndex: problem.orderIndex,
    alias: problem.alias,
    title: problem.alias || problem.title,
    secondary: ranking.format === 'ACM' ? String(problem.currentFullCount) : '100 分',
  }))
  const rows: ActivityRankRow[] = ranking.entries.map(entry => ({
    id: entry.user.id,
    rank: entry.rank,
    user: entry.user,
    summaries: ranking.format === 'ACM'
      ? [String(entry.completed || 0), String(entry.penaltyMinutes || 0)]
      : [String(entry.score || 0)],
    current: entry.user.id === currentUserId,
    cells: entry.cells.map(cell => {
      const presentation = cellPresentation(ranking.format, cell)
      return {
        ...presentation,
        clickable: Boolean(presentation.clickable && (manager || entry.user.id === currentUserId)),
      }
    }),
  }))

  return (
    <ActivityRankPanel
      participantCount={ranking.total}
      problemCount={ranking.problems.length}
      currentRank={ranking.currentUserRank || undefined}
      toolbar={<>
        <Input
          value={searchQuery}
          onChange={event => onSearch(event.target.value)}
          placeholder="搜索姓名或用户名"
          aria-label="搜索参赛者"
        />
        {ranking.pageCount > 1 && <>
          <span>第 {ranking.page} / {ranking.pageCount} 页</span>
          <Button variant="secondary" disabled={ranking.page <= 1} onClick={() => onPageChange(ranking.page - 1)}>上一页</Button>
          <Button variant="secondary" disabled={ranking.page >= ranking.pageCount} onClick={() => onPageChange(ranking.page + 1)}>下一页</Button>
        </>}
      </>}
    >
      <ActivityRankTable
        caption="训练排名"
        summaryHeaders={ranking.format === 'ACM' ? ['通过', '罚时'] : ['总分']}
        problems={rankProblems}
        rows={rows}
        onOpenProblem={problem => {
          const sourceProblem = problemById.get(String(problem.id))
          if (sourceProblem) onSelectProblem(sourceProblem)
        }}
        onOpenCell={(row, problem) => {
          const entry = entryById.get(String(row.id))
          const sourceProblem = problemById.get(String(problem.id))
          if (entry && sourceProblem) onOpenCell(entry, sourceProblem)
        }}
      />
    </ActivityRankPanel>
  )
}
