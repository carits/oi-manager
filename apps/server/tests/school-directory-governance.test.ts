import crypto from 'crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { applySchoolDirectoryStatusMigration, inspectSchoolDirectoryStatusMigration } from '../src/modules/maintenance/application/school-directory-status-migration.service'
import { updateSchoolDirectoryStatus } from '../src/modules/organization/application/school-directory-governance.service'

function nextId() {
  return crypto.randomInt(100000000, 2000000000)
}

async function createSchool(name: string, directoryStatus: 'pending' | 'verified' | 'hidden' | 'legacy' = 'pending', nameKey: string | null = null) {
  const id = nextId()
  await prisma.organization.create({ data: { id, name, type: 'school', status: 'active' } })
  return prisma.school.create({ data: { id, name, status: 'active', directoryStatus, nameKey } })
}

describe('school directory governance', () => {
  it('quarantines historical test schools without deleting their references', async () => {
    const legacy = await createSchool('School 1', 'legacy')
    await createSchool('School 1', 'legacy')
    const canonical = await createSchool('第一中学', 'verified')
    const userMax = await prisma.user.aggregate({ _max: { id: true } })
    const user = await prisma.user.create({ data: { id: (userMax._max.id ?? 0) + 1, username: 'legacy-member-' + crypto.randomUUID(), passwordHash: 'test', role: 'user' } })
    const membershipMax = await prisma.organizationMembership.aggregate({ _max: { id: true } })
    await prisma.organizationMembership.create({ data: { id: (membershipMax._max.id ?? 0) + 1, organizationId: legacy.id, userId: user.id, memberRole: 'student', relationType: 'enrolled', status: 'active' } })

    const check = await inspectSchoolDirectoryStatusMigration()
    expect(check.proposed.legacy.count).toBe(2)
    expect(check.proposed.verified.count).toBe(1)
    expect(check.legacyReferences.memberships).toBe(1)

    const applied = await applySchoolDirectoryStatusMigration(check.reportHash, String(user.id))
    expect(applied.legacyCount).toBe(2)
    expect((await prisma.school.findUniqueOrThrow({ where: { id: legacy.id } })).directoryStatus).toBe('legacy')
    expect((await prisma.school.findUniqueOrThrow({ where: { id: canonical.id } })).directoryStatus).toBe('verified')
    expect(await prisma.organizationMembership.count({ where: { organizationId: legacy.id } })).toBe(1)

    const repeated = await inspectSchoolDirectoryStatusMigration()
    const second = await applySchoolDirectoryStatusMigration(repeated.reportHash, String(user.id))
    expect(Object.values(second.changed).reduce((sum, value) => sum + value, 0)).toBe(0)
  })

  it('requires legacy schools to return through pending and preserves global formal-name uniqueness', async () => {
    const legacy = await createSchool('同名学校', 'legacy')
    await createSchool('同名学校', 'verified', '同名学校')

    const isolated = await prisma.school.findUniqueOrThrow({ where: { id: legacy.id } })
    await expect(updateSchoolDirectoryStatus({ organizationId: legacy.id, actorUserId: 0, status: 'verified', reason: '直接恢复', expectedUpdatedAt: isolated.updatedAt.toISOString(), confirmLegacy: false })).rejects.toMatchObject({ code: 'SCHOOL_DIRECTORY_TRANSITION_INVALID' })
    const current = await prisma.school.findUniqueOrThrow({ where: { id: legacy.id } })
    await expect(updateSchoolDirectoryStatus({ organizationId: legacy.id, actorUserId: 0, status: 'pending', reason: '恢复审核', expectedUpdatedAt: current.updatedAt.toISOString(), confirmLegacy: false })).rejects.toMatchObject({ code: 'SCHOOL_NAME_CONFLICT' })
    expect((await prisma.school.findUniqueOrThrow({ where: { id: legacy.id } })).directoryStatus).toBe('legacy')
  })
})
