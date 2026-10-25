import { useRef, useState } from 'react'
import { ApiError, type MutationResult } from '@/lib/apiClient'
import { createClientUUID } from '@/lib/uuid'

export function useAdminMutation() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const request = useRef<{ fingerprint: string, key: string } | null>(null)
  async function run<T>(payload: unknown, perform: (key: string) => Promise<MutationResult<T>>, saved: () => void) {
    if (inFlight.current) return
    const fingerprint = JSON.stringify(payload)
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, key: createClientUUID() }
    inFlight.current = true; setBusy(true); setError('')
    try {
      const result = await perform(request.current.key)
      if (!result.ok) { setError(result.error.userMessage); return }
      request.current = null
      saved()
    } catch (failure) { setError(failure instanceof ApiError ? failure.userMessage : '保存未能确认，请保留内容并重试') }
    finally { inFlight.current = false; setBusy(false) }
  }
  return { busy, error, setError, run }
}
