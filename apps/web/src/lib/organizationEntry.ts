import 'server-only'

import { OrganizationContracts, type OrganizationEntry } from '@oi-manager/contracts'
import { ENV } from '@/config/env'

export type PublicOrganizationEntryResult =
  | { state: 'found'; entry: OrganizationEntry }
  | { state: 'missing' }
  | { state: 'unavailable' }

async function readOrganizationEntry(url: string): Promise<PublicOrganizationEntryResult> {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    })
    if (response.status === 404) return { state: 'missing' }
    if (!response.ok) return { state: 'unavailable' }
    const payload = await response.json()
    const entry = OrganizationContracts.publicEntry.data.safeParse(payload?.data)
    return entry.success ? { state: 'found', entry: entry.data } : { state: 'unavailable' }
  } catch {
    return { state: 'unavailable' }
  }
}

export function readPublicOrganizationEntry(slug: string): Promise<PublicOrganizationEntryResult> {
  return readOrganizationEntry(ENV.BACKEND_URL + '/api/public/organization-entries/' + encodeURIComponent(slug))
}

export function readPublicOrganizationEntryById(organizationId: string): Promise<PublicOrganizationEntryResult> {
  return readOrganizationEntry(ENV.BACKEND_URL + '/api/public/organization-entries/by-organization/' + encodeURIComponent(organizationId))
}
