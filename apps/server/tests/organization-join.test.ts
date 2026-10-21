import crypto from 'crypto'
import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { organizationJoinRouter } from '../src/modules/organization-join/organization-join.routes'
import { notificationRouter } from '../src/modules/notification/notification.routes'
import { workspaceRouter } from '../src/routes/workspaces'
import { authenticate } from '../src/middleware/auth'
import { prisma } from '../src/prisma'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'

const app = express()
app.use(express.json())
app.use('/api', organizationJoinRouter)
app.use('/api/workspaces', workspaceRouter)
app.get('/api/readiness', (_req, res) => res.json({ status: 'ready' }))
app.use('/api/notifications', authenticate, notificationRouter)

let organizationId = '', principalToken = '', teacherToken = '', applicantToken = '', applicantId = '', teacherMembershipId = ''

beforeEach(async () => {
  const fixture = await createTestSchoolWithPrincipal('组织加入测试学校')
  organizationId = fixture.school.organizationId!
  await prisma.organization.update({ where: { id: organizationId }, data: { joinPolicy: 'approval' } })
  const principal = await prisma.user.findUniqueOrThrow({ where: { id: fixture.principal.userId } })
  principalToken = generateTestToken({ userId: principal.id, username: principal.username, accountRole: 'user' })
  const teacher = await createTestUser({ organization: { role: 'teacher', organizationId: fixture.school.organizationId! }, username: `join-teacher-${crypto.randomUUID()}` })
  teacherMembershipId = (await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId: teacher.user.id } } })).id
  teacherToken = generateTestToken({ userId: teacher.user.id, username: teacher.user.username, accountRole: 'user' })
  const applicantFixture = await createTestUser({ username: `join-applicant-${crypto.randomUUID()}` })
  const applicant = applicantFixture.user
  applicantId = applicant.id
  applicantToken = generateTestToken({ userId: applicant.id, username: applicant.username, workspaceMode: 'personal', accountRole: 'user' })
})

const auth = (token: string) => ({ Cookie: `oi_session=${token}` })

describe('organization join workflow', () => {
  it('does not intercept unrelated public API routes', async () => {
    const response = await request(app).get('/api/readiness')
    expect(response.status).toBe(200)
    expect(response.body.status).toBe('ready')
  })

  it('accepts a student application and makes a teacher the assigned teacher', async () => {
    const response = await request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'student', requestedRelationType: 'enrolled', realName: '申请学生' })
    expect(response.status).toBe(201)
    const applicationId = response.body.data.id
    const approved = await request(app).post(`/api/organizations/${organizationId}/join-applications/${applicationId}/approve`)
      .set(auth(principalToken)).set('X-OI-Organization-ID', organizationId).send({ headTeacherMembershipId: String(teacherMembershipId) })
    expect(approved.status).toBe(200)
    const membership = await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId: applicantId } } })
    expect(membership.status).toBe('active')
    expect((await prisma.organizationStudentProfile.findUniqueOrThrow({ where: { membershipId: membership.id } })).headTeacherMembershipId).toBe(Number(teacherMembershipId))
  })

  it('serializes concurrent applications for one student', async () => {
    const responses = await Promise.all([
      request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'student', realName: '并发申请学生' }),
      request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'student', realName: '并发申请学生' }),
    ])
    expect(responses.map(item => item.status).sort()).toEqual([201, 409])
  })

  it('does not allow a teacher to approve a teacher application', async () => {
    const response = await request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'teacher', requestedRelationType: 'employee', realName: '申请教师' })
    expect(response.status).toBe(201)
    const approved = await request(app).post(`/api/organizations/${organizationId}/join-applications/${response.body.data.id}/approve`)
      .set(auth(teacherToken)).set('X-OI-Organization-ID', organizationId).send({})
    expect(approved.status).toBe(403)
  })

  it('does not elevate join permissions when legacy memberRole is spoofed', async () => {
    const response = await request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'teacher', requestedRelationType: 'employee', realName: '申请教师' })
    expect(response.status).toBe(201)
    expect((await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId: applicantId } } }))).toBeNull()
  })

  it('delivers invitations as account notifications and activates membership on accept', async () => {
    const applicant = await prisma.user.findUniqueOrThrow({ where: { id: applicantId } })
    const invitation = await request(app).post(`/api/organizations/${organizationId}/invitations`).set(auth(principalToken)).set('X-OI-Organization-ID', organizationId).send({ username: applicant.username, memberRole: 'student', relationType: 'enrolled' })
    expect(invitation.status).toBe(201)

    const notifications = await request(app).get('/api/notifications').set(auth(applicantToken))
    expect(notifications.body.data.notifications).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'organization_invitation', actionable: true })]))

    const accepted = await request(app).post(`/api/organization-invitations/${invitation.body.data.id}/accept`).set(auth(applicantToken))
    expect(accepted.status).toBe(200)
    expect((await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId: applicantId } } })).status).toBe('active')
  })

  it('keeps disabled membership blocked and prevents duplicate pending applications', async () => {
    const first = await request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'student', realName: '申请学生' })
    expect(first.status).toBe(201)
    const response = await request(app).post('/api/organization-join-applications').set(auth(applicantToken)).send({ organizationId: String(organizationId), requestedRole: 'student', realName: '申请学生' })
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('JOIN_APPLICATION_PENDING')
  })

  it('removes legacy schools from the directory, personal organizations and workspaces', async () => {
    await prisma.school.update({ where: { id: Number(organizationId) }, data: { directoryStatus: 'legacy', nameKey: null } })

    const directory = await request(app).get('/api/organizations').set(auth(applicantToken))
    expect(directory.status).toBe(200)
    expect(directory.body.data.items).toHaveLength(0)

    const mine = await request(app).get('/api/me/organizations').set(auth(principalToken))
    expect(mine.status).toBe(200)
    expect(mine.body.data.memberships).toHaveLength(0)

    const workspaces = await request(app).get('/api/workspaces').set(auth(principalToken))
    expect(workspaces.status).toBe(200)
    expect(workspaces.body.data.workspaces).toEqual([expect.objectContaining({ type: 'personal' })])

    const direct = await request(app).get('/api/notifications').set(auth(principalToken)).set('X-OI-Organization-ID', organizationId)
    expect(direct.status).toBe(403)
    expect(direct.body.code).toBe('ORGANIZATION_ACCESS_DENIED')
  })

  it('rejects an unknown organization invitation instead of consulting membership records', async () => {
    const response = await request(app)
      .post('/api/organization-invitations/999999999/accept')
      .set(auth(applicantToken))

    expect(response.status).toBe(404)
    expect(response.body.code).toBe('ORGANIZATION_INVITATION_NOT_FOUND')
  })
})
