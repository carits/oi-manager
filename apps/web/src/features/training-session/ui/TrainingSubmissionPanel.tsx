'use client'

import { useEffect, useMemo, useState } from 'react'
import { Input, Select } from '@/components/ui/FormControls'
import { LoadError } from '@/components/ui/LoadError'
import { SkeletonRegion } from '@/components/ui/AsyncRegion'
import {
  ActivitySubmissionTable,
  ActivitySubmissionFilters,
  activityProblemLabel,
  type ActivitySubmissionRow,
} from '@/features/activity-content'
import { getLanguageLabel, judgeResultLabel, JUDGE_RESULT_OPTIONS, LANGUAGE_OPTIONS } from '@/lib/judge-constants'
import { publicErrorMessage } from '@/lib/humanErrors'
import { getTrainingSubmissions } from '../api/trainingSessionApi'

type SubmissionData = Awaited<ReturnType<typeof getTrainingSubmissions>>

function tone(result: string | null, status: string): ActivitySubmissionRow['resultTone'] {
  if (status !== 'FINALIZED') return 'pending'
  if (!result) return 'neutral'
  if (['accepted', 'ac'].includes(result.toLowerCase())) return 'success'
  if (['tle', 'mle', 'pe', 'ole'].includes(result.toLowerCase())) return 'warning'
  return 'danger'
}

export function TrainingSubmissionPanel({
  sessionId,
  stageId,
  groupId,
  problems,
  initialProblemId,
  initialUserId,
  initialHistoryScope = 'stage',
  lockContext = false,
  resetKey,
  onOpen,
}: {
  sessionId: string
  stageId: string
  groupId: string
  problems: Array<{ id: string; orderIndex: number; alias?: string | null; title: string }>
  initialProblemId?: string
  initialUserId?: string
  initialHistoryScope?: 'stage' | 'through-stage'
  /**
   * The ranking drill-down already fixes the student, problem and history
   * scope. Hiding those controls keeps the dialog focused on the records
   * instead of repeating the context that opened it.
   */
  lockContext?: boolean
  resetKey?: number
  onOpen: (id: number) => void
}) {
  const [problemId, setProblemId] = useState(initialProblemId || '')
  const [userId, setUserId] = useState(initialUserId || '')
  const [keyword, setKeyword] = useState('')
  const [debouncedKeyword, setDebouncedKeyword] = useState('')
  const [result, setResult] = useState('')
  const [language, setLanguage] = useState('')
  const [historyScope, setHistoryScope] = useState<'stage' | 'through-stage'>(initialHistoryScope)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<SubmissionData>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    setProblemId(initialProblemId || '')
    setUserId(initialUserId || '')
    setPage(1)
  }, [initialProblemId, initialUserId, resetKey])

  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedKeyword(keyword.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(timer)
  }, [keyword])

  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    void getTrainingSubmissions(sessionId, {
      stageId,
      groupId,
      sessionProblemId: problemId || undefined,
      userId: userId || undefined,
      keyword: debouncedKeyword || undefined,
      result: result || undefined,
      language: language || undefined,
      historyScope,
      page,
      pageSize: 50,
    }).then(value => {
      if (current) setData(value)
    }).catch(reason => {
      if (current) setError(publicErrorMessage(reason, '评测记录加载失败'))
    }).finally(() => {
      if (current) setLoading(false)
    })
    return () => { current = false }
  }, [groupId, historyScope, debouncedKeyword, language, page, problemId, result, revision, sessionId, stageId, userId])

  const rows = useMemo<ActivitySubmissionRow[]>(() => (data?.submissions || []).map(item => ({
    id: item.id,
    problemLabel: activityProblemLabel(item.problem.orderIndex),
    problemTitle: item.problem.alias || item.problem.title,
    stageLabel: item.inViewedStage ? null : item.stageName,
    user: item.user,
    resultLabel: item.status === 'FINALIZED' ? judgeResultLabel(item.result || 'unknown') : item.status === 'RUNNING' ? '评测中' : '排队中',
    result: item.status === 'FINALIZED' ? item.result : item.status === 'RUNNING' ? 'judging' : 'queuing',
    resultTone: tone(item.result, item.status),
    score: item.score,
    timeUsed: item.timeUsed,
    memoryUsed: item.memoryUsed,
    languageLabel: getLanguageLabel(item.language),
    createdAt: item.createdAt,
    counted: item.counted,
    canViewDetail: item.canViewDetail,
  })), [data])

  const reset = () => {
    setProblemId('')
    setUserId('')
    setKeyword('')
    setDebouncedKeyword('')
    setResult('')
    setLanguage('')
    setHistoryScope('stage')
    setPage(1)
  }

  const filters = <ActivitySubmissionFilters
    label={lockContext ? '当前题目提交筛选' : '训练评测记录筛选'}
    activeCount={[!lockContext && problemId, !lockContext && (userId || keyword), result, language, !lockContext && historyScope !== 'stage' && historyScope].filter(Boolean).length}
    onReset={reset}
    primaryFilter={!lockContext ? <label>题目<Select aria-label="题目" value={problemId} onChange={event => { setProblemId(event.target.value); setPage(1) }}>
      <option value="">全部题目</option>
      {problems.map(problem => <option key={problem.id} value={problem.id}>{activityProblemLabel(problem.orderIndex)} - {problem.alias || problem.title}</option>)}
    </Select></label> : undefined}
  >
    {data?.capabilities.canViewOtherUsers && !lockContext && <label>学生<Input aria-label="学生" value={keyword} onChange={event => { setKeyword(event.target.value); setUserId('') }} placeholder="姓名或用户名" /></label>}
    {data?.capabilities.canFilterResult && <label>评测结果<Select aria-label="评测结果" value={result} onChange={event => { setResult(event.target.value); setPage(1) }}>
      {JUDGE_RESULT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部结果'}</option>)}
    </Select></label>}
    <label>语言<Select aria-label="语言" value={language} onChange={event => { setLanguage(event.target.value); setPage(1) }}>
      {LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部语言'}</option>)}
    </Select></label>
    {!lockContext && <label>历史范围<Select aria-label="历史范围" value={historyScope} onChange={event => { setHistoryScope(event.target.value as 'stage' | 'through-stage'); setPage(1) }}>
      <option value="stage">仅本阶段</option>
      <option value="through-stage">本阶段及此前</option>
    </Select></label>}
  </ActivitySubmissionFilters>

  if (error && !data) return <LoadError compact message={error} onRetry={() => setRevision(value => value + 1)} />
  if (loading && !data) return <SkeletonRegion rows={6} label="评测记录正在准备" />
  return <>
    {error && <LoadError compact message={error} onRetry={() => setRevision(value => value + 1)} />}
    <ActivitySubmissionTable
      rows={rows}
      filters={filters}
      loading={loading}
      // 从排名单元格打开时，题目、学生和分数上下文已经在标题及单元格中说明；
      // 列表只保留结果、语言和提交时间，避免重复占用横向空间。
      showProblem={!lockContext}
      showUser={Boolean(data?.capabilities.canViewOtherUsers) && !lockContext}
      showScore={Boolean(data?.capabilities.canViewScore) && !lockContext}
      // 训练列表已经按当前阶段汇总；这条作业场景提示在这里重复展示，详情页仍保留完整计分信息。
      showCounted={false}
      // 时间、内存等性能指标放在评测详情里；列表只保留筛选和决策所需信息，
      // 避免训练弹窗在平板和手机上被迫横向滚动。
      showPerformance={false}
      onOpen={id => onOpen(Number(id))}
      page={data?.page || page}
      pageCount={data?.pageCount || 0}
      onPageChange={setPage}
    />
  </>
}
