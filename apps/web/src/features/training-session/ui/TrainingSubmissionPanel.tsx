'use client'

import { useEffect, useMemo, useState } from 'react'
import { useUrlQuery } from '@/hooks/useUrlQuery'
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
  initialHistoryScope = 'through-stage',
  lockContext = false,
  onOpen,
  onSelectProblem,
}: {
  sessionId: string
  stageId: string
  groupId: string
  problems: Array<{ id: string; orderIndex: number; alias?: string | null; title: string }>
  initialProblemId?: string
  initialUserId?: string
  initialHistoryScope?: 'stage' | 'through-stage'
  lockContext?: boolean
  onOpen: (id: number) => void
  onSelectProblem?: (problemId: string) => void
}) {
  const { searchParams: location, updateQuery: updateLocation } = useUrlQuery()
  // 排名单元格只查看所选学生和题目，弹窗筛选不能覆盖列表的地址与返回位置。
  const [localFilters, setLocalFilters] = useState(() => new URLSearchParams())
  const searchParams = lockContext ? localFilters : location
  const updateQuery = (patch: Record<string, string | null>) => {
    if (!lockContext) return updateLocation(patch)
    setLocalFilters(current => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(patch)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    })
  }
  const problemId = searchParams.get('trainingProblem') || initialProblemId || ''
  const userId = searchParams.get('trainingUser') || initialUserId || ''
  const keyword = searchParams.get('trainingKeyword') || ''
  const [debouncedKeyword, setDebouncedKeyword] = useState('')
  const result = searchParams.get('trainingResult') || ''
  const language = searchParams.get('trainingLanguage') || ''
  const historyScope = (searchParams.get('trainingHistory') as 'stage' | 'through-stage' | null) || initialHistoryScope
  const page = Math.max(1, Number(searchParams.get('trainingPage') || 1) || 1)
  const [data, setData] = useState<SubmissionData>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedKeyword(keyword.trim()), 300)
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

  const rows = useMemo<ActivitySubmissionRow[]>(() => (data?.submissions || []).map(item => {
    const hiddenResult = !data?.capabilities.canViewResult || item.status === 'HIDDEN'
    return {
      id: item.id,
      problemId: item.problem.sessionProblemId,
      problemLabel: activityProblemLabel(item.problem.orderIndex),
      problemTitle: item.problem.alias || item.problem.title,
      stageLabel: null,
      user: item.user,
      resultLabel: hiddenResult
        ? '已提交（赛后公布）'
        : item.status === 'FINALIZED' ? judgeResultLabel(item.result || 'unknown') : item.status === 'RUNNING' ? '评测中' : '排队中',
      result: hiddenResult
        ? 'pending'
        : item.status === 'FINALIZED' ? item.result : item.status === 'RUNNING' ? 'judging' : 'queuing',
      resultTone: hiddenResult ? 'pending' : tone(item.result, item.status),
      score: hiddenResult ? null : item.score,
      timeUsed: hiddenResult ? null : item.timeUsed,
      memoryUsed: hiddenResult ? null : item.memoryUsed,
      languageLabel: getLanguageLabel(item.language),
      createdAt: item.createdAt,
      counted: hiddenResult ? false : item.counted,
      canViewDetail: item.canViewDetail,
    }
  }), [data])

  const reset = () => {
    updateQuery({ trainingProblem: null, trainingUser: null, trainingKeyword: null, trainingResult: null, trainingLanguage: null, trainingHistory: null, trainingPage: null })
    setDebouncedKeyword('')
  }

  const filters = <ActivitySubmissionFilters
    label={lockContext ? '当前题目提交筛选' : '训练评测记录筛选'}
    activeCount={(lockContext ? [result, language] : [problemId, userId || keyword, result, language, data?.capabilities.canViewOtherUsers && historyScope !== initialHistoryScope ? historyScope : '']).filter(Boolean).length}
    onReset={reset}
    primaryFilter={!lockContext ? <label>题目<Select aria-label="题目" value={problemId} onChange={event => updateQuery({ trainingProblem: event.target.value, trainingPage: null })}>
      <option value="">全部题目</option>
      {problems.map(problem => <option key={problem.id} value={problem.id}>{activityProblemLabel(problem.orderIndex)} - {problem.alias || problem.title}</option>)}
    </Select></label> : undefined}
  >
    {data?.capabilities.canViewOtherUsers && !lockContext && <label>学生<Input aria-label="学生" value={keyword} onChange={event => updateQuery({ trainingKeyword: event.target.value, trainingUser: null, trainingPage: null })} placeholder="姓名或用户名" /></label>}
    {data?.capabilities.canFilterResult && <label>评测结果<Select aria-label="评测结果" value={result} onChange={event => updateQuery({ trainingResult: event.target.value, trainingPage: null })}>
      {JUDGE_RESULT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部结果'}</option>)}
    </Select></label>}
    <label>语言<Select aria-label="语言" value={language} onChange={event => updateQuery({ trainingLanguage: event.target.value, trainingPage: null })}>
      {LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.value ? option.label : '全部语言'}</option>)}
    </Select></label>
    {data?.capabilities.canViewOtherUsers && !lockContext && <label>历史范围<Select aria-label="历史范围" value={historyScope} onChange={event => updateQuery({ trainingHistory: event.target.value === initialHistoryScope ? null : event.target.value, trainingPage: null })}>
      <option value="through-stage">本阶段及此前</option>
      <option value="stage">仅本阶段</option>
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
      showProblem={!lockContext}
      showUser={Boolean(data?.capabilities.canViewOtherUsers) && !lockContext}
      showScore={Boolean(data?.capabilities.canViewScore) && !lockContext}
      // 训练列表已经按当前阶段汇总；这条作业场景提示在这里重复展示，详情页仍保留完整计分信息。
      showCounted={false}
      // 时间、内存等性能指标放在评测详情里；列表只保留筛选和决策所需信息，
      // 避免训练弹窗在平板和手机上被迫横向滚动。
      showPerformance={false}
      onOpen={id => onOpen(Number(id))}
      onOpenProblem={onSelectProblem ? id => onSelectProblem(String(id)) : undefined}
      page={data?.page || page}
      pageCount={data?.pageCount || 0}
      onPageChange={nextPage => updateQuery({ trainingPage: nextPage <= 1 ? null : String(nextPage) })}
    />
  </>
}
