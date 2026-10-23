import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { syncOrganizationMembershipBaseRole } from '../../authorization/membership-role-assignment'
import { attachNewOrganizationBranding } from './organization-branding.service'

const SCHOOL_CREATION_LOCK = 7832357088731n

export class SchoolNameConflictError extends Error {
  constructor() {
    super('已存在同名学校，请使用完整正式名称')
    this.name = 'SchoolNameConflictError'
  }
}

export function normalizeSchoolName(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN')
}

export type SchoolCreationInput = {
  name: string
  shortName?: string | null
  region?: string | null
  schoolType?: string | null
  schoolNature?: string | null
  educationSystem?: string | null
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

export async function lockSchoolCreation(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SCHOOL_CREATION_LOCK})`
}

export async function findLegacySchoolNameConflict(tx: Prisma.TransactionClient, nameKey: string, excludeId?: number) {
  const rows = await tx.school.findMany({
    where: { nameKey: null, directoryStatus: { not: 'legacy' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, name: true },
  })
  return rows.find(row => normalizeSchoolName(row.name) === nameKey) || null
}

export async function createSchoolOrganizationCore(
  tx: Prisma.TransactionClient,
  input: SchoolCreationInput,
  principal: ExistingPrincipal | NewPrincipal,
) {
  await lockSchoolCreation(tx)
  const nameKey = normalizeSchoolName(input.name)
  if (!nameKey || await tx.school.findUnique({ where: { nameKey }, select: { id: true } }) || await findLegacySchoolNameConflict(tx, nameKey)) {
    throw new SchoolNameConflictError()
  }

  const organization = await tx.organization.create({
    data: { name: input.name.trim(), type: 'school', status: 'active', joinPolicy: 'invite_only', description: input.description || null },
  })
  await attachNewOrganizationBranding(tx, organization.id, input.brandingOwnerUserId, input.avatarFileId, input.logoFileId, input.bannerFileId)
  const userId = principal.type === 'new'
    ? (await tx.user.create({ data: { username: principal.username, passwordHash: principal.passwordHash, role: 'user' } })).id
    : principal.userId
  const membership = await tx.organizationMembership.create({
    data: { organizationId: organization.id, userId, memberRole: 'school_principal', relationType: 'employee', status: 'active', joinedAt: new Date() },
  })
  await syncOrganizationMembershipBaseRole(tx, membership.id, 'school_principal', {
    source: 'school_creation',
    grantedBy: principal.type === 'existing' ? String(principal.userId) : null,
  })
  await tx.organizationTeacherProfile.create({
    data: {
      id: crypto.randomUUID(), membershipId: membership.id, name: input.principalName,
      title: input.principalTitle || null, email: input.contactEmail || null, phone: input.contactPhone || null,
    },
  })
  const school = await tx.school.create({
    data: {
      id: organization.id, name: input.name.trim(), nameKey, shortName: input.shortName || null,
      directoryStatus: 'verified',
      description: input.description || null, currentPrincipalMembershipId: membership.id,
      region: input.region || null, schoolType: input.schoolType || null, schoolNature: input.schoolNature || null,
      educationSystem: input.educationSystem || '6-3-3', contactPerson: input.contactPerson || null,
      contactPhone: input.contactPhone || null, contactEmail: input.contactEmail || null,
    },
  })
  return { organizationId: organization.id, membershipId: membership.id, schoolId: school.id, userId, nameKey }
}
