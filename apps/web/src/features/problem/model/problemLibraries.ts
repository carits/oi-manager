import type { EndpointData, ProblemContracts, ProblemCreateInput } from '@oi-manager/contracts'
import { organizationIdFromPath } from '@/lib/workspacePath'

export type LibraryDirectory = EndpointData<typeof ProblemContracts.libraries>
export type LibraryTarget = NonNullable<ProblemCreateInput['targetLibrary']>
export type LibraryEntry = LibraryDirectory['items'][number]
export type LibraryScope = LibraryTarget['scope']
export const libraryLabel = { personal: '我的题库', organization: '组织题库', platform: '平台题库' }

export function libraryTargetForWorkspace(pathname: string): LibraryTarget {
  const organizationId = organizationIdFromPath(pathname)
  if (organizationId && /^[1-9]\d*$/.test(organizationId) && Number.isSafeInteger(Number(organizationId)))
    return { scope: 'organization', organizationId: Number(organizationId) }
  if (pathname === '/personal' || pathname.startsWith('/personal/')) return { scope: 'personal' }
  if (/^\/(?:admin|platform-admin)(?:\/|$)/.test(pathname)) return { scope: 'platform' }
  throw new Error('题库工作区无效')
}

export function visibleWorkspaceLibraries(items: LibraryEntry[], target: LibraryTarget) {
  const own = items.find(
    (item) =>
      item.scope === target.scope &&
      (target.scope !== 'organization' || item.organizationId === target.organizationId),
  )
  const platform = target.scope !== 'platform' && items.find((item) => item.scope === 'platform')
  return [...(own ? [own] : []), ...(platform ? [platform] : [])]
}
