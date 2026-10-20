'use client'

import { useCallback, useEffect, useState } from 'react'
import unifiedStyles from './OrganizationCampusPage.unified.module.css'
import { useParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { getOrganizationCampus } from '@/features/organization-account'
import { PageFrame } from '@/components/ui/PageFrame'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'
import HomeTab, { type CampusSchool } from '@/components/organization-pages/teacher/school/components/HomeTab'
import EditSchoolModal from '@/components/organization-pages/teacher/school/components/EditSchoolModal'

export default function OrganizationCampusPage() {
  const { organizationId } = useParams<{ organizationId: string }>()
  const { user, refreshUser } = useAuth()
  const [school, setSchool] = useState<CampusSchool | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const isPrincipal = user?.organizationRole === 'school_principal'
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
  if (loading) return <PageLoadingFrame title="校园" />
  if (!school) return <div className={unifiedStyles.u1}>未找到校园资料</div>
  return <PageFrame>
    <HomeTab school={{ ...school, avatarUrl: user?.organizationAvatarUrl ?? null }} isPrincipal={isPrincipal} onAnnouncementUpdate={fetchCampus} onEditSchool={() => setEditing(true)} canViewWallet={user?.organizationRole === 'teacher' || isPrincipal} walletHref={`/org/${organizationId}/management?tab=wallet`} />
    {editing && <EditSchoolModal school={school} organizationId={organizationId} onClose={() => setEditing(false)} onSuccess={() => { void Promise.all([fetchCampus(), refreshUser()]) }} />}
  </PageFrame>
}
