'use client'

import { useCallback } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

type QueryPatch = Record<string, string | null | undefined>

export function updateHistoryQuery(href: string, mode: 'replace' | 'push' = 'replace') {
  if (typeof window === 'undefined') return false
  if (mode === 'push') window.history.pushState(null, '', href)
  else window.history.replaceState(null, '', href)
  return true
}

/** Keeps navigation and filter state in the URL so refresh/back/forward are lossless. */
export function useUrlQuery() {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()

  const updateQuery = useCallback((patch: QueryPatch, mode: 'replace' | 'push' = 'replace') => {
    const next = new URLSearchParams(searchParams.toString())
    Object.entries(patch).forEach(([key, value]) => {
      if (value === null || value === undefined || value === '') next.delete(key)
      else next.set(key, value)
    })
    const href = `${pathname}${next.size ? `?${next.toString()}` : ''}`
    if (!updateHistoryQuery(href, mode)) router[mode](href, { scroll: false })
  }, [pathname, router, searchParams])

  return { searchParams, updateQuery }
}
