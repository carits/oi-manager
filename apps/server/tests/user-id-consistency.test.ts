import { beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestTeam, createTestUser } from './helpers/testUser'

describe('current organization identity consistency', () => {
  beforeEach(async () => {
    const teacher = await createTestUser({ organization: { role: 'teacher' } })
    const student = await createTestUser({ organization: {
      role: 'student', organizationId: teacher.organization!.organizationId,
    } })
    const team = await createTestTeam({
      organizationId: teacher.organization!.organizationId, ownerId: teacher.user.id,
    })
    const list = await prisma.problemList.create({ data: {
      title: '身份一致性夹具', ownerId: String(teacher.user.id),
      organizationId: teacher.organization!.organizationId, scope: 'campus',
    } })
    await prisma.teamJoinRequest.create({ data: {
      id: crypto.randomUUID(), teamId: team.id, userId: student.user.id,
    } })
    await prisma.teamOperationLog.create({ data: {
      teamId: String(team.id), operatorId: String(teacher.user.id),
      operatorType: 'teacher', action: 'create',
    } })
    await prisma.teamProblemList.create({ data: {
      id: crypto.randomUUID(), teamId: team.id, problemListId: list.id,
      addedBy: String(teacher.user.id), addedByRole: 'teacher',
    } })
    await prisma.milestone.create({ data: {
      studentMembershipId: student.organization!.membershipId,
      teacherMembershipId: teacher.organization!.membershipId,
      studentNameSnapshot: '测试学生', teacherNameSnapshot: '测试教师',
      title: '测试里程碑', milestoneDate: new Date(), type: 'achievement',
    } })
  })
  it('every organization membership references an existing user and organization', async () => {
    const orphaned = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT m.id
      FROM "OrganizationMembership" m
      LEFT JOIN "User" u ON u.id = m."userId"
      LEFT JOIN "Organization" o ON o.id = m."organizationId"
      WHERE u.id IS NULL OR o.id IS NULL
    `
    expect(await prisma.organizationMembership.count()).toBeGreaterThanOrEqual(3)
    expect(orphaned).toEqual([])
  })

  it('student and teacher profiles reference memberships with compatible roles', async () => {
    const invalidStudents = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT p.id
      FROM "OrganizationStudentProfile" p
      LEFT JOIN "OrganizationMembership" m ON m.id = p."membershipId"
      WHERE m.id IS NULL OR m."memberRole" <> 'student'
    `
    const invalidTeachers = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT p.id
      FROM "OrganizationTeacherProfile" p
      LEFT JOIN "OrganizationMembership" m ON m.id = p."membershipId"
      WHERE m.id IS NULL OR m."memberRole" NOT IN ('teacher', 'school_principal', 'organization_admin')
    `
    expect(await prisma.organizationStudentProfile.count()).toBe(1)
    expect(await prisma.organizationTeacherProfile.count()).toBeGreaterThanOrEqual(2)
    expect(invalidStudents).toEqual([])
    expect(invalidTeachers).toEqual([])
  })

  it('team members and join requests reference existing global users and teams', async () => {
    const invalidMembers = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT tm.id
      FROM "TeamMember" tm
      LEFT JOIN "User" u ON u.id = tm."userId"
      LEFT JOIN "Team" t ON t.id = tm."teamId"
      WHERE u.id IS NULL OR t.id IS NULL
    `
    const invalidRequests = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT r.id
      FROM "TeamJoinRequest" r
      LEFT JOIN "User" u ON u.id = r."userId"
      LEFT JOIN "Team" t ON t.id = r."teamId"
      WHERE u.id IS NULL OR t.id IS NULL
    `
    expect(await prisma.teamMember.count()).toBe(1)
    expect(await prisma.teamJoinRequest.count()).toBe(1)
    expect(invalidMembers).toEqual([])
    expect(invalidRequests).toEqual([])
  })

  it('legacy audit rows never point at missing teams or operators', async () => {
    const invalidLogs = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT l.id
      FROM "TeamOperationLog" l
      LEFT JOIN "User" u ON u.id::text = l."operatorId"
      LEFT JOIN "Team" t ON t.id::text = l."teamId"
      WHERE u.id IS NULL OR t.id IS NULL
    `
    expect(await prisma.teamOperationLog.count()).toBe(1)
    expect(invalidLogs).toEqual([])
  })

  it('milestones reference student and teacher memberships in the same organization', async () => {
    const invalid = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT m.id
      FROM "Milestone" m
      LEFT JOIN "OrganizationMembership" student ON student.id = m."studentMembershipId"
      LEFT JOIN "OrganizationMembership" teacher ON teacher.id = m."teacherMembershipId"
      WHERE student.id IS NULL
        OR teacher.id IS NULL
        OR student."memberRole" <> 'student'
        OR teacher."memberRole" NOT IN ('teacher', 'school_principal', 'organization_admin')
        OR student."organizationId" <> teacher."organizationId"
    `
    expect(await prisma.milestone.count()).toBe(1)
    expect(invalid).toEqual([])
  })

  it('team problem-list attribution references existing users', async () => {
    const invalid = await prisma.$queryRaw<Array<{ id: number | string }>>`
      SELECT item.id
      FROM "TeamProblemList" item
      LEFT JOIN "User" u ON u.id::text = item."addedBy"
      WHERE u.id IS NULL
    `
    expect(await prisma.teamProblemList.count()).toBe(1)
    expect(invalid).toEqual([])
  })
})
