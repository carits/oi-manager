import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestSchool, createTestUser } from './helpers/testUser'
import { hasOrganizationCapability, organizationCapabilityScope, resolveOrganizationAuthorization } from '../src/modules/authorization/capabilities'
import { syncOrganizationMembershipBaseRole } from '../src/modules/authorization/membership-role-assignment'

// 真正读写 PostgreSQL 的回归只由通用隔离数据库配置收集，不混入无数据库的纯测试。
describe('真实数据库的规范组织授权', () => {
  it('运行时只使用规范岗位和显式授权，不信任旧 memberRole', async () => {
    const school = await createTestSchool()
    const member = await createTestUser({ organization: { role: 'student', organizationId: school.organizationId! } })
    const membership = await prisma.organizationMembership.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: school.organizationId!, userId: member.user.id } },
    })

    await prisma.organizationMembership.update({ where: { id: membership.id }, data: { memberRole: 'school_principal' } })
    expect(await hasOrganizationCapability(member.user.id, school.organizationId!, 'organization.settings')).toBe(false)

    await syncOrganizationMembershipBaseRole(prisma, membership.id, 'teacher', { source: 'authorization_test' })
    expect(await hasOrganizationCapability(member.user.id, school.organizationId!, 'membership.manage.students')).toBe(true)
    expect(await hasOrganizationCapability(member.user.id, school.organizationId!, 'membership.manage.teachers')).toBe(false)

    await prisma.organizationMembershipCapability.create({ data: {
      membershipId: membership.id, capabilityKey: 'membership.manage.teachers', source: 'authorization_test',
    } })
    const authorization = await resolveOrganizationAuthorization(member.user.id, school.organizationId!)
    expect(authorization?.capabilities.has('membership.manage.teachers')).toBe(true)
    expect(organizationCapabilityScope(authorization!, 'membership.manage.students')).toBe('own')
    expect(organizationCapabilityScope(authorization!, 'membership.manage.teachers')).toBe('all')
  })
})
