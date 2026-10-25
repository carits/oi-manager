import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()
let ORGANIZATION_ID: number
let SCHOOL_ID: number
const PASSWORD = '123456'

const contestData = [
  { id: 'contest-1', title: '2024寒假训练赛第一场', date: '2024-01-15', type: 'training', countRating: false },
  { id: 'contest-2', title: '2024寒假训练赛第二场', date: '2024-01-22', type: 'training', countRating: false },
  { id: 'contest-3', title: '2024春季模拟赛第一场', date: '2024-02-15', type: 'mock', countRating: true },
  { id: 'contest-4', title: '2024春季模拟赛第二场', date: '2024-03-01', type: 'mock', countRating: true },
  { id: 'contest-5', title: '2024春季模拟赛第三场', date: '2024-03-15', type: 'mock', countRating: true },
  { id: 'contest-6', title: '2024省选模拟赛', date: '2024-04-01', type: 'official', countRating: true },
]

const userIds = new Map<string, number>()

function userId(username: string): number {
  const id = userIds.get(username)
  if (id === undefined) throw new Error(`尚未创建种子用户：${username}`)
  return id
}

async function upsertUser(username: string, role: string, passwordHash: string, extra: { phone?: string; email?: string } = {}) {
  const user = await prisma.user.upsert({
    where: { username },
    update: { role, status: 'active' },
    create: {
      username, passwordHash, role, status: 'active',
      phone: extra.phone, email: extra.email,
    },
  })
  userIds.set(username, user.id)
  return user
}

async function upsertMembership(username: string, role: 'school_principal' | 'teacher' | 'student') {
  const membership = await prisma.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: ORGANIZATION_ID, userId: userId(username) } },
    update: { memberRole: role, relationType: role === 'student' ? 'enrolled' : 'employee', status: 'active' },
    create: {
      organizationId: ORGANIZATION_ID, userId: userId(username),
      memberRole: role, relationType: role === 'student' ? 'enrolled' : 'employee',
      status: 'active', joinedAt: new Date(),
    },
  })
  await prisma.organizationMembershipRole.upsert({
    where: { membershipId_roleKey: { membershipId: membership.id, roleKey: role } },
    update: {},
    create: { membershipId: membership.id, roleKey: role, source: 'seed' },
  })
  return membership
}

async function upsertTeacher(username: string, name: string, title: string, passwordHash: string, role: 'school_principal' | 'teacher' = 'teacher') {
  const index = Number(username.replace(/\D/g, '')) || 1
  await upsertUser(username, 'user', passwordHash, {
    phone: `1390000000${index - 1}`,
    email: `${username}@example.com`,
  })
  const membership = await upsertMembership(username, role)
  await prisma.organizationTeacherProfile.upsert({
    where: { membershipId: membership.id },
    update: { name, title, status: 'active' },
    create: {
      id: `seed-teacher-profile-${username}`, membershipId: membership.id,
      name, title, email: `${username}@example.com`, phone: `1390000000${index - 1}`, status: 'active',
    },
  })
  return membership
}

async function upsertStudent(
  username: string,
  name: string,
  index: number,
  passwordHash: string,
  headTeacherMembershipId: number,
) {
  await upsertUser(username, 'user', passwordHash, {
    phone: `138${String(index).padStart(8, '0')}`,
    email: `${username}@example.com`,
  })
  const membership = await upsertMembership(username, 'student')
  const profile = await prisma.organizationStudentProfile.upsert({
    where: { membershipId: membership.id },
    update: { name, headTeacherMembershipId, status: 'active' },
    create: {
      membershipId: membership.id, name,
      gender: index % 3 === 0 ? '女' : '男', enrollmentYear: 2025 - (index % 6),
      targetContest: 'NOIP', rating: 1180 + (index * 17) % 80,
      headTeacherMembershipId, status: 'active',
    },
  })
  return { userId: userId(username), membership, profile, username, name }
}

async function upsertTeamMember(teamId: number, memberUserId: number, userType: string, role: string, status = 'active', invitedBy?: number) {
  return prisma.teamMember.upsert({
    where: { teamId_userId_userType: { teamId, userId: memberUserId, userType } },
    update: { role, status },
    create: {
      id: `seed-team-member-${teamId}-${memberUserId}`, teamId, userId: memberUserId,
      userType, role, status, joinedAt: status === 'active' ? new Date() : undefined,
      invitedBy: invitedBy === undefined ? undefined : String(invitedBy),
    },
  })
}

async function main() {
  console.log('Seeding current organization model...')
  const passwordHash = await bcrypt.hash(PASSWORD, 10)

  const existingOrganization = await prisma.organization.findFirst({
    where: { name: '第一中学', type: 'school' },
  })
  const organization = existingOrganization
    ? await prisma.organization.update({
        where: { id: existingOrganization.id },
        data: { status: 'active', joinPolicy: 'invite_only' },
      })
    : await prisma.organization.create({
        data: {
          name: '第一中学', type: 'school', status: 'active', joinPolicy: 'invite_only',
          announcement: '# 欢迎来到第一中学\n\n这是一所信息学竞赛重点学校。',
        },
      })
  ORGANIZATION_ID = organization.id
  SCHOOL_ID = organization.id
  await prisma.school.upsert({
    where: { id: SCHOOL_ID },
    update: { name: '第一中学', nameKey: '第一中学', status: 'active', directoryStatus: 'verified' },
    create: {
      id: SCHOOL_ID, name: '第一中学', nameKey: '第一中学', status: 'active', directoryStatus: 'verified',
    },
  })

  await upsertUser('admin', 'super_admin', passwordHash, { phone: '13800000000', email: 'admin@example.com' })
  await upsertUser('platform_admin', 'platform_admin', passwordHash, { phone: '13800000001', email: 'platform_admin@example.com' })

  const principal = await upsertTeacher('teacher1', '张老师', '主教练', passwordHash, 'school_principal')
  const teacher2 = await upsertTeacher('teacher2', '李老师', '副教练', passwordHash)
  const teacher3 = await upsertTeacher('teacher3', '王老师', '教练', passwordHash)
  await prisma.school.update({ where: { id: SCHOOL_ID }, data: { currentPrincipalMembershipId: principal.id } })

  async function upsertTeam(name: string, description: string, isPublic: boolean) {
    const existing = await prisma.team.findFirst({ where: { name, organizationId: ORGANIZATION_ID } })
    const data = { name, description, organizationId: ORGANIZATION_ID, scope: 'campus', isPublic }
    return existing
      ? prisma.team.update({ where: { id: existing.id }, data })
      : prisma.team.create({ data })
  }
  const teams = [
    await upsertTeam('提高班', '信息学竞赛提高班', true),
    await upsertTeam('基础班', '信息学竞赛基础班', true),
    await upsertTeam('竞赛队', '信息学竞赛主力队', false),
  ]

  await upsertTeamMember(teams[0].id, userId('teacher1'), 'teacher', 'owner')
  await upsertTeamMember(teams[1].id, userId('teacher2'), 'teacher', 'owner')
  await upsertTeamMember(teams[2].id, userId('teacher1'), 'teacher', 'owner')
  await upsertTeamMember(teams[2].id, userId('teacher3'), 'teacher', 'admin', 'active', userId('teacher1'))

  const students = []
  const teachers = [principal, teacher2, teacher3]
  for (let index = 1; index <= 25; index++) {
    const student = await upsertStudent(`student${index}`, `学生${String(index).padStart(2, '0')}`, index, passwordHash, teachers[index % teachers.length].id)
    students.push(student)
    if (index <= 8) await upsertTeamMember(teams[0].id, student.userId, 'student', 'member', 'active', userId('teacher1'))
    else if (index <= 16) await upsertTeamMember(teams[1].id, student.userId, 'student', 'member', 'active', userId('teacher2'))
    else if (index <= 20) await upsertTeamMember(teams[0].id, student.userId, 'student', 'member', 'pending', userId('teacher1'))
    else {
      await prisma.teamJoinRequest.upsert({
        where: { teamId_userId: { teamId: teams[1].id, userId: student.userId } },
        update: { status: 'pending' },
        create: { id: `seed-join-${teams[1].id}-${student.userId}`, teamId: teams[1].id, userId: student.userId, status: 'pending', message: '我想加入基础班学习' },
      })
    }
  }
  for (const student of students.slice(0, 3)) {
    await upsertTeamMember(teams[2].id, student.userId, 'student', 'member', 'active', userId('teacher1'))
  }

  await upsertStudent('student', '测试同学', 100, passwordHash, principal.id)
  await upsertStudent('personal_student1', '个人模式同学', 101, passwordHash, principal.id)

  for (const [contestIndex, item] of contestData.entries()) {
    const existingContest = await prisma.contest.findFirst({
      where: { title: item.title, teamId: teams[0].id },
    })
    const contest = existingContest ?? await prisma.contest.create({
      data: {
        title: item.title, description: item.title, contestDate: new Date(item.date),
        status: 'finished', type: item.type, countRating: item.countRating, scope: 'public', teamId: teams[0].id,
      },
    })
    const ranked = [...students].sort((a, b) => b.profile.rating - a.profile.rating)
    for (const [rankIndex, student] of ranked.entries()) {
      const rank = rankIndex + 1
      const ratingBefore = student.profile.rating + contestIndex * 5
      const ratingChange = Math.max(-10, 20 - rank)
      await prisma.contestResult.upsert({
        where: { contestId_studentProfileId: { contestId: contest.id, studentProfileId: student.profile.id } },
        update: {},
        create: {
          id: `seed-result-${contest.id}-${student.profile.id}`, contestId: contest.id,
          studentProfileId: student.profile.id, studentNameSnapshot: student.name,
          usernameSnapshot: student.username, rank, score: Math.max(0, 105 - rank * 4),
          ratingBefore, ratingAfter: ratingBefore + ratingChange, ratingChange,
        },
      })
    }
  }

  for (const student of students.slice(0, 5)) {
    const existingMilestone = await prisma.milestone.findFirst({
      where: { studentMembershipId: student.membership.id, title: '入班' },
    })
    if (!existingMilestone) {
      await prisma.milestone.create({
        data: {
          studentMembershipId: student.membership.id,
          teacherMembershipId: principal.id, studentNameSnapshot: student.name, teacherNameSnapshot: '张老师',
          title: '入班', description: '正式加入信息学竞赛提高班',
          milestoneDate: new Date('2024-01-01'), type: 'entry',
        },
      })
    }
  }

  const users = await prisma.user.findMany({ select: { id: true } })
  for (const user of users) {
    await prisma.personalProfile.upsert({ where: { userId: user.id }, update: {}, create: { userId: user.id } })
  }

  console.log(`Seeding completed: users=${users.length}, students=${students.length + 2}, contests=${contestData.length}`)
}

main()
  .catch(error => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => prisma.$disconnect())
