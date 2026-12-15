'use client'

import { useParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { ParticipantContestList } from '@/features/contest'
import { getOrganizationTerms } from '@/lib/organizationTerms'

export default function StudentContestsPage() {
  const { user } = useAuth()
  const { organizationId } = useParams<{ organizationId: string }>()
  const id = encodeURIComponent(organizationId)
  return <ParticipantContestList
    key={id}
    endpoint={`/api/organizations/${id}/members/activities/contests`}
    basePath={`/org/${id}/contests`}
    organizationLabel={getOrganizationTerms(user?.organizationType).organization}
  />
}
