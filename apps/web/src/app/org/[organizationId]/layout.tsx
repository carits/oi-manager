import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { RoleLayout } from '@/components/RoleLayout'
import { validOrganizationContextId } from '@/lib/serverRequestContext'

export default async function OrgLayout({
  children,
  params,
}: {
  children: ReactNode
  params: Promise<{ organizationId: string }>
}) {
  const { organizationId } = await params
  const validatedOrganizationId = validOrganizationContextId(organizationId)
  if (!validatedOrganizationId) redirect('/identity?organizationUnavailable=1')
  return (
    <RoleLayout
      allowedRoles={['student', 'teacher', 'school_principal', 'organization_admin']}
      homePath="/identity"
      requiredContext="organization"
      organizationId={validatedOrganizationId}
    >
      {children}
    </RoleLayout>
  )
}
