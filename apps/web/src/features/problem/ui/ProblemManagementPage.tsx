'use client'

import { useParams, usePathname } from 'next/navigation'
import { useAuth } from '@/features/auth'
import { ProblemForm } from './ProblemForm'

export function ProblemManagementPage() {
  const params = useParams<{ id: string }>()
  const pathname = usePathname()
  const { user } = useAuth()
  const role = pathname.startsWith('/org/')
    ? user?.organizationRole === 'student' ? 'student' : 'teacher'
    : user?.accountRole === 'super_admin' || user?.accountRole === 'platform_admin' ? 'admin' : 'student'
  return <ProblemForm key={`${user?.userId || "signed-out"}:${pathname.split("/problems/")[0]}:${params.id}`} mode="edit" role={role} problemId={params.id} />
}
