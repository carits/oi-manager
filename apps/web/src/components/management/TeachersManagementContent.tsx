'use client'

import { useEffect, useState } from 'react'
import unifiedStyles from './TeachersManagementContent.unified.module.css'
import { useParams } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { getOrganizationTerms } from '@/lib/organizationTerms'
import TeachersTab from '@/components/organization-pages/teacher/school/components/TeachersTab'
import { PageLoadingFrame } from '@/components/ui/PageLoadingFrame'
import { PageHeader } from '@/components/ui/PageHeader'
import styles from '@/components/management/ManagementList.module.css'

interface School {
  id: string
  name: string
}

export default function TeachersManagementContent() {
  const { user } = useAuth()
  const terms = getOrganizationTerms(user?.organizationType)
  const { organizationId } = useParams<{ organizationId?: string }>()
  const [school, setSchool] = useState<School | null>(null)
  const [loading, setLoading] = useState(true)
  const [isPrincipal, setIsPrincipal] = useState(false)

  useEffect(() => {
    if (!organizationId) { setLoading(false); return }
    setSchool({ id: organizationId, name: '' })
    setIsPrincipal(user?.organizationRole === 'school_principal' || user?.organizationRole === 'organization_admin')
    setLoading(false)
  }, [organizationId, user?.organizationRole])

  if (loading) {
    return <PageLoadingFrame title="教师" />
  }

  if (!school) {
    return (
      <div className={styles.page}>
        <PageHeader title={terms.coach} />
        <div className={unifiedStyles.u1}>
          <p>未找到{terms.organization}信息</p>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <PageHeader title={terms.coach} />
      <TeachersTab school={school} isPrincipal={isPrincipal} showActions={true} organizationId={organizationId} organizationType={user?.organizationType} />
    </div>
  )
}
