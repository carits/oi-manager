'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/FormControls'
import {
  ActivityRankTable,
  type ActivityRankCell,
  type ActivityRankProblem,
  type ActivityRankRow,
} from '@/features/activity-content'
import styles from '../ContestWorkspace.module.css'

interface RankProblem {
  id: string
  alias?: string | null
  orderIndex?: number
  points?: number
}

interface RankProblemResult {
  solved?: boolean
  attempts?: number
  submitted?: boolean
  acceptedAtMinutes?: number | null
  isFirstAccepted?: boolean
  score?: number
}

interface RankingRow {
  userId: string
  userType?: string
  name?: string
  username?: string
  avatar?: string | null
  rank?: number
  totalScore?: number
  solvedCount?: number
  totalPenalty?: number
  problems: Record<string, RankProblemResult>
  ratingChanges?: RankingRatingChange[]
}

interface RankingRatingChange {
  scope: string
  track: string
  organizationName?: string | null
  ratingBefore: number
  ratingAfter: number
  appliedDelta: number
}

function ratingChangeLabel(change: RankingRatingChange) {
  return change.scope === 'ORGANIZATION'
    ? `${change.organizationName || '学校'} ${change.track}`
    : `全局 ${change.track}`
}

interface ContestRankingData {
  hidden?: boolean
  format?: 'oi' | 'ioi' | 'icpc'
  ranking?: RankingRow[]
  problems?: RankProblem[]
}

interface ContestRankTableProps {
  rankingData: ContestRankingData | null
  currentUserId?: string
  canViewOtherSubmissions?: boolean
  onOpenSubmissions?: (context: RankingSubmissionContext) => void
}

export interface RankingSubmissionContext {
  userId: string
  userName?: string
  username?: string
  contestProblemId: string
  problemAlias: string
}

function rankCell(format: 'oi' | 'ioi' | 'icpc', problem: RankProblem, value?: RankProblemResult): ActivityRankCell {
  if (format === 'icpc') {
    const attempts = value?.attempts || 0
    if (!attempts) return { problemId: problem.id, primary: '', tone: 'empty', description: '未提交' }
    if (!value?.solved) {
      return {
        problemId: problem.id,
        primary: `-${attempts}`,
        tone: 'failed',
        description: `未通过 · ${attempts} 次错误提交`,
      }
    }
    const minute = Number.isFinite(value.acceptedAtMinutes) ? Math.max(0, Math.floor(value.acceptedAtMinutes as number)) : '?'
    return {
      problemId: problem.id,
      primary: `${attempts}/${minute}`,
      tone: value.isFirstAccepted ? 'first' : 'full',
      description: `${value.isFirstAccepted ? '首个通过 · ' : '已通过 · '}第 ${attempts} 次提交 · 第 ${minute} 分钟通过`,
    }
  }
  const score = Number(value?.score || 0)
  const max = problem.points ?? 100
  return {
    problemId: problem.id,
    primary: value?.submitted || score > 0 ? String(score) : '',
    secondary: value?.submitted || score > 0 ? `/ ${max}` : null,
    tone: score >= max ? 'full' : score > 0 ? 'partial' : value?.submitted ? 'failed' : 'empty',
    description: value?.submitted || score > 0 ? `${score} / ${max} 分` : '未提交',
  }
}

export function ContestRankTable({
  rankingData,
  currentUserId,
  canViewOtherSubmissions = false,
  onOpenSubmissions,
}: ContestRankTableProps) {
  const [query, setQuery] = useState('')
  if (!rankingData) return <div className={styles.surface}><div className={styles.locked}>排名正在准备</div></div>
  if (rankingData.hidden) return <div className={styles.surface}><div className={styles.locked}><strong>排名暂不可见</strong><span>OI 赛制比赛结束后公布排名</span></div></div>

  const ranking = rankingData.ranking || []
  const problems = rankingData.problems || []
  const format = rankingData.format || 'icpc'
  const visible = ranking.filter(row => {
    const value = `${row.name || ''} ${row.username || ''}`.toLocaleLowerCase('zh-CN')
    return !query || value.includes(query.toLocaleLowerCase('zh-CN'))
  })
  const currentRank = currentUserId
    ? ranking.find(row => row.userId === currentUserId)?.rank || ranking.findIndex(row => row.userId === currentUserId) + 1
    : 0
  const rankProblems: ActivityRankProblem[] = problems.map(problem => ({
    id: problem.id,
    orderIndex: problem.orderIndex ?? 0,
    alias: problem.alias,
    title: problem.alias || '比赛题目',
    secondary: format === 'icpc' ? null : `${problem.points ?? 100} 分`,
  }))
  const rows: ActivityRankRow[] = visible.map((row, index) => ({
    id: row.userId,
    rank: row.rank || ranking.indexOf(row) + 1,
    user: {
      id: row.userId,
      displayName: row.name || row.username || '参赛者',
      username: row.username || row.name || '',
      avatar: row.avatar,
      userType: row.userType,
    },
    summaries: format === 'icpc'
      ? [String(row.solvedCount || 0), String(row.totalPenalty || 0)]
      : [String(row.totalScore || 0)],
    details: row.ratingChanges?.map(change =>
      `${ratingChangeLabel(change)}：${change.ratingBefore} → ${change.ratingAfter}（${change.appliedDelta >= 0 ? '+' : ''}${change.appliedDelta}）`,
    ),
    current: row.userId === currentUserId,
    cells: problems.map(problem => {
      const result = row.problems[problem.id]
      return {
        ...rankCell(format, problem, result),
        clickable: Boolean(onOpenSubmissions && result?.submitted && (canViewOtherSubmissions || row.userId === currentUserId)),
      }
    }),
  }))

  return <div className={styles.surface}>
    <div className={styles.rankIntro}>
      <div><strong>实时排名</strong></div>
      <div className={styles.rankSummary}><span><strong>{ranking.length}</strong> 人参赛</span><span>·</span><span><strong>{problems.length}</strong> 道题</span>{currentRank > 0 && <><span>·</span><span>我的排名 <strong>{currentRank}</strong></span></>}</div>
    </div>
    <div className={styles.rankToolbar}>
      <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索姓名或用户名" aria-label="搜索参赛者" />
    </div>
    <ActivityRankTable
      caption="比赛排名"
      summaryHeaders={format === 'icpc' ? ['通过', '罚时'] : ['总分']}
      problems={rankProblems}
      rows={rows}
      onOpenCell={(row, problem) => onOpenSubmissions?.({
        userId: String(row.user.id),
        userName: row.user.displayName,
        username: row.user.username,
        contestProblemId: String(problem.id),
        problemAlias: problem.alias || problem.title,
      })}
    />
  </div>
}
