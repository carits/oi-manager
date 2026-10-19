import type { ReactNode } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { SessionUnavailable } from './SessionUnavailable'
import { getServerSession } from '@/lib/serverSession'
import { getRoleHome } from '@/lib/roleAccess'
import { isGlobalAdministrator } from '@/lib/capabilities'
import { resolveNavigationContext } from '@/lib/navigationContext'
import { authorizationRoleForContext } from '@/lib/serverRequestContext'
import { readPublicOrganizationEntryById } from '@/lib/organizationEntry'

interface RoleLayoutProps {
  children: ReactNode
  allowedRoles: string[]
  homePath: string
  contentClassName?: string
  requiredContext?: 'organization' | 'personal' | 'platform'
  organizationId?: string
  roleOverrides?: Array<{ prefix: string; allowedRoles: string[] }>
}

/** Server access boundary only. The persistent UI shell lives in root Providers. */
export async function RoleLayout({ children, allowedRoles, homePath, contentClassName, requiredContext, organizationId, roleOverrides = [] }: RoleLayoutProps) {
  const requestHeaders = await headers()
  const requestedPath = requestHeaders.get('x-oi-request-path') || homePath
  const pathname = requestedPath.split('?')[0]
  const session = await getServerSession(organizationId)

  if (session.state === 'anonymous') {
    if (organizationId) {
      const entry = await readPublicOrganizationEntryById(organizationId)
      if (entry.state === 'found') redirect(`/${encodeURIComponent(entry.entry.slug)}?next=${encodeURIComponent(requestedPath)}`)
    }
    redirect(`/login?next=${encodeURIComponent(requestedPath)}`)
  }
  if (session.state === 'unavailable') return <SessionUnavailable message={session.message} requestId={session.requestId} />
  if (session.state === 'context_denied') redirect(`/identity?organizationUnavailable=1&reason=${encodeURIComponent(session.code)}`)
  if (requiredContext === 'organization' && (!organizationId || String(session.user.organizationId) !== String(organizationId) || !session.user.organizationRole)) redirect('/identity?organizationUnavailable=1')

  const matchingOverride = [...roleOverrides].sort((left, right) => right.prefix.length - left.prefix.length)
    .find(rule => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`))
  const effectiveAllowedRoles = matchingOverride?.allowedRoles || allowedRoles
  const authorizationRole = authorizationRoleForContext(session.user, requiredContext)
  if (!authorizationRole || !effectiveAllowedRoles.includes(authorizationRole)) {
    if (isGlobalAdministrator(session.user.accountRole)) redirect(getRoleHome(session.user.accountRole, 'organization'))
    redirect('/identity')
  }
  const context = resolveNavigationContext(pathname, session.user).workspace
  if (requiredContext && context !== requiredContext) redirect('/identity')

  // Data access and mutation endpoints continue to re-authorize independently.
  return contentClassName ? <div className={contentClassName}>{children}</div> : <>{children}</>
}
