import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'
import { prisma } from '../src/prisma'

const app = createTestApp()
const schoolId = 42
const principalId = 42
const principalMembershipId = 42
const slug = 'school-42'

async function resetSequences() {
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"User"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "User"))`)
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"Organization"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "Organization"))`)
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"OrganizationMembership"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "OrganizationMembership"))`)
}

async function school(joinPolicy: 'invite_only' | 'open' | 'approval' = 'invite_only') {
  await prisma.organization.create({ data: { id: schoolId, name: '注册测试学校', type: 'school', status: 'active', joinPolicy } })
  await prisma.user.create({ data: { id: principalId, username: 'registration-principal', passwordHash: 'not-used', role: 'user', status: 'active' } })
  await prisma.organizationMembership.create({ data: {
    id: principalMembershipId, organizationId: schoolId, userId: principalId,
    memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date(),
  } })
  await prisma.organizationMembershipRole.create({ data: { membershipId: principalMembershipId, roleKey: 'school_principal' } })
  await prisma.organizationTeacherProfile.create({ data: {
    id: crypto.randomUUID(), membershipId: principalMembershipId, name: '测试负责人', status: 'active',
  } })
  await prisma.school.create({ data: {
    id: schoolId, name: '注册测试学校', directoryStatus: 'verified', status: 'active',
    currentPrincipalMembershipId: principalMembershipId,
  } })
  await prisma.organizationBranding.create({ data: { organizationId: schoolId, slug } })
  await resetSequences()
  const token = generateTestToken({ userId: principalId, username: 'registration-principal', accountRole: 'user' })
  return { token }
}

async function accessibleCaptcha(agent: ReturnType<typeof request.agent>, purpose: 'register' | 'login' | 'recovery', schoolSlug?: string) {
  const response = await agent.post('/api/auth/captcha').send({
    purpose, accessible: true, ...(schoolSlug ? { slug: schoolSlug } : {}),
  })
  expect(response.status).toBe(200)
  const match = response.body.data.accessiblePrompt.match(/(\d+) \+ (\d+)/)
  expect(match).toBeTruthy()
  return { challengeId: response.body.data.challengeId, answer: String(Number(match[1]) + Number(match[2])) }
}

beforeEach(async () => { await resetSequences() })

describe('组织接入与统一注册', () => {
  it('approval 注册只创建待处理申请，不授予组织成员权限；申请人可以撤销', async () => {
    await school('approval')
    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register', slug)
    const registered = await agent.post('/api/auth/register').send({
      username: 'approval_registration_student', password: 'password123', captcha,
      context: { kind: 'organization', slug, join: { mode: 'open', realName: '待审核学员', requestedRole: 'student', message: '申请加入' } },
    })
    expect(registered.status).toBe(200)
    const userId = registered.body.data.userId
    expect(await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: schoolId, userId } },
    })).toBeNull()
    const application = await prisma.organizationJoinApplication.findFirstOrThrow({
      where: { organizationId: schoolId, userId },
    })
    expect(application).toMatchObject({ status: 'pending', requestedRole: 'student' })
    const cancelled = await agent.post('/api/organization-join-applications/' + application.id + '/cancel').send({})
    expect(cancelled.status).toBe(200)
    expect((await prisma.organizationJoinApplication.findUniqueOrThrow({ where: { id: application.id } })).status).toBe('cancelled')
    expect(await prisma.organizationMembership.findUnique({
      where: { organizationId_userId: { organizationId: schoolId, userId } },
    })).toBeNull()
  })

  it('培训机构没有 School 记录时仍可访问入口并完成学员注册', async () => {
    const organizationId = 44
    const slug = 'training-institution-44'
    await prisma.organization.create({ data: { id: organizationId, name: '阶段训练机构', type: 'training_institution', status: 'active', joinPolicy: 'open' } })
    await prisma.organizationInstitutionProfile.create({ data: { organizationId, shortName: '阶段训练', region: '湖南省/长沙市', educationFocus: '信息学竞赛', directoryStatus: 'verified' } })
    await prisma.organizationBranding.create({ data: { organizationId, slug } })

    const entry = await request(app).get('/api/public/organization-entries/' + slug)
    expect(entry.status).toBe(200)
    expect(entry.body.data).toMatchObject({ organizationId, organizationType: 'training_institution', slug, name: '阶段训练机构', joinPolicy: 'open' })
    expect(await prisma.school.findUnique({ where: { id: organizationId } })).toBeNull()

    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register', slug)
    const registered = await agent.post('/api/auth/register').send({
      username: 'training_learner', password: 'password123', captcha,
      context: { kind: 'organization', slug, join: { mode: 'open', realName: '机构学员', requestedRole: 'student' } },
    })
    expect(registered.status).toBe(200)
    expect(await prisma.organizationMembership.count({ where: { organizationId, userId: registered.body.data.userId, status: 'active' } })).toBe(1)
  })

  it('教练工作室没有 School 记录时仍可公开展示已核验入口', async () => {
    const organizationId = 45
    const slug = 'coach-studio-45'
    await prisma.organization.create({ data: { id: organizationId, name: '示例教练工作室', type: 'coach_studio', status: 'active', joinPolicy: 'invite_only' } })
    await prisma.organizationCoachStudioProfile.create({ data: { organizationId, shortName: '示例工作室', focus: '竞赛集训', directoryStatus: 'verified' } })
    await prisma.organizationBranding.create({ data: { organizationId, slug } })

    const entry = await request(app).get('/api/public/organization-entries/' + slug)
    expect(entry.status).toBe(200)
    expect(entry.body.data).toMatchObject({ organizationId, organizationType: 'coach_studio', slug, name: '示例教练工作室', joinPolicy: 'invite_only' })
    expect(await prisma.school.findUnique({ where: { id: organizationId } })).toBeNull()
  })

  it('公开学校入口只使用正式路径并返回学校品牌与加入策略', async () => {
    await school()
    const entry = await request(app).get('/api/public/organization-entries/' + slug)
    expect(entry.status).toBe(200)
    expect(entry.body.data).toMatchObject({
      organizationId: schoolId, slug, name: '注册测试学校', joinPolicy: 'invite_only',
    })
    expect((await request(app).get('/api/organization-entry/' + slug)).status).toBe(404)
  })

  it('拒绝没有验证码的注册，正确答案只核销一次并只显示一次恢复码', async () => {
    const agent = request.agent(app)
    const missing = await agent.post('/api/auth/register').send({
      username: 'new_student_one', password: 'password123', context: { kind: 'personal' },
    })
    expect(missing.status).toBe(422)
    const captcha = await accessibleCaptcha(agent, 'register')
    const registered = await agent.post('/api/auth/register').send({
      username: 'new_student_one', password: 'password123', captcha, context: { kind: 'personal' },
    })
    expect(registered.status).toBe(200)
    expect(registered.body.data.recoveryCodes).toHaveLength(8)
    expect(registered.body.data.accountRole).toBe('user')
    const replay = await agent.post('/api/auth/register').send({
      username: 'new_student_two', password: 'password123', captcha, context: { kind: 'personal' },
    })
    expect(replay.status).toBe(422)
    expect(await prisma.user.count({ where: { username: 'new_student_two' } })).toBe(0)
  })

  it('负责人修改分享地址后旧地址立即失效，当前地址仍可注册和使用邀请码', async () => {
    const { token } = await school()
    const headers = { Cookie: 'oi_session=' + token, 'X-OI-Organization-ID': String(schoolId) }
    await prisma.organization.create({ data: { id: 43, name: '其他学校', type: 'school', status: 'active' } })
    await prisma.organizationBranding.create({ data: { organizationId: 43, slug: 'taken-school-link' } })
    const conflict = await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug: 'taken-school-link', expectedVersion: 1 })
    expect(conflict.status).toBe(409)
    for (const reserved of ['login', 'personal', 'api']) {
      const invalid = await request(app).patch('/api/organizations/42/branding').set(headers)
        .send({ slug: reserved, expectedVersion: 1 })
      expect(invalid.status).toBe(422)
    }
    const first = await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug: 'first-high-school', expectedVersion: 1 })
    expect((await request(app).patch('/api/organizations/42/branding')
      .send({ slug: 'forbidden-link', expectedVersion: 1 })).status).toBe(401)
    expect(first.status).toBe(200)
    expect(first.body.data).toMatchObject({ slug: 'first-high-school', version: 2 })
    expect((await request(app).get('/api/public/organization-entries/' + slug)).status).toBe(404)
    const currentEntry = await request(app).get('/api/public/organization-entries/first-high-school')
    expect(currentEntry.status).toBe(200)
    expect(currentEntry.body.data.slug).toBe('first-high-school')
    const byId = await request(app).get('/api/public/organization-entries/by-organization/42')
    expect(byId.status).toBe(200)
    expect(byId.body.data.slug).toBe('first-high-school')
    const agent = request.agent(app)
    expect((await accessibleCaptcha(agent, 'register', 'first-high-school')).challengeId).toBeTruthy()

    const invitation = await request(app).post('/api/organizations/42/registration-invitations')
      .set(headers).send({ memberRole: 'student', count: 1 })
    expect(invitation.status).toBe(201)
    const invited = await prisma.user.create({ data: { username: 'new_link_invited', passwordHash: 'unused', role: 'user' } })
    const invitedToken = generateTestToken({ userId: invited.id, username: invited.username, accountRole: 'user' })
    const oldRedeem = await request(app).post('/api/organization-entries/' + slug + '/redeem-invitation')
      .set('Cookie', 'oi_session=' + invitedToken)
      .send({ invitationCode: invitation.body.data.invitations[0].code })
    expect(oldRedeem.status).toBe(404)
    const redeemed = await request(app).post('/api/organization-entries/first-high-school/redeem-invitation')
      .set('Cookie', 'oi_session=' + invitedToken)
      .send({ invitationCode: invitation.body.data.invitations[0].code })
    expect(redeemed.status).toBe(200)

    const second = await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug: 'another-school-link', expectedVersion: 2 })
    expect(second.status).toBe(200)
    expect((await request(app).get('/api/public/organization-entries/first-high-school')).status).toBe(404)
    const stale = await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug: 'stale-school-link', expectedVersion: 2 })
    expect(stale.status).toBe(409)
    expect((await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug: 'school-999', expectedVersion: 3 })).status).toBe(422)

    const restored = await request(app).patch('/api/organizations/42/branding').set(headers)
      .send({ slug, expectedVersion: 3 })
    expect(restored.status).toBe(200)
    expect((await request(app).get('/api/public/organization-entries/another-school-link')).status).toBe(404)
    expect((await request(app).get('/api/public/organization-entries/' + slug)).body.data.slug).toBe(slug)
  })

  it('公开注册即使伪造教师身份也只能以学生身份加入', async () => {
    await school('open')
    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register', slug)
    const response = await agent.post('/api/auth/register').send({
      username: 'forged_teacher_registration', password: 'password123', captcha,
      context: { kind: 'organization', slug, join: { mode: 'open', realName: '伪造教师', requestedRole: 'teacher', message: '' } },
    })
    expect(response.status).toBe(422)
    expect(await prisma.user.count({ where: { username: 'forged_teacher_registration' } })).toBe(0)
  })

  it('验证码错误三次后拒绝正确答案，图片答案不出现在响应中', async () => {
    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register')
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await agent.post('/api/auth/register').send({
        username: 'captcha_fail_user', password: 'password123',
        captcha: { ...captcha, answer: '-999' }, context: { kind: 'personal' },
      })
      expect(response.status).toBe(422)
    }
    const locked = await agent.post('/api/auth/register').send({
      username: 'captcha_fail_user', password: 'password123', captcha, context: { kind: 'personal' },
    })
    expect(locked.status).toBe(422)
    const image = await agent.post('/api/auth/captcha').send({ purpose: 'register' })
    expect(image.status).toBe(200)
    expect(image.body.data.imageDataUrl).toMatch(/^data:image\/png;base64,/)
    expect(image.body.data).not.toHaveProperty('answer')
  })

  it('学校邀请码只能核销一次，不能作为另一所学校的注册凭据', async () => {
    const { token } = await school()
    const created = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', String(schoolId))
      .send({ memberRole: 'student', count: 1 })
    expect(created.status).toBe(201)
    const code = created.body.data.invitations[0].code
    expect(await prisma.organizationRegistrationInvitation.findFirst({
      where: { organizationId: schoolId }, select: { tokenHash: true },
    })).not.toMatchObject({ tokenHash: code })

    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register', slug)
    const registered = await agent.post('/api/auth/register').send({
      username: 'school_student_one', password: 'password123', captcha,
      context: { kind: 'organization', slug, join: { mode: 'invite', invitationCode: code } },
    })
    expect(registered.status).toBe(200)
    const userId = registered.body.data.userId
    expect((await prisma.organizationMembership.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: schoolId, userId } },
    })).memberRole).toBe('student')

    const secondCaptcha = await accessibleCaptcha(agent, 'register', slug)
    const reused = await agent.post('/api/auth/register').send({
      username: 'school_student_two', password: 'password123', captcha: secondCaptcha,
      context: { kind: 'organization', slug, join: { mode: 'invite', invitationCode: code } },
    })
    expect(reused.status).toBe(409)
    expect(await prisma.user.count({ where: { username: 'school_student_two' } })).toBe(0)
  })

  it('同一邀请码并发兑换只有一次成功，错误学校不可核销', async () => {
    const { token } = await school()
    await prisma.organization.create({ data: { id: 43, name: '另一学校', type: 'school', status: 'active' } })
    await prisma.school.create({ data: { id: 43, name: '另一学校', directoryStatus: 'verified', status: 'active' } })
    await prisma.organizationBranding.create({ data: { organizationId: 43, slug: 'school-43' } })
    const issued = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'student', count: 1 })
    expect(issued.status).toBe(201)
    const code = issued.body.data.invitations[0].code

    const wrongSchoolAgent = request.agent(app)
    const wrongCaptcha = await accessibleCaptcha(wrongSchoolAgent, 'register', 'school-43')
    const wrongSchool = await wrongSchoolAgent.post('/api/auth/register').send({
      username: 'wrong_school_user', password: 'password123', captcha: wrongCaptcha,
      context: { kind: 'organization', slug: 'school-43', join: { mode: 'invite', invitationCode: code } },
    })
    expect(wrongSchool.status).toBe(409)
    expect(await prisma.user.count({ where: { username: 'wrong_school_user' } })).toBe(0)

    const firstUser = await prisma.user.create({ data: { username: 'redeem_first', passwordHash: 'unused', role: 'user' } })
    const secondUser = await prisma.user.create({ data: { username: 'redeem_second', passwordHash: 'unused', role: 'user' } })
    const one = generateTestToken({ userId: firstUser.id, username: firstUser.username, accountRole: 'user' })
    const two = generateTestToken({ userId: secondUser.id, username: secondUser.username, accountRole: 'user' })
    const [first, second] = await Promise.all([one, two].map(authToken =>
      request(app).post('/api/organization-entries/school-42/redeem-invitation')
        .set('Cookie', 'oi_session=' + authToken).send({ invitationCode: code })))
    expect([first.status, second.status].sort()).toEqual([200, 409])
    expect(await prisma.organizationMembership.count({ where: { organizationId: 42, userId: { in: [firstUser.id, secondUser.id] } } })).toBe(1)
  })

  it('撤销和过期的邀请码都不能再创建学校成员', async () => {
    const { token } = await school()
    const issue = async () => request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'student', count: 1 })
    const revoked = await issue()
    expect(revoked.status).toBe(201)
    const revokedId = revoked.body.data.invitations[0].id
    const revoke = await request(app).post('/api/organizations/42/registration-invitations/' + revokedId + '/revoke')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42').send({})
    expect(revoke.status).toBe(200)
    const expired = await issue()
    expect(expired.status).toBe(201)
    await prisma.organizationRegistrationInvitation.update({
      where: { id: expired.body.data.invitations[0].id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    })
    for (const [name, code] of [
      ['revoked_code_user', revoked.body.data.invitations[0].code],
      ['expired_code_user', expired.body.data.invitations[0].code],
    ]) {
      const agent = request.agent(app)
      const captcha = await accessibleCaptcha(agent, 'register', slug)
      const result = await agent.post('/api/auth/register').send({
        username: name, password: 'password123', captcha,
        context: { kind: 'organization', slug, join: { mode: 'invite', invitationCode: code } },
      })
      expect(result.status).toBe(409)
      expect(await prisma.user.count({ where: { username: name } })).toBe(0)
    }
  })

  it('已有其他学校成员可兑换第二所学校邀请码而不改变原成员关系', async () => {
    const { token } = await school()
    await prisma.organization.create({ data: { id: 43, name: '已有成员学校', type: 'school', status: 'active' } })
    await prisma.school.create({ data: { id: 43, name: '已有成员学校', directoryStatus: 'verified', status: 'active' } })
    const member = await prisma.user.create({ data: { username: 'second_school_member', passwordHash: 'unused', role: 'user' } })
    const oldMembership = await prisma.organizationMembership.create({ data: {
      organizationId: 43, userId: member.id, memberRole: 'student', relationType: 'enrolled',
      status: 'active', joinedAt: new Date(),
    } })
    const issued = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'student', count: 1 })
    expect(issued.status).toBe(201)
    const memberToken = generateTestToken({ userId: member.id, username: member.username, accountRole: 'user' })
    const result = await request(app).post('/api/organization-entries/school-42/redeem-invitation')
      .set('Cookie', 'oi_session=' + memberToken)
      .send({ invitationCode: issued.body.data.invitations[0].code })
    expect(result.status).toBe(200)
    expect((await prisma.organizationMembership.findUniqueOrThrow({ where: { id: oldMembership.id } })).status).toBe('active')
    expect(await prisma.organizationMembership.count({ where: { userId: member.id, status: 'active' } })).toBe(2)
  })

  it('一次性注册链接列表支持分页并返回准确总数', async () => {
    const { token } = await school()
    const created = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'student', count: 30 })
    expect(created.status).toBe(201)

    const pageOne = await request(app).get('/api/organizations/42/registration-invitations?page=1&pageSize=20')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
    expect(pageOne.status).toBe(200)
    expect(pageOne.body.data).toMatchObject({ page: 1, pageSize: 20, total: 30, totalPages: 2, hasMore: true })
    expect(pageOne.body.data.invitations).toHaveLength(20)

    const pageTwo = await request(app).get('/api/organizations/42/registration-invitations?page=2&pageSize=20')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
    expect(pageTwo.status).toBe(200)
    expect(pageTwo.body.data).toMatchObject({ page: 2, pageSize: 20, total: 30, totalPages: 2, hasMore: false })
    expect(pageTwo.body.data.invitations).toHaveLength(10)
    expect(new Set(pageOne.body.data.invitations.map((item: { id: number }) => item.id)).size).toBe(20)
    expect(new Set(pageTwo.body.data.invitations.map((item: { id: number }) => item.id)).size).toBe(10)
  })

  it('普通教师只能签发归属自己的学生码，不能签发教师码', async () => {
    await school()
    const teacher = await prisma.user.create({ data: { username: 'registration_teacher', passwordHash: 'unused', role: 'user' } })
    const membership = await prisma.organizationMembership.create({ data: {
      organizationId: schoolId, userId: teacher.id, memberRole: 'teacher',
      relationType: 'employee', status: 'active', joinedAt: new Date(),
    } })
    await prisma.organizationMembershipRole.create({ data: { membershipId: membership.id, roleKey: 'teacher' } })
    await prisma.organizationTeacherProfile.create({ data: {
      id: crypto.randomUUID(), membershipId: membership.id, name: '签发教师', status: 'active',
    } })
    const token = generateTestToken({ userId: teacher.id, username: teacher.username, accountRole: 'user' })
    const authorized = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'student', count: 1 })
    expect(authorized.status).toBe(201)
    const issued = await prisma.organizationRegistrationInvitation.findUniqueOrThrow({
      where: { id: authorized.body.data.invitations[0].id },
    })
    expect(issued.headTeacherMembershipId).toBe(membership.id)
    const forbidden = await request(app).post('/api/organizations/42/registration-invitations')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', '42')
      .send({ memberRole: 'teacher', count: 1 })
    expect(forbidden.status).toBe(403)
  })

  it('过期验证码和已使用恢复码不可复用', async () => {
    const agent = request.agent(app)
    const expired = await accessibleCaptcha(agent, 'register')
    await prisma.authCaptchaChallenge.update({
      where: { id: expired.challengeId }, data: { expiresAt: new Date(Date.now() - 1000) },
    })
    const rejected = await agent.post('/api/auth/register').send({
      username: 'captcha_expired_user', password: 'password123', captcha: expired,
      context: { kind: 'personal' },
    })
    expect(rejected.status).toBe(422)
    const valid = await accessibleCaptcha(agent, 'register')
    const created = await agent.post('/api/auth/register').send({
      username: 'recovery_reuse_user', password: 'password123', captcha: valid,
      context: { kind: 'personal' },
    })
    expect(created.status).toBe(200)
    const first = await accessibleCaptcha(agent, 'recovery')
    const recovered = await agent.post('/api/auth/recovery').send({
      username: 'recovery_reuse_user', recoveryCode: created.body.data.recoveryCodes[0],
      newPassword: 'firstReplacement123', captcha: first,
    })
    expect(recovered.status).toBe(200)
    const second = await accessibleCaptcha(agent, 'recovery')
    const replay = await agent.post('/api/auth/recovery').send({
      username: 'recovery_reuse_user', recoveryCode: created.body.data.recoveryCodes[0],
      newPassword: 'secondReplacement123', captcha: second,
    })
    expect(replay.status).toBe(403)
  })

  it('连续登录失败后要求验证码，正确密码不能绕过风险检查', async () => {
    const agent = request.agent(app)
    await prisma.user.create({ data: {
      username: 'login_risk_user', passwordHash: await bcrypt.hash('correct123', 10), role: 'user',
    } })
    for (let i = 0; i < 3; i++) {
      const failed = await agent.post('/api/auth/login').send({ username: 'login_risk_user', password: 'wrong123' })
      expect(failed.status).toBe(401)
    }
    const challenged = await agent.post('/api/auth/login').send({ username: 'login_risk_user', password: 'correct123' })
    expect(challenged.status).toBe(403)
    expect(challenged.body.code).toBe('CAPTCHA_REQUIRED')
    const captcha = await accessibleCaptcha(agent, 'login')
    const authenticated = await agent.post('/api/auth/login').send({
      username: 'login_risk_user', password: 'correct123', captcha,
    })
    expect(authenticated.status).toBe(200)
  })

  it('开放注册直接创建学校成员，恢复码可一次性重设密码', async () => {
    await school('open')
    const agent = request.agent(app)
    const captcha = await accessibleCaptcha(agent, 'register', slug)
    const registered = await agent.post('/api/auth/register').send({
      username: 'school_applicant', password: 'password123', captcha,
      context: { kind: 'organization', slug, join: {
        mode: 'open', realName: '注册学员', requestedRole: 'student',
      } },
    })
    expect(registered.status).toBe(200)
    const userId = registered.body.data.userId
    expect(await prisma.organizationMembership.count({ where: { organizationId: schoolId, userId, status: 'active' } })).toBe(1)
    expect(await prisma.organizationJoinApplication.count({ where: { organizationId: schoolId, userId } })).toBe(0)

    const recovery = await accessibleCaptcha(agent, 'recovery')
    const changed = await agent.post('/api/auth/recovery').send({
      username: 'school_applicant', recoveryCode: registered.body.data.recoveryCodes[0],
      newPassword: 'replacement123', captcha: recovery,
    })
    expect(changed.status).toBe(200)
    const login = await request(app).post('/api/auth/login').send({
      username: 'school_applicant', password: 'replacement123',
    })
    expect(login.status).toBe(200)
    expect(await prisma.accountRecoveryCode.count({ where: { userId, usedAt: { not: null } } })).toBe(1)
  })
})
