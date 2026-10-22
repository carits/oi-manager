import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { attachNewOrganizationBranding } from './organization-branding.service'
import { syncOrganizationMembershipBaseRole } from '../../authorization/membership-role-assignment'

export type GenericOrganizationType = 'training_institution' | 'coach_studio'
export type GenericOrganizationCreationInput = {
  organizationType: GenericOrganizationType
  name: string
  shortName?: string | null
  region?: string | null
  educationFocus?: string | null
  focus?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
  contactEmail?: string | null
  description?: string | null
  principalName: string
  principalTitle?: string | null
  brandingOwnerUserId: number
  avatarFileId: number
  logoFileId?: number | null
  bannerFileId?: number | null
}

type ExistingPrincipal = { type: 'existing'; userId: number }
type NewPrincipal = { type: 'new'; username: string; passwordHash: string }

const GENERIC_CREATION_LOCK = 7832357088732n

export async function createGenericOrganizationCore(
  tx: Prisma.TransactionClient,
  input: GenericOrganizationCreationInput,
  principal: ExistingPrincipal | NewPrincipal,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${GENERIC_CREATION_LOCK})`
  const existing = await tx.organization.findFirst({ where: { name: input.name.trim(), status: { not: 'archived' } }, select: { id: true } })
  if (existing) throw new Error('已存在同名组织，请使用完整正式名称')
  const organization = await tx.organization.create({
    data: { name: input.name.trim(), type: input.organizationType, status: 'active', joinPolicy: 'invite_only', description: input.description || null },
  })
  await attachNewOrganizationBranding(tx, organization.id, input.brandingOwnerUserId, input.avatarFileId, input.logoFileId, input.bannerFileId)
  const userId = principal.type === 'new'
    ? (await tx.user.create({ data: { username: principal.username, passwordHash: principal.passwordHash, role: 'user' } })).id
    : principal.userId
  const membership = await tx.organizationMembership.create({
    data: { organizationId: organization.id, userId, memberRole: 'organization_admin', relationType: 'employee', status: 'active', joinedAt: new Date() },
  })
  await syncOrganizationMembershipBaseRole(tx, membership.id, 'organization_admin', {
    source: 'organization_creation', grantedBy: principal.type === 'existing' ? String(principal.userId) : null,
  })
  await tx.organizationTeacherProfile.create({
    data: {
      id: crypto.randomUUID(), membershipId: membership.id, name: input.principalName,
      title: input.principalTitle || null, email: input.contactEmail || null, phone: input.contactPhone || null,
    },
  })
  if (input.organizationType === 'training_institution') {
    await tx.organizationInstitutionProfile.create({
      data: {
        organizationId: organization.id, shortName: input.shortName || null, region: input.region || null,
        educationFocus: input.educationFocus || null, contactPerson: input.contactPerson || null,
        contactPhone: input.contactPhone || null, contactEmail: input.contactEmail || null, directoryStatus: 'verified',
      },
    })
  } else {
    await tx.organizationCoachStudioProfile.create({
      data: {
        organizationId: organization.id, shortName: input.shortName || null, focus: input.focus || null,
        contactPerson: input.contactPerson || null, contactPhone: input.contactPhone || null,
        contactEmail: input.contactEmail || null, directoryStatus: 'hidden',
      },
    })
  }
  return { organizationId: organization.id, membershipId: membership.id, userId, nameKey: input.name.trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN') }
}
