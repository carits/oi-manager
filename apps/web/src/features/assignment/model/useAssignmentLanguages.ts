'use client'

import { useCallback, useEffect, useState } from 'react'
import { getAssignmentProblemLanguages } from '../api/assignmentApi'

export function useAssignmentLanguages(assignmentId: string, problemId: string | null, sessionKey: string | null) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAssignmentProblemLanguages>> | null>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  useEffect(() => {
    if (!problemId) { setData(null); return }
    const controller = new AbortController()
    let disposed = false
    setData(null); setError(false); setLoading(true)
    void getAssignmentProblemLanguages(assignmentId, problemId, controller.signal)
      .then(value => { if (!disposed) setData(value) })
      .catch(() => { if (!disposed) setError(true) })
      .finally(() => { if (!disposed) setLoading(false) })
    return () => { disposed = true; controller.abort() }
  }, [assignmentId, problemId, sessionKey, attempt])
  return { data, error, loading, retry }
}
