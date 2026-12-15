import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { prisma } from '../src/prisma'

const app = createTestApp()

const tokenFor = (user: Awaited<ReturnType<typeof createTestUser>>) => generateTestToken({
  userId: user.user.id,
  username: user.user.username,
  accountRole: user.user.accountRole,
})

describe('组织学员详情与档案并发控制', () => {
  let schoolA: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
  let schoolB: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
  let studentA: Awaited<ReturnType<typeof createTestUser>>
  let studentB: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    schoolA = await createTestSchoolWithPrincipal('学员详情隔离学校 A')
    schoolB = await createTestSchoolWithPrincipal('学员详情隔离学校 B')
    studentA = await createTestUser({ organization: { role: 'student', organizationId: schoolA.school.id } })
    studentB = await createTestUser({ organization: { role: 'student', organizationId: schoolB.school.id } })
  })

  it('按成员 ID 读取详情时强制组织隔离', async () => {
    const principalToken = tokenFor(await createTestUser({
      organization: { role: 'school_principal', organizationId: schoolA.school.id },
    }))

    const own = await request(app)
      .get(`/api/organizations/${schoolA.school.id}/members/learners/${studentA.organization!.membershipId}/detail`)
      .set('Cookie', `oi_session=${principalToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(own.status).toBe(200)
    expect(own.body.data.membershipId).toBe(studentA.organization!.membershipId)
    const membership = await prisma.organizationMembership.findUniqueOrThrow({ where: { id: studentA.organization!.membershipId } })
    expect(own.body.data.joinedAt).toBe(membership.joinedAt!.toISOString())
    expect(own.body.data.canManageCoaches).toBe(true)
    expect(own.body.data.summary).toEqual({ assignments: [], trainings: [], auditEvents: [] })

    const crossOrganization = await request(app)
      .get(`/api/organizations/${schoolA.school.id}/members/learners/${studentB.organization!.membershipId}/detail`)
      .set('Cookie', `oi_session=${principalToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(crossOrganization.status).toBe(404)

    const studentWithGrade = await createTestUser({
      organization: { role: 'student', organizationId: schoolA.school.id },
    })
    await prisma.organizationStudentProfile.update({
      where: { id: studentWithGrade.organization!.studentProfileId! },
      data: { enrollmentYear: 2024 },
    })
    const unconfiguredGrade = await request(app)
      .get(`/api/organizations/${schoolA.school.id}/members/students`)
      .query({ grade: '未设置', page: 1, pageSize: 20 })
      .set('Cookie', `oi_session=${principalToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(unconfiguredGrade.status).toBe(200)
    const filteredMembershipIds = unconfiguredGrade.body.data.data.map((item: { membershipId: number }) => item.membershipId)
    expect(filteredMembershipIds).toContain(studentA.organization!.membershipId)
    expect(filteredMembershipIds).not.toContain(studentWithGrade.organization!.membershipId)
  })

  it('近期行动只读取当前组织和原资源权限内的事实，不返回成绩或未过滤总数', async () => {
    const manager = await createTestUser({ organization: { role: 'school_principal', organizationId: schoolA.school.id } })
    const now = Date.now()
    const ownAssignment = await prisma.assignment.create({ data: {
      organizationId: schoolA.school.id, createdByMembershipId: manager.organization!.membershipId,
      title: '当前组织作业行动', status: 'OPEN', openAt: new Date(now - 60_000),
      dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    } })
    const foreignAssignment = await prisma.assignment.create({ data: {
      organizationId: schoolB.school.id, createdByMembershipId: schoolB.principal.membershipId,
      title: '其他组织隐藏作业', status: 'OPEN', openAt: new Date(now - 60_000),
      dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    } })
    const foreignMembership = await prisma.organizationMembership.create({ data: {
      organizationId: schoolB.school.id, userId: studentA.user.id, memberRole: 'student', relationType: 'enrolled', status: 'active',
    } })
    for (const [assignment, membershipId] of [[ownAssignment, studentA.organization!.membershipId], [foreignAssignment, foreignMembership.id]] as const) {
      await prisma.assignmentRecipient.create({ data: {
        assignmentId: assignment.id, userId: studentA.user.id, membershipId,
        dueAtEffective: assignment.dueAt, closeAtEffective: assignment.closeAt,
      } })
    }
    const response = await request(app)
      .get('/api/organizations/' + schoolA.school.id + '/members/learners/' + studentA.organization!.membershipId + '/detail')
      .set('Cookie', 'oi_session=' + tokenFor(manager)).set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(response.status).toBe(200)
    expect(response.body.data.summary.assignments).toEqual([{
      id: ownAssignment.id, title: ownAssignment.title, status: 'OPEN', learnerStatus: 'ASSIGNED', dueAt: ownAssignment.dueAt.toISOString(),
    }])
    expect(response.body.data.summary.trainings).toEqual([])
    expect(JSON.stringify(response.body.data.summary)).not.toContain(foreignAssignment.title)
    expect(response.body.data.summary).not.toHaveProperty('assignmentCount')
    expect(response.body.data.summary.assignments[0]).not.toHaveProperty('score')
  })

  it('使用 expectedVersion 更新档案并拒绝过期版本', async () => {
    const principalToken = tokenFor(await createTestUser({
      organization: { role: 'school_principal', organizationId: schoolA.school.id },
    }))
    const profileId = studentA.organization!.studentProfileId!
    const update = await request(app)
      .put(`/api/organizations/${schoolA.school.id}/members/students/${profileId}`)
      .set('Cookie', `oi_session=${principalToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ name: '版本更新后的学员', expectedVersion: 0 })
    expect(update.status).toBe(200)

    const persisted = await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { id: profileId } })
    expect(persisted.name).toBe('版本更新后的学员')
    expect(persisted.coachAssignmentVersion).toBe(1)

    const stale = await request(app)
      .put(`/api/organizations/${schoolA.school.id}/members/students/${profileId}`)
      .set('Cookie', `oi_session=${principalToken}`)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ name: '不应覆盖', expectedVersion: 0 })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('LEARNER_PROFILE_VERSION_CONFLICT')
    expect((await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { id: profileId } })).name).toBe('版本更新后的学员')
  })
  it('组织档案更新不会修改跨组织账号凭据或全局状态', async () => {
    const principalToken = tokenFor(await createTestUser({ organization: { role: 'school_principal', organizationId: schoolA.school.id } }))
    const target = await prisma.user.findUniqueOrThrow({ where: { id: studentA.user.id }, select: { passwordHash: true, sessionVersion: true, status: true } })
    const profileId = studentA.organization!.studentProfileId!
    const response = await request(app)
      .put('/api/organizations/' + schoolA.school.id + '/members/students/' + profileId)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ name: '仅修改组织档案', password: '不应被接受', status: 'disabled', sessionVersion: 99 })
    expect(response.status).toBe(422)
    const persisted = await prisma.user.findUniqueOrThrow({ where: { id: studentA.user.id }, select: { passwordHash: true, sessionVersion: true, status: true } })
    expect(persisted).toEqual(target)
    expect((await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { id: profileId } })).name).toBe('Test student')
  })

  it('归档与恢复同时维护成员状态和档案状态，并保留分离语义', async () => {
    const principalToken = tokenFor(await createTestUser({ organization: { role: 'school_principal', organizationId: schoolA.school.id } }))
    const profileId = studentA.organization!.studentProfileId!
    const membershipId = studentA.organization!.membershipId
    const archive = await request(app).delete('/api/organizations/' + schoolA.school.id + '/members/students/' + profileId).set('Cookie', 'oi_session=' + principalToken).set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(archive.status).toBe(200)
    expect(archive.body.data.archived).toBe(true)
    const archived = await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { id: profileId }, include: { Membership: true } })
    expect(archived.status).toBe('archived')
    expect(archived.Membership.status).toBe('archived')
    const restore = await request(app).post('/api/organizations/' + schoolA.school.id + '/members/students/' + profileId + '/restore').set('Cookie', 'oi_session=' + principalToken).set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(restore.status).toBe(200)
    expect(restore.body.data.restored).toBe(true)
    const restored = await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { id: profileId }, include: { Membership: true } })
    expect(restored.status).toBe('active')
    expect(restored.Membership.id).toBe(membershipId)
    expect(restored.Membership.status).toBe('active')
  })


  it('待分配链接只列出本组织正常且无在任主教练的学员，完成分配后两处同步清空', async () => {
    const organizationId = schoolA.school.id
    const manager = await createTestUser({ organization: { role: 'school_principal', organizationId } })
    const coach = await createTestUser({ organization: { role: 'teacher', organizationId } })
    const assigned = await createTestUser({ organization: { role: 'student', organizationId } })
    const disabled = await createTestUser({ organization: { role: 'student', organizationId } })
    await prisma.organizationMembership.update({ where: { id: disabled.organization!.membershipId }, data: { status: 'disabled' } })
    const learnerMembershipId = studentA.organization!.membershipId
    const coachMembershipId = coach.organization!.membershipId
    const assignment = { organizationId, coachMembershipId, assignedByMembershipId: manager.organization!.membershipId }
    await prisma.organizationLearnerCoachAssignment.createMany({ data: [
      { ...assignment, learnerMembershipId: assigned.organization!.membershipId, assignmentType: 'primary' },
      { ...assignment, learnerMembershipId, coachMembershipId: manager.organization!.membershipId, assignmentType: 'collaborator' },
    ] })
    const base = '/api/organizations/' + organizationId + '/members'
    const headers = { Cookie: 'oi_session=' + tokenFor(manager), 'X-OI-Organization-ID': String(organizationId) }
    const inbox = async () => (await request(app).get(base + '/inbox').set(headers).expect(200)).body.data
    const first = await inbox()
    expect(first.unassignedLearnerCount).toBe(1)
    const task = first.tasks.find((item: { kind: string }) => item.kind === 'unassigned_learner')
    const query = new URL(task.href, 'https://example.org').searchParams
    expect(query.get('coach')).toBe('unassigned')
    expect(query.get('status')).toBe('active')
    query.delete('tab')
    const students = async () => (await request(app).get(base + '/students?' + query).set(headers).expect(200)).body.data
    expect((await students()).data).toEqual([expect.objectContaining({ membershipId: learnerMembershipId })])
    await request(app).post(base + '/learners/' + learnerMembershipId + '/coaches').set(headers)
      .send({ learnerMembershipId, coachMembershipId, assignmentType: 'primary', expectedAssignmentVersion: 0, reason: '确定主教练' })
      .expect(200)
    expect((await inbox()).unassignedLearnerCount).toBe(0)
    expect((await students()).total).toBe(0)
    query.set('status', 'disabled')
    expect((await students()).data).toEqual([expect.objectContaining({ membershipId: disabled.organization!.membershipId })])
  })

  it('创建、查询和结束教练归属时使用成员版本并保持组织隔离', async () => {
    const principalToken = tokenFor(await createTestUser({ organization: { role: 'school_principal', organizationId: schoolA.school.id } }))
    const coach = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.school.id } })
    const learnerMembershipId = studentA.organization!.membershipId
    const coachMembershipId = coach.organization!.membershipId
    const base = '/api/organizations/' + schoolA.school.id + '/members/learners/' + learnerMembershipId + '/coaches'
    const foreignCoach = await createTestUser({ organization: { role: 'teacher', organizationId: schoolB.school.id } })
    const foreign = await request(app).post(base)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ learnerMembershipId, coachMembershipId: foreignCoach.organization!.membershipId, assignmentType: 'primary', expectedAssignmentVersion: 0, reason: '跨组织教练不应被接受' })
    expect(foreign.status).toBe(400)
    const created = await request(app).post(base)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ learnerMembershipId, coachMembershipId, assignmentType: 'primary', expectedAssignmentVersion: 0, reason: '阶段训练主教练' })
    expect(created.status).toBe(200)
    expect(created.body.data).toMatchObject({ learnerMembershipId, coachMembershipId, assignmentType: 'primary', status: 'active' })
    const listed = await request(app).get(base)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(listed.status).toBe(200)
    expect(listed.body.data.assignmentVersion).toBe(1)
    expect(listed.body.data.items).toEqual([expect.objectContaining({ id: created.body.data.id, status: 'active' })])
    const stale = await request(app).post(base)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ learnerMembershipId, coachMembershipId, assignmentType: 'collaborator', expectedAssignmentVersion: 0 })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('COACH_ASSIGNMENT_VERSION_CONFLICT')
    const ended = await request(app).delete(base + '/' + created.body.data.id)
      .set('Cookie', 'oi_session=' + principalToken)
      .set('X-OI-Organization-ID', String(schoolA.school.id))
      .send({ expectedAssignmentVersion: 1, reason: '阶段结束' })
    expect(ended.status).toBe(200)
    expect(ended.body.data).toMatchObject({ id: created.body.data.id, status: 'ended' })
  })

  it('普通教练可以看到自己主教练名下的学员', async () => {
    const coach = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.school.id } })
    const assigned = await createTestUser({
      organization: {
        role: 'student',
        organizationId: schoolA.school.id,
        headTeacherMembershipId: coach.organization!.membershipId,
      },
    })
    const response = await request(app)
      .get('/api/organizations/' + schoolA.school.id + '/members/students')
      .set('Cookie', 'oi_session=' + tokenFor(coach))
      .set('X-OI-Organization-ID', String(schoolA.school.id))
    expect(response.status).toBe(200)
    const ids = response.body.data.data.map((item: { membershipId: number }) => item.membershipId)
    expect(ids).toContain(assigned.organization!.membershipId)
    expect(ids).not.toContain(studentB.organization!.membershipId)
  })

})
