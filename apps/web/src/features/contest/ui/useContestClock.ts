import { useEffect, useState } from 'react'
import type { ContestSchedule } from '@/lib/contestOrdering'

// The end instant is inclusive, as in contestLifecycle.
export function useContestClock(items: ContestSchedule[]) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let next = Infinity
    for (const item of items) {
      const start = Date.parse(item.startTime)
      const end = Date.parse(item.endTime) + 1
      if (start > now) next = Math.min(next, start)
      if (end > now) next = Math.min(next, end)
    }
    if (!Number.isFinite(next)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(1, next - Date.now())))
    return () => window.clearTimeout(timer)
  }, [items, now])
  return now
}
