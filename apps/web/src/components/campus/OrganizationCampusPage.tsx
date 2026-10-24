'use client'

import { useCallback, useEffect, useState } from 'react'
import unifiedStyles from './OrganizationCampusPage.unified.module.css'
import { useParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { getOrganizationCampus } from '@/features/organization-account'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import HomeTab, { type CampusSchool } from '@/components/organization-pages/teacher/school/components/HomeTab'
import EditSchoolModal from '@/components/organization-pages/teacher/school/components/EditSchoolModal'

export default function OrganizationCampusPage() {
  const { organizationId } = useParams<{ organizationId: string }>()
  const { user } = useAuth()
  const [school, setSchool] = useState<CampusSchool | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const isPrincipal = user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin'
  const fetchCampus = useCallback(async () => {
    setLoading(true)
    try {
      const result = await getOrganizationCampus(organizationId)
      setSchool({ ...result, id: String(result.id) } as CampusSchool)
    } finally {
      setLoading(false)
    }
  }, [organizationId])
  useEffect(() => { void fetchCampus() }, [fetchCampus])
  if (loading) return <PageLoadingFrame title={getOrganizationTerms(user?.organizationType).organization} />
  if (!school) return <div className={unifiedStyles.u1}>未找到{getOrganizationTerms(user?.organizationType).organization}资料</div>
  return <div className={unifiedStyles.u2}>
    <HomeTab school={{ ...school, avatarUrl: user?.organizationAvatarUrl ?? null }} isPrincipal={isPrincipal} onAnnouncementUpdate={fetchCampus} onEditSchool={() => setEditing(true)} organizationType={school.organizationType || user?.organizationType} canViewWallet={user?.organizationRole === 'teacher' || isPrincipal} walletHref={`/org/${organizationId}/management?tab=wallet`} />
    {editing && <EditSchoolModal organizationType={school.organizationType || user?.organizationType} school={school} organizationId={organizationId} onClose={() => setEditing(false)} onSuccess={fetchCampus} />}
  </div>
}
