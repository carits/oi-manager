import { publicErrorMessage } from '@/lib/humanErrors'
import { useEffect, useState, useCallback } from 'react'
import { useUrlQuery } from '@/hooks/useUrlQuery'
import { listContestSubmissions } from './contestApi'
import type { SubmissionRow } from '../model/types'

export function useContestSubmissions(
  contestId: string,
  activeTab: string,
) {
  const { searchParams, updateQuery } = useUrlQuery()
  const filterProblemId = searchParams.get('submissionProblem') || ''
  const filterUsername = searchParams.get('submissionUsername') || ''
  const filterResult = searchParams.get('submissionResult') || ''
  const filterLanguage = searchParams.get('submissionLanguage') || ''
  const submissionsPage = Math.max(1, Number(searchParams.get('submissionPage') || 1) || 1)
  const setFilterProblemId = (value: string) => updateQuery({ submissionProblem: value, submissionPage: null })
  const setFilterUsername = (value: string) => updateQuery({ submissionUsername: value, submissionPage: null })
  const setFilterResult = (value: string) => updateQuery({ submissionResult: value, submissionPage: null })
  const setFilterLanguage = (value: string) => updateQuery({ submissionLanguage: value, submissionPage: null })
  const setSubmissionsPage = (value: number | ((page: number) => number)) => {
    const next = typeof value === 'function' ? value(submissionsPage) : value
    updateQuery({ submissionPage: next <= 1 ? null : String(next) })
  }
  const resetFilters = () => updateQuery({ submissionProblem: null, submissionUsername: null, submissionResult: null, submissionLanguage: null, submissionPage: null })
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([])
  const [submissionsTotal, setSubmissionsTotal] = useState(0)
  const [detailSubmissionId, setDetailSubmissionId] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadSubmissions = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError(null)
    try {
      const data = await listContestSubmissions(contestId, {
        page: submissionsPage,
        pageSize: 50,
        problemId: filterProblemId || undefined,
        username: filterUsername || undefined,
        result: filterResult || undefined,
        language: filterLanguage || undefined,
      }, signal)

      setSubmissions(data.submissions)
      setSubmissionsTotal(data.total)
    } catch (loadError) {
      if (signal?.aborted) return
      setError(publicErrorMessage(loadError, '评测记录获取失败'))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [
    contestId,
    submissionsPage,
    filterProblemId,
    filterUsername,
    filterResult,
    filterLanguage,
  ])

  useEffect(() => {
    if (activeTab !== 'submissions') return
    const controller = new AbortController()
    void loadSubmissions(controller.signal)
    return () => controller.abort()
  }, [activeTab, loadSubmissions])

  const hasPending = submissions.some(
    submission => submission.result === 'queuing' || submission.result === 'judging',
  )

  useEffect(() => {
    if (activeTab !== 'submissions' || !hasPending) return
    const timer = window.setInterval(() => {
      void loadSubmissions()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [activeTab, hasPending, loadSubmissions])

  return {
    submissions,
    submissionsPage,
    submissionsTotal,
    filterProblemId,
    setFilterProblemId,
    filterUsername,
    setFilterUsername,
    filterResult,
    setFilterResult,
    filterLanguage,
    setFilterLanguage,
    setSubmissionsPage,
    resetFilters,
    loading,
    error,
    retry: loadSubmissions,
    detailSubmissionId,
    setDetailSubmissionId,
  }
}
