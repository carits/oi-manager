'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useSWRConfig } from 'swr'
import { usePathname } from 'next/navigation'
import { AUTH_UNAUTHORIZED_EVENT, ORGANIZATION_UNAVAILABLE_EVENT } from '@/lib/apiClient'
import type { CurrentAccount, WorkspaceSummary } from '@oi-manager/contracts'
import {
  loadCurrentAccount,
  loginAccount,
  logoutAccount,
} from '../api/authApi'
import { organizationFromPath, organizationUnavailableAffectsPath } from '@/lib/applicationShell'

export type AuthUser = CurrentAccount

interface LoginResult {
  success: boolean
  message?: string
  code?: string
}

type AuthStatus = 'authenticated' | 'anonymous' | 'degraded'

interface AuthContextType {
  user: AuthUser | null
  status: AuthStatus
  loading: boolean
  login: (username: string, password: string, captcha?: { challengeId: string; answer: string }) => Promise<LoginResult>
  logout: () => Promise<void>
  refreshUser: () => Promise<void>
  prepareWorkspaceTransition: (workspace: WorkspaceSummary) => Promise<void>
  isAuthenticated: boolean
  sessionKey: string | null
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({
  children,
  initialUser = null,
}: {
  children: ReactNode
  initialUser?: AuthUser | null
}) {
  const { mutate: mutateCache } = useSWRConfig()
  const pathname = usePathname()
  const [user, setUser] = useState<AuthUser | null>(initialUser)
  const [status, setStatus] = useState<AuthStatus>(
    initialUser ? 'authenticated' : 'anonymous',
  )
  const workspaceTransitionGeneration = useRef(0)

  const sessionKey = useMemo(
    () => user ? `${user.accountRole}:${user.organizationId || 'personal'}:${user.organizationRole || 'user'}:${user.userId}` : null,
    [user],
  )

  useEffect(() => {
    const handleUnauthorized = () => {
      if (!user) return
      workspaceTransitionGeneration.current += 1
      void mutateCache(() => true, undefined, { revalidate: false })
      setUser(null)
      setStatus('anonymous')
      const target = `${window.location.pathname}${window.location.search}`
      const organizationId = organizationFromPath(window.location.pathname)
      const entry = organizationId && user.organizationEntrySlug
        ? '/' + encodeURIComponent(user.organizationEntrySlug)
        : '/login'
      window.location.assign(entry + '?next=' + encodeURIComponent(target))
    }
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized)
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized)
  }, [mutateCache, user])

  useEffect(() => {
    const handleUnavailableOrganization = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail as { code?: unknown; organizationId?: unknown } : undefined
      const requestOrganizationId = typeof detail?.organizationId === 'string' ? detail.organizationId : undefined
      if (!organizationUnavailableAffectsPath(window.location.pathname, requestOrganizationId)) return
      workspaceTransitionGeneration.current += 1
      void mutateCache(() => true, undefined, { revalidate: false })
      setUser(current => current ? {
        ...current,
        organizationId: undefined,
        organizationName: undefined,
        organizationMembershipId: undefined,
        organizationRole: undefined,
      } : null)
      const reason = typeof detail?.code === 'string' ? detail.code : 'UNKNOWN'
      window.location.assign(`/identity?organizationUnavailable=1&reason=${encodeURIComponent(reason)}`)
    }
    window.addEventListener(ORGANIZATION_UNAVAILABLE_EVENT, handleUnavailableOrganization)
    return () => window.removeEventListener(ORGANIZATION_UNAVAILABLE_EVENT, handleUnavailableOrganization)
  }, [mutateCache])

  useEffect(() => {
    workspaceTransitionGeneration.current += 1
    if (!user) return
    const organizationId = organizationFromPath(pathname)
    const contextMatches = organizationId
      ? String(user.organizationId) === String(organizationId) && Boolean(user.organizationRole)
      : !user.organizationId
    if (contextMatches) return

    let cancelled = false
    void loadCurrentAccount(organizationId).then(nextUser => {
      if (cancelled) return
      setUser(nextUser)
      setStatus('authenticated')
      }).catch(() => {
      if (!cancelled) setStatus('degraded')
    })
    return () => { cancelled = true }
  }, [pathname, user, user?.userId, user?.organizationId, user?.organizationRole])


  const login = async (
    username: string,
    password: string,
    captcha?: { challengeId: string; answer: string },
  ): Promise<LoginResult> => {
    const result = await loginAccount(username, password, captcha)

    if (!result.ok) {
      return { success: false, message: result.error.userMessage, code: result.error.code }
    }

    const nextUser = result.data
    workspaceTransitionGeneration.current += 1
    setUser(nextUser)
    setStatus('authenticated')
    await mutateCache(() => true, undefined, { revalidate: false })
    return { success: true }
  }

  const logout = async () => {
    const result = await logoutAccount()
    if (!result.ok) {
      setStatus('degraded')
      return
    }
    await mutateCache(() => true, undefined, { revalidate: false })
    workspaceTransitionGeneration.current += 1
    setUser(null)
    setStatus('anonymous')
    window.location.assign('/login')
  }

  const refreshUser = async () => {
    try {
      const nextUser = await loadCurrentAccount(organizationFromPath(pathname))
      setUser(nextUser)
      setStatus('authenticated')
    } catch {
      setStatus('degraded')
    }
  }


  const prepareWorkspaceTransition = useCallback(async (workspace: WorkspaceSummary) => {
    const generation = ++workspaceTransitionGeneration.current
    const sourceUserId = user?.userId
    const organizationId = workspace.type === 'organization' ? workspace.organizationId : undefined
    const nextUser = await loadCurrentAccount(organizationId, { suppressOrganizationUnavailableEvent: true })
    if (generation !== workspaceTransitionGeneration.current) throw new Error('工作区正在切换，请以最新页面为准')
    if (!sourceUserId || nextUser.userId !== sourceUserId) throw new Error('登录状态已变更，请刷新后重试')
    if (workspace.type === 'organization') {
      if (!workspace.organizationId || nextUser.organizationId !== workspace.organizationId || !nextUser.organizationRole) {
        throw new Error('目标组织成员身份已失效，请刷新工作区列表')
      }
    } else if (workspace.type === 'personal' && nextUser.organizationId) {
      throw new Error('无法进入个人空间，请重试')
    }
    // Remove old workspace snapshots only after target authorization is confirmed.
    await mutateCache(() => true, undefined, { revalidate: false })
    if (generation !== workspaceTransitionGeneration.current) throw new Error('工作区正在切换，请以最新页面为准')
  }, [mutateCache, user?.userId])
  return (
    <AuthContext.Provider value={{
      user,
      status,
      loading: false,
      login,
      logout,
      refreshUser,
      prepareWorkspaceTransition,
      isAuthenticated: Boolean(user),
      sessionKey,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return context
}
