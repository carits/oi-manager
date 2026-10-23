import type { JwtPayload } from '@oi-manager/shared'

export function hasOrganizationContext(user: JwtPayload | undefined, organizationId: number) {
  return Boolean(
    user
    && Boolean(user.organizationId)
    && user.organizationId === organizationId
    && user.organizationMembershipId,
  )
}

export function hasOrganizationWalletAccess(user: JwtPayload | undefined, organizationId: number) {
  return hasOrganizationContext(user, organizationId) && (user?.organizationRole === 'school_principal' || user?.organizationRole === 'teacher' || user?.organizationRole === 'organization_admin')
}

export function isPlatformAdministrator(user: JwtPayload | undefined) {
  return user?.accountRole === 'platform_admin' || user?.accountRole === 'super_admin'
}
