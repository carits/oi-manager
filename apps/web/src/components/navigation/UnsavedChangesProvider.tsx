'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ConfirmDialog } from '@/components/ui/Dialogs'

type BeforeNavigate = () => boolean | Promise<boolean>
type LeaveRequest =
  | { kind: 'navigation'; href: string; hard?: boolean; beforeNavigate?: BeforeNavigate; preflightComplete?: boolean }
  | { kind: 'action'; run: () => void | Promise<void> }

type UnsavedChangesContextValue = {
  hasUnsavedChanges: boolean
  setDirty: (scope: string, dirty: boolean, revisionToken?: string) => void
  requestNavigation: (href: string, options?: { hard?: boolean; beforeNavigate?: BeforeNavigate }) => void
  requestAction: (run: () => void | Promise<void>) => void
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue | null>(null)

function localHref(anchor: HTMLAnchorElement): string | null {
  if (anchor.target && anchor.target !== '_self') return null
  if (anchor.hasAttribute('download') || anchor.dataset.skipUnsavedGuard === 'true') return null
  const url = new URL(anchor.href, window.location.href)
  if (url.origin !== window.location.origin) return null
  return `${url.pathname}${url.search}${url.hash}`
}

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [dirtyScopes, setDirtyScopes] = useState<Set<string>>(new Set())
  const [pending, setPending] = useState<LeaveRequest | null>(null)
  const bypass = useRef(false)
  const dirtyScopeVersions = useRef(new Map<string, string>())
  const dirtyRevision = useRef(0)
  const hasUnsavedChanges = dirtyScopes.size > 0

  const setDirty = useCallback((scope: string, dirty: boolean, revisionToken = 'dirty') => {
    const previous = dirtyScopeVersions.current.get(scope)
    if (dirty) {
      if (previous === revisionToken) return
      dirtyScopeVersions.current.set(scope, revisionToken)
    } else {
      if (previous === undefined) return
      dirtyScopeVersions.current.delete(scope)
    }
    dirtyRevision.current += 1
    setDirtyScopes(new Set(dirtyScopeVersions.current.keys()))
  }, [])

  const allowLeave = useCallback(() => {
    bypass.current = true
    dirtyScopeVersions.current.clear()
    dirtyRevision.current += 1
    setDirtyScopes(new Set())
    window.setTimeout(() => { bypass.current = false }, 0)
  }, [])

  const navigate = useCallback(async (request: Extract<LeaveRequest, { kind: 'navigation' }>, approvedRevision = dirtyRevision.current) => {
    if (request.beforeNavigate && !request.preflightComplete) {
      let ready = false
      try { ready = await request.beforeNavigate() } catch { ready = false }
      if (!ready) return
    }
    if (dirtyScopeVersions.current.size > 0 && dirtyRevision.current !== approvedRevision) {
      setPending({ ...request, preflightComplete: true })
      return
    }
    allowLeave()
    if (request.hard) window.location.assign(request.href)
    else router.push(request.href)
  }, [allowLeave, router])

  const requestNavigation = useCallback((href: string, options?: { hard?: boolean; beforeNavigate?: BeforeNavigate }) => {
    const request = { kind: 'navigation' as const, href, hard: options?.hard, beforeNavigate: options?.beforeNavigate }
    if (!hasUnsavedChanges || bypass.current) void navigate(request)
    else setPending(request)
  }, [hasUnsavedChanges, navigate])

  const requestAction = useCallback((run: () => void | Promise<void>) => {
    if (!hasUnsavedChanges || bypass.current) void run()
    else setPending({ kind: 'action', run })
  }, [hasUnsavedChanges])

  useEffect(() => {
    const protectUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges || bypass.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', protectUnload)
    return () => window.removeEventListener('beforeunload', protectUnload)
  }, [hasUnsavedChanges])

  useEffect(() => {
    const protectLink = (event: MouseEvent) => {
      if (!hasUnsavedChanges || bypass.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a') as HTMLAnchorElement | null
      if (!anchor) return
      const href = localHref(anchor)
      if (!href || href === `${window.location.pathname}${window.location.search}${window.location.hash}`) return
      event.preventDefault()
      event.stopPropagation()
      setPending({ kind: 'navigation', href })
    }
    document.addEventListener('click', protectLink, true)
    return () => document.removeEventListener('click', protectLink, true)
  }, [hasUnsavedChanges])

  useEffect(() => {
    const originalPush = window.history.pushState
    const originalReplace = window.history.replaceState
    const indexKey = '__oiUnsavedIndex'
    let index = typeof window.history.state?.[indexKey] === 'number' ? window.history.state[indexKey] : 0
    let currentHref = window.location.href
    let restoring = false
    let targetDelta = 0
    const push: History['pushState'] = function (data, unused, url) {
      const next = index + 1
      originalPush.call(window.history, { ...data, [indexKey]: next }, unused, url)
      index = next
      currentHref = window.location.href
    }
    const replace: History['replaceState'] = function (data, unused, url) {
      originalReplace.call(window.history, { ...data, [indexKey]: index }, unused, url)
      currentHref = window.location.href
    }
    originalReplace.call(window.history, { ...window.history.state, [indexKey]: index }, '', currentHref)
    window.history.pushState = push
    window.history.replaceState = replace
    const protectHistory = (event: PopStateEvent) => {
      if (restoring) {
        event.stopImmediatePropagation()
        restoring = false
        const delta = targetDelta
        setPending({ kind: 'action', run: () => window.history.go(delta) })
        return
      }
      const destination = window.location.href
      const nextIndex = typeof event.state?.[indexKey] === 'number' ? event.state[indexKey] : index - 1
      const oldPath = new URL(currentHref).pathname
      const newPath = new URL(destination).pathname
      const internalSection = oldPath === newPath && new RegExp('problems/[^/]+/manage$').test(oldPath)
      if (dirtyScopeVersions.current.size === 0 || bypass.current || internalSection) {
        index = nextIndex
        currentHref = destination
        return
      }
      const delta = nextIndex - index
      if (!delta) return
      // Restore before Next sees the pop event; keeping the mounted editor preserves its drafts.
      event.stopImmediatePropagation()
      restoring = true
      targetDelta = delta
      window.history.go(-delta)
    }
    window.addEventListener('popstate', protectHistory, true)
    return () => {
      window.removeEventListener('popstate', protectHistory, true)
      if (window.history.pushState === push) window.history.pushState = originalPush
      if (window.history.replaceState === replace) window.history.replaceState = originalReplace
    }
  }, [])

  const value = useMemo(() => ({ hasUnsavedChanges, setDirty, requestNavigation, requestAction }), [hasUnsavedChanges, requestAction, requestNavigation, setDirty])
  return <UnsavedChangesContext.Provider value={value}>
    {children}
    <ConfirmDialog
      isOpen={Boolean(pending)}
      onClose={() => setPending(null)}
      onConfirm={() => {
        const request = pending
        setPending(null)
        if (!request) return
        if (request.kind === 'navigation') void navigate(request, dirtyRevision.current)
        else {
          allowLeave()
          void request.run()
        }
      }}
      title="有未保存的内容"
      message="本页有未保存的内容，离开后将以已保存的数据为准。"
      cancelText="继续编辑"
      confirmText="直接离开"
      danger
    />
  </UnsavedChangesContext.Provider>
}

export function useUnsavedChanges(scope: string, dirty: boolean, revisionToken = dirty ? 'dirty' : 'clean') {
  const context = useContext(UnsavedChangesContext)
  if (!context) throw new Error('useUnsavedChanges must be used within UnsavedChangesProvider')
  const setDirty = context.setDirty
  useEffect(() => {
    setDirty(scope, dirty, revisionToken)
  }, [setDirty, dirty, revisionToken, scope])
  useEffect(() => () => setDirty(scope, false), [setDirty, scope])
  return context
}

export function useNavigationGuard() {
  const context = useContext(UnsavedChangesContext)
  if (!context) throw new Error('useNavigationGuard must be used within UnsavedChangesProvider')
  return context
}
