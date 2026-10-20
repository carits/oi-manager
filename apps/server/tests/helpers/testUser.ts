import bcrypt from 'bcryptjs'
import type { AccountRole, OrganizationMembershipRole } from '../../../../packages/contracts/src'
import { prisma } from '../../src/prisma'

const TEST_BCRYPT_ROUNDS = 4
let fixtureId = 100000 + (process.pid % 1000) * 1000
function nextFixtureId() { fixtureId += 1; return fixtureId }

interface TestOrganizationMembershipOptions {
  role: OrganizationMembershipRole
  organizationId?: number
  headTeacherMembershipId?: number
  rating?: number
}

interface CreateTestUserOptions {
  accountRole?: AccountRole
  username?: string
  password?: string
  status?: 'active' | 'disabled'
  organization?: TestOrganizationMembershipOptions
}

interface CreatedTestUser {
  user: {
    id: number
    username: string
    passwordHash: string
    accountRole: AccountRole
    status: string
  }
  userId: number
  password: string
  accountRole: AccountRole
  organization: {
    organizationId: number
    membershipId: number
    role: OrganizationMembershipRole
    teacherProfileId?: string
    studentProfileId?: number
  } | null
}

export async function createTestUser(options: CreateTestUserOptions = {}): Promise<CreatedTestUser> {
  const {
    accountRole = 'user',
    username,
    password = 'test123456',
    status = 'active',
    organization,
  } = options

  const passwordHash = await bcrypt.hash(password, TEST_BCRYPT_ROUNDS)
  const user = await prisma.user.create({
    data: {
      id: nextFixtureId(),
      username: username || `t_${Math.random().toString(36).slice(2, 8)}`,
      passwordHash,
      role: accountRole,
      status,
    },
  })

  let organizationFixture: CreatedTestUser['organization'] = null
  if (organization) {
    const organizationId = organization.organizationId || (await createTestSchool()).id
    const membership = await prisma.organizationMembership.create({
      data: {
        id: nextFixtureId(),
        organizationId,
        userId: user.id,
        memberRole: organization.role,
        relationType: organization.role === 'student' ? 'enrolled' : 'employee',
        status: 'active',
        joinedAt: new Date(),
      },
    })
    await prisma.organizationMembershipRole.create({
      data: {
        membershipId: membership.id,
        roleKey: organization.role,
        source: 'test_fixture',
      },
    })

    const membershipId = membership.id
    // Prisma 自增序列在测试清理时会重置，而本夹具使用稳定的数字 ID；同步序列，避免后续真实邀请/加入流程生成重复 ID。
    await prisma.$executeRawUnsafe(`SELECT setval('"OrganizationMembership_id_seq"', COALESCE((SELECT MAX(id) FROM "OrganizationMembership"), 1), true)`)
    let teacherProfileId: string | undefined
    let studentProfileId: string | undefined
    if (organization.role === 'student') {
      const profile = await prisma.organizationStudentProfile.create({
        data: {
          id: nextFixtureId(),
          membershipId,
          name: 'Test student',
          rating: organization.rating ?? 1200,
          headTeacherMembershipId: organization.headTeacherMembershipId || null,
          status: 'active',
        },
      })
      studentProfileId = profile.id
    } else {
      const profile = await prisma.organizationTeacherProfile.create({
        data: {
          id: crypto.randomUUID(),
          membershipId,
          name: `Test ${organization.role}`,
          status: 'active',
        },
      })
      teacherProfileId = profile.id
      if (organization.role === 'school_principal') {
        await prisma.school.update({
          where: { id: organizationId },
          data: { currentPrincipalMembershipId: membershipId },
        })
      }
    }

    organizationFixture = {
      organizationId,
      membershipId,
      role: organization.role,
      teacherProfileId,
      studentProfileId,
    }
  }

  return {
    user: {
      id: user.id,
      username: user.username,
      passwordHash,
      accountRole: user.role as AccountRole,
      status: user.status,
    },
    userId: user.id,
    password,
    accountRole,
    organization: organizationFixture,
  }
}

export async function createTestSchool(options: { name?: string; principalMembershipId?: number } = {}) {
  const idSuffix = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8)
  const name = options.name || '\u6d4b\u8bd5\u5b66\u6821_' + idSuffix

  const organization = await prisma.organization.create({
    data: { id: nextFixtureId(), name, type: 'school', status: 'active' },
  })
  const school = await prisma.school.create({
    data: { id: organization.id, name, status: 'active', directoryStatus: 'verified' },
  })
  const persistedSchool = options.principalMembershipId
    ? await prisma.school.update({
        where: { id: school.id },
        data: { currentPrincipalMembershipId: options.principalMembershipId },
      })
    : school
  return { ...persistedSchool, organizationId: persistedSchool.id }
}

export async function createTestSchoolWithPrincipal(schoolName?: string) {
  const school = await createTestSchool({ name: schoolName })
  const principalUser = await createTestUser({
    organization: { role: 'school_principal', organizationId: school.id },
  })
  return {
    school,
    principal: {
      userId: principalUser.userId,
      membershipId: principalUser.organization!.membershipId,
      teacherProfileId: principalUser.organization!.teacherProfileId!,
      username: principalUser.user.username,
    },
  }
}

export async function createTestTeam(options: {
  name?: string
  organizationId: number | null
  ownerId?: number
  ownerType?: 'teacher' | 'student' | 'user'
  isPublic?: boolean
  scope?: 'campus' | 'personal'
} = { organizationId: null }) {
  const {
    name,
    organizationId,
    ownerId,
    ownerType = 'teacher',
    isPublic = true,
    scope = 'campus',
  } = options
  const team = await prisma.team.create({
    data: {
      name: name || `测试团队_${Date.now()}`,
      organizationId,
      scope,
      isPublic,
    },
  })

  if (ownerId) {
    await prisma.teamMember.create({
      data: {
        id: crypto.randomUUID(),
        teamId: team.id,
        userId: ownerId,
        userType: ownerType,
        role: 'owner',
        status: 'active',
        joinedAt: new Date(),
      },
    })
  }
  return team
}
