'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/apiClient'
import { getAssignmentSubmissionActivity } from '../api/assignmentApi'

type TrackingState = 'checking' | 'judging' | 'projecting' | 'settled' | 'retrying' | 'paused' | 'unavailable'

/** 单个轻量聚合请求；工作台与矩阵仅在事实变化时刷新，编辑器草稿不卸载。 */
export function useAssignmentActivity(id: string | null, sessionKey: string | null, manager: boolean, onChange: () => void) {
  const [restart, setRestart] = useState(0)
  const [state, setState] = useState<TrackingState>('checking')
  const [version, setVersion] = useState('')
  const change = useRef(onChange)
  change.current = onChange
  const resume = useCallback(() => setRestart(value => value + 1), [])
  useEffect(() => {
    if (!id) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    let previous = ''
    let attempts = 0
    const deadline = Date.now() + 10 * 60_000
    const poll = async () => {
      if (disposed) return
      if (Date.now() >= deadline) { setState('paused'); return }
      controller = new AbortController()
      try {
        const result = await getAssignmentSubmissionActivity(id, controller.signal)
        if (disposed) return
        attempts = 0
        setVersion(result.version)
        if (previous !== result.version) change.current()
        previous = result.version
        const active = result.pending > 0 || result.awaitingProjection > 0
        setState(result.pending ? 'judging' : result.awaitingProjection ? 'projecting' : 'settled')
        if (active || manager) timer = setTimeout(poll, active ? 2000 : 15_000)
      } catch (error) {
        if (disposed) return
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setState('unavailable'); return
        }
        setState('retrying')
        attempts += 1
        timer = setTimeout(poll, Math.min(15_000, 2000 * 2 ** Math.min(attempts, 3)))
      }
    }
    setState('checking')
    void poll()
    const wake = () => { if (document.visibilityState === 'visible') resume() }
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    return () => {
      disposed = true
      clearTimeout(timer)
      controller?.abort()
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
    }
  }, [id, sessionKey, manager, restart, resume])
  return { state, version, resume }
}
