'use client'

import { useEffect, useMemo, useState } from 'react'
import { EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { DetailDialog } from '@/components/ui/Dialogs'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { UserIdentityLink } from '@/features/user-profile'
import {
  ActivityRankPanel,
  ActivityRankTable,
  type ActivityRankCell,
  type ActivityRankProblem,
  type ActivityRankRow,
} from '@/features/activity-content'
import { judgeResultLabel } from '@/lib/judge-constants'
import { publicErrorMessage } from '@/lib/humanErrors'
import {
  getTrainingPeerProgress,
  getTrainingProblemNonSubmitters,
} from '../api/trainingSessionApi'
import styles from './TrainingClassroom.module.css'

type Ranking = Awaited<ReturnType<typeof getTrainingPeerProgress>>
type Entry = Ranking['entries'][number]
type Problem = Ranking['problems'][number]
type Cell = Entry['cells'][number]

function cellPresentation(format: Ranking['format'], cell: Cell): ActivityRankCell {
  const primary = cell.state === 'NO_SUBMISSION'
    ? ''
    : cell.state === 'JUDGING'
      ? '评测中'
      : format === 'ACM'
        ? cell.state === 'FULL'
          ? '已通过'
          : judgeResultLabel(cell.countedResult || cell.latestResult || 'unknown')
        : `${cell.score ?? 0}`
  return {
    problemId: cell.sessionProblemId,
    primary,
    // 评测中的主状态已经直接显示“评测中”；不要再重复渲染一条次级状态。
    tertiary: null,
    tone: cell.state === 'NO_SUBMISSION'
      ? 'empty'
      : cell.state === 'JUDGING'
        ? 'pending'
        : cell.state === 'FULL'
          ? 'full'
          : cell.state === 'PARTIAL'
            ? 'partial'
            : 'failed',
    clickable: true,
  }
}

export function TrainingProgressMatrix({
  sessionId,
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
  const [selectedStudentId, setSelectedStudentId] = useState<string | number>('')
  const [selectedProblemId, setSelectedProblemId] = useState<string | number>('')
  const [nonSubmitters, setNonSubmitters] = useState<Awaited<ReturnType<typeof getTrainingProblemNonSubmitters>>>()
  const [nonSubmitterError, setNonSubmitterError] = useState('')
  const [nonSubmitterPage, setNonSubmitterPage] = useState(1)
  const [nonSubmitterReload, setNonSubmitterReload] = useState(0)

  const entryById = useMemo(() => new Map(ranking.entries.map(entry => [entry.user.id, entry])), [ranking.entries])
  const problemById = useMemo(() => new Map(ranking.problems.map(problem => [problem.sessionProblemId, problem])), [ranking.problems])
  const rankProblems: ActivityRankProblem[] = ranking.problems.map(problem => ({
    id: problem.sessionProblemId,
    orderIndex: problem.orderIndex,
    alias: problem.alias,
    title: problem.title,
  }))
  const rows: ActivityRankRow[] = ranking.entries.map(entry => ({
    id: entry.user.id,
    rank: entry.rank,
    user: entry.user,
    summaries: ranking.format === 'ACM'
      ? [`${entry.completed} / ${entry.total}`, `${entry.penaltyMinutes || 0} 分钟`]
      : [String(entry.score || 0), `${entry.completed} / ${entry.total}`],
    current: entry.user.id === currentUserId,
    cells: entry.cells.map(cell => ({
      ...cellPresentation(ranking.format, cell),
      clickable: manager || entry.user.id === currentUserId,
    })),
  }))

  useEffect(() => {
    const problem = problemById.get(String(selectedProblemId))
    if (!problem || !manager) {
      setNonSubmitters(undefined)
      setNonSubmitterError('')
      return
    }
    let current = true
    setNonSubmitters(undefined)
    setNonSubmitterError('')
    void getTrainingProblemNonSubmitters(sessionId, {
      stageId: ranking.stageId,
      groupId: ranking.groupId,
      sessionProblemId: problem.sessionProblemId,
      page: nonSubmitterPage,
      pageSize: 50,
    }).then(value => {
      if (current) setNonSubmitters(value)
    }).catch(error => {
      if (current) setNonSubmitterError(publicErrorMessage(error, '未提交名单加载失败'))
    })
    return () => { current = false }
  }, [manager, nonSubmitterPage, nonSubmitterReload, problemById, ranking.groupId, ranking.stageId, selectedProblemId, sessionId])

  const selectedStudent = entryById.get(String(selectedStudentId))
  const selectedProblem = problemById.get(String(selectedProblemId))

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

  return <>
    <ActivityRankPanel
      participantCount={ranking.total}
      problemCount={ranking.problems.length}
      title="训练进度"
      showSummary={false}
      toolbar={<>
      <Input
        value={searchQuery}
        onChange={event => {
          const value = event.target.value
          onSearch(value)
        }}
        placeholder="搜索姓名或用户名"
        aria-label="搜索学生"
      />
      <span>{ranking.matchedCount} 人 · 第 {ranking.page} / {Math.max(1, ranking.pageCount)} 页</span>
      <Button variant="secondary" disabled={ranking.page <= 1} onClick={() => onPageChange(ranking.page - 1)}>上一页</Button>
      <Button variant="secondary" disabled={ranking.page >= ranking.pageCount} onClick={() => onPageChange(ranking.page + 1)}>下一页</Button>
      </>}
    >
      <ActivityRankTable
      caption={`${ranking.groupName}逐人逐题训练进度`}
      summaryHeaders={ranking.format === 'ACM' ? ['通过', '罚时'] : ['总分', '满分题']}
      problems={rankProblems}
      rows={rows}
      participantLabel="学生"
      canOpenUser={manager}
      onOpenUser={row => setSelectedStudentId(row.id)}
      onOpenProblem={problem => {
        setNonSubmitterPage(1)
        setSelectedProblemId(problem.id)
      }}
      onOpenCell={(row, problem) => {
        const entry = entryById.get(String(row.id))
        const sourceProblem = problemById.get(String(problem.id))
        if (entry && sourceProblem) onOpenCell(entry, sourceProblem)
      }}
      />
    </ActivityRankPanel>

    <DetailDialog
      isOpen={Boolean(selectedStudent)}
      onClose={() => setSelectedStudentId('')}
      title={selectedStudent ? `${selectedStudent.user.displayName}的逐题情况` : '学生逐题情况'}
      description={`${ranking.stageName} · ${ranking.groupName} · ${ranking.format}`}
      size="lg"
      footer={selectedStudent ? <UserIdentityLink id={selectedStudent.user.id} userType="student" name="查看个人主页" openInNewTab /> : undefined}
    >
      {selectedStudent && <div className={styles.studentProblemList}>
        {ranking.problems.map(problem => {
          const cell = selectedStudent.cells.find(item => item.sessionProblemId === problem.sessionProblemId)!
          const presentation = cellPresentation(ranking.format, cell)
          return <Button variant="ghost" key={problem.sessionProblemId} onClick={() => {
            setSelectedStudentId('')
            onOpenCell(selectedStudent, problem)
          }}>
            <span><strong>{problem.alias || problem.title}</strong></span>
            <span>{presentation.primary}</span>
          </Button>
        })}
      </div>}
    </DetailDialog>

    <DetailDialog
      isOpen={Boolean(selectedProblem)}
      onClose={() => setSelectedProblemId('')}
      title={selectedProblem ? selectedProblem.alias || selectedProblem.title : '题目统计'}
      description={selectedProblem ? `本阶段提交 ${selectedProblem.stageSubmittedCount} / ${ranking.total} 人 · 未提交 ${selectedProblem.stageNotSubmittedCount} 人` : undefined}
      size="lg"
      footer={selectedProblem ? <Button onClick={() => {
        const problem = selectedProblem
        setSelectedProblemId('')
        onSelectProblem(problem)
      }}>查看完整题目</Button> : undefined}
    >
      {selectedProblem && <>
        {nonSubmitterError && <LoadError compact message={nonSubmitterError} onRetry={() => {
          setNonSubmitterError('')
          setNonSubmitters(undefined)
          setNonSubmitterReload(value => value + 1)
        }} />}
        {!manager ? <p className={styles.muted}>未提交名单仅训练管理者可见。</p> : !nonSubmitters
          ? <p className={styles.muted}>正在加载未提交名单…</p>
          : !nonSubmitters.users.length
            ? <p className={styles.muted}>本组学生均已在本阶段提交。</p>
            : <div className={styles.noSubmitterList}>
              {nonSubmitters.users.map(user => <div key={user.id}>
                <UserIdentityLink id={user.id} userType="student" name={user.displayName} username={user.username} avatar={user.avatar} avatarOnly size={28} openInNewTab />
                <UserIdentityLink id={user.id} userType="student" name={user.displayName} username={user.username} showUsername openInNewTab />
              </div>)}
              <small>共 {nonSubmitters.total} 人未提交 · 第 {nonSubmitters.page} / {Math.max(1, nonSubmitters.pageCount)} 页</small>
              {nonSubmitters.pageCount > 1 && <div className={styles.noSubmitterPager}>
                <Button variant="secondary" disabled={nonSubmitters.page <= 1} onClick={() => setNonSubmitterPage(page => Math.max(1, page - 1))}>上一页</Button>
                <Button variant="secondary" disabled={nonSubmitters.page >= nonSubmitters.pageCount} onClick={() => setNonSubmitterPage(page => Math.min(nonSubmitters.pageCount, page + 1))}>下一页</Button>
              </div>}
            </div>}
      </>}
    </DetailDialog>
  </>
}
