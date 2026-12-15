// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { contestLifecycle } from '@/lib/contestOrdering'
import { useContestClock } from './useContestClock'

it('列表在开始和结束边界自动更新，结束时刻仍可参赛', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true })
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const items = [{ startTime: new Date(1000).toISOString(), endTime: new Date(2000).toISOString() }]
  function Status() {
    return <span>{contestLifecycle(items[0], useContestClock(items))}</span>
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(<Status />))
    expect(host.textContent).toBe('upcoming')
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(host.textContent).toBe('ongoing')
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(host.textContent).toBe('ongoing')
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(host.textContent).toBe('finished')
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})
