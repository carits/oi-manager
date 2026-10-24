import { describe, it, expect, vi } from 'vitest'
import request from 'supertest'
import { createTestApp } from './helpers/testRequest'
import { createTestUser, createTestSchoolWithPrincipal } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { prisma } from '../src/prisma'

const app = createTestApp()

describe('Authentication Module', () => {
  describe('POST /api/auth/login', () => {
    it.each([
      [{}, '请输入用户名和密码'],
      [{ username: 'only-user' }, '请输入用户名和密码'],
      [{ password: 'only-password' }, '请输入用户名和密码'],
      [{ username: 123, password: true }, '请输入用户名和密码'],
      [{ username: 'u'.repeat(65), password: 'valid-password' }, '用户名或密码格式无效'],
      [{ username: 'valid-user', password: 'p'.repeat(257) }, '用户名或密码格式无效'],
    ])('should reject malformed credentials without a server error', async (payload, message) => {
      const res = await request(app).post('/api/auth/login').send(payload)

      expect(res.status).toBe(400)
      expect(res.body).toEqual({ success: false, message })
    })

    it('should login successfully with correct credentials', async () => {
      // 创建测试用户
      const { user, password } = await createTestUser({ organization: { role: 'student' } })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.accountRole).toBe('user')
      expect(res.body.data.token).toBeUndefined()
      expect(res.body.data.userId).toBe(user.id)
      expect(res.body.data).not.toHaveProperty('role')
      expect(res.headers['set-cookie']?.[0]).toContain('oi_session=')
      expect(res.headers['set-cookie']?.[0]).toContain('HttpOnly')
      expect(res.headers['set-cookie']?.[0]).toContain('SameSite=Lax')
    })

    it('should fail with wrong password', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password: 'wrongpassword'
        })

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
      expect(res.body.message).toBe('用户名或密码错误')
    })

    it('should fail with non-existent user', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: 'nonexistentuser',
          password: 'anypassword'
        })

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
      expect(res.body.message).toBe('用户名或密码错误')
    })

    it('should fail with disabled account', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' }, status: 'disabled' })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password
        })

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
      expect(res.body.message).toContain('禁用')
    })

    it.each([
      { role: 'student' },
      { mode: 'campus' },
    ])('rejects retired login fields: %o', async retiredField => {
      const { user, password } = await createTestUser({ organization: { role: 'teacher' } })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password,
          ...retiredField,
        })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })

    it('should allow a student to use the same unified login request', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
    })

    it('should allow a school principal to login without selecting a terminal', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'school_principal' } })

      const res = await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.accountRole).toBe('user')
      expect(res.body.data).not.toHaveProperty('role')
    })

    it('should create login log on successful login', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })

      await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password
        })

      const log = await prisma.loginLog.findFirst({
        where: { userId: user.id, result: 'success' }
      })

      expect(log).not.toBeNull()
    })

    it('should create login log on failed login', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })

      await request(app)
        .post('/api/auth/login')
        .send({
          username: user.username,
          password: 'wrongpassword'
        })

      const log = await prisma.loginLog.findFirst({
        where: { username: user.username, result: 'failed_wrong_password' }
      })

      expect(log).not.toBeNull()
    })
  })

  describe('POST /api/auth/register', () => {
    async function syncUserSequence() {
      // 测试夹具显式指定数字 ID，注册流程依赖数据库分配 ID。
      await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"User"', 'id'), (SELECT COALESCE(MAX(id), 1) FROM "User"))`)
    }

    async function captcha(agent: ReturnType<typeof request.agent>) {
      const response = await agent.post('/api/auth/captcha').send({ purpose: 'register', accessible: true })
      expect(response.status).toBe(200)
      const match = response.body.data.accessiblePrompt.match(/(\d+) \+ (\d+)/)
      return { challengeId: response.body.data.challengeId, answer: String(Number(match[1]) + Number(match[2])) }
    }

    it('should register a personal account with a one-use captcha', async () => {
      const agent = request.agent(app)
      const uniqueUsername = `reg_${Math.random().toString(36).slice(2, 8)}`
      const challenge = await captcha(agent)
      await syncUserSequence()
      const res = await agent.post('/api/auth/register').send({
        username: uniqueUsername, password: 'password123',
        context: { kind: 'personal' }, captcha: challenge,
      })
      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.userId).toBeDefined()
      expect(res.body.data.token).toBeUndefined()
      expect(res.body.data.recoveryCodes).toHaveLength(8)
    })

    it('should reject retired registration identity fields', async () => {
      const agent = request.agent(app)
      const res = await agent.post('/api/auth/register').send({
        username: 'newteacher', password: 'password123', role: 'teacher',
        context: { kind: 'personal' }, captcha: await captcha(agent),
      })
      expect(res.status).toBe(422)
      expect(res.body.success).toBe(false)
    })

    it('should reject duplicate username', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })
      const agent = request.agent(app)
      const challenge = await captcha(agent)
      await syncUserSequence()
      const res = await agent.post('/api/auth/register').send({
        username: user.username, password: 'password123',
        context: { kind: 'personal' }, captcha: challenge,
      })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('USERNAME_TAKEN')
    })

    it('should reject invalid username', async () => {
      const agent = request.agent(app)
      const res = await agent.post('/api/auth/register').send({
        username: 'ab', password: 'password123',
        context: { kind: 'personal' }, captcha: await captcha(agent),
      })
      expect(res.status).toBe(422)
    })

    it('should reject invalid password', async () => {
      const agent = request.agent(app)
      const res = await agent.post('/api/auth/register').send({
        username: 'validusername', password: '123',
        context: { kind: 'personal' }, captcha: await captcha(agent),
      })
      expect(res.status).toBe(422)
    })
  })

  describe('GET /api/auth/me', () => {
    it('should return user info with valid token', async () => {
      const { user, userId: studentId } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `oi_session=${token}`)

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
      expect(res.body.data.userId).toBe(user.id)
      expect(res.body.data.username).toBe(user.username)
      expect(res.body.data.accountRole).toBe('user')
      expect(res.body.data).not.toHaveProperty('role')
    })

    it('accepts the HttpOnly session cookie without a bearer token', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const agent = request.agent(app)

      const login = await agent
        .post('/api/auth/login')
        .send({ username: user.username, password })

      expect(login.status).toBe(200)

      const me = await agent.get('/api/auth/me')
      expect(me.status).toBe(200)
      expect(me.body.data.userId).toBe(user.id)
    })

    it('rejects a cross-origin mutation made with a session cookie', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const agent = request.agent(app)

      await agent
        .post('/api/auth/login')
        .send({ username: user.username, password })

      const logout = await agent
        .post('/api/auth/logout')
        .set('Origin', 'https://untrusted.example')

      expect(logout.status).toBe(403)
      expect(logout.body.code).toBe('CSRF_ORIGIN_REJECTED')
    })

    it('still checks the origin when a session cookie is present', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: user.username, password })
      const sessionCookie = login.headers['set-cookie']?.[0]?.split(';')[0]

      const logout = await request(app)
        .post('/api/auth/logout')
        .set('Origin', 'https://untrusted.example')
        .set('Cookie', sessionCookie || '')

      expect(logout.status).toBe(403)
      expect(logout.body.code).toBe('CSRF_ORIGIN_REJECTED')
    })

    it('allows development preview ports on the same host', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const login = await request(app)
        .post('/api/auth/login')
        .send({ username: user.username, password })
      const sessionCookie = login.headers['set-cookie']?.[0]?.split(';')[0]

      const logout = await request(app)
        .post('/api/auth/logout')
        .set('Host', '47.99.222.76:3002')
        .set('Origin', 'http://47.99.222.76:3000')
        .set('Cookie', sessionCookie || '')

      expect(logout.status).toBe(200)
    })

    it('clears the session cookie on logout', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const agent = request.agent(app)

      await agent
        .post('/api/auth/login')
        .send({ username: user.username, password })

      const logout = await agent.post('/api/auth/logout')
      expect(logout.status).toBe(200)
      expect(logout.headers['set-cookie']?.[0]).toContain('oi_session=')
      expect(logout.headers['set-cookie']?.[0]).toContain('Expires=Thu, 01 Jan 1970')
    })

    it('should return 401 without token', async () => {
      const res = await request(app).get('/api/auth/me')

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
    })

    it('should return 401 with invalid token', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Cookie', 'oi_session=invalidtoken')

      expect(res.status).toBe(401)
      expect(res.body.success).toBe(false)
    })

    it('keeps account context organization-free and resolves the exact requested membership', async () => {
      const schoolA = await createTestSchoolWithPrincipal('身份学校 A')
      const schoolB = await createTestSchoolWithPrincipal('身份学校 B')
      const created = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.school.organizationId! } })
      await prisma.user.update({ where: { id: created.user.id }, data: { role: 'user' } })
      const organizationB = await prisma.organization.findFirstOrThrow({ where: { School: { id: schoolB.school.id } } })
      await prisma.$executeRawUnsafe(
        `SELECT setval(pg_get_serial_sequence('"OrganizationMembership"', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM "OrganizationMembership"), 1), true)`,
      )
      await prisma.organizationMembership.create({
        data: {
          organizationId: organizationB.id,
          userId: created.user.id,
          memberRole: 'student',
          relationType: 'enrolled',
          status: 'active',
          joinedAt: new Date(),
          RoleAssignments: {
            create: { roleKey: 'student', source: 'test_fixture' },
          },
        },
      })
      const token = generateTestToken({ userId: created.user.id, username: created.user.username, accountRole: 'user' })

      const account = await request(app).get('/api/auth/me').set('Cookie', `oi_session=${token}`)
      expect(account.status).toBe(200)
      expect(account.body.data.accountRole).toBe('user')
      expect(account.body.data).not.toHaveProperty('role')
      expect(account.body.data.organizationId).toBeUndefined()
      expect(account.body.data.organizationRole).toBeUndefined()

      const campus = await request(app).get('/api/auth/me')
        .set('Cookie', `oi_session=${token}`)
        .set('X-OI-Organization-ID', organizationB.id)
      expect(campus.status).toBe(200)
      expect(campus.body.data).toMatchObject({ organizationId: organizationB.id, organizationRole: 'student', accountRole: 'user' })
      expect(campus.body.data).not.toHaveProperty('role')
    })

    it('returns 503 instead of invalidating the session when account lookup fails', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })
      const lookup = vi.spyOn(prisma.user, 'findUnique').mockRejectedValueOnce(new Error('database unavailable'))
      const res = await request(app).get('/api/auth/me').set('Cookie', `oi_session=${token}`)
      lookup.mockRestore()
      expect(res.status).toBe(503)
      expect(res.body.code).toBe('AUTH_SERVICE_UNAVAILABLE')
    })

    it('returns school info only when the request names the organization', async () => {
      const { school, principal } = await createTestSchoolWithPrincipal()
      const organization = await prisma.organization.findFirstOrThrow({ where: { School: { id: school.id } } })
      const token = generateTestToken({ userId: principal.userId, username: principal.username, accountRole: 'user' })

      const res = await request(app)
        .get('/api/auth/me')
        .set('Cookie', `oi_session=${token}`)
        .set('X-OI-Organization-ID', organization.id)

      expect(res.status).toBe(200)
      expect(res.body.data.organizationId).toBe(organization.id)
      expect(res.body.data.organizationRole).toBe('school_principal')
      expect(res.body.data.organizationCapabilities).toEqual(expect.arrayContaining([
        'membership.manage.students',
        'membership.manage.teachers',
        'organization.settings',
      ]))
      expect(res.body.data).not.toHaveProperty('schoolId')
    })
  })

  describe('POST /api/auth/switch-workspace', () => {
    it.each(['school_principal', 'teacher', 'student'] as const)(
      'keeps the %s membership while the account role remains normalized',
      async role => {

      const { user, password } = await createTestUser({ organization: { role } })
      const agent = request.agent(app)

      const login = await agent
        .post('/api/auth/login')
        .send({ username: user.username, password, workspaceMode: 'work' })

      expect(login.status).toBe(200)
      expect(login.body.data.accountRole).toBe('user')
      expect(login.body.data).not.toHaveProperty('role')
      expect(login.body.data.accountRole).toBe('user')
      expect(login.body.data.workspaceMode).toBe('work')

      const switched = await agent
        .post('/api/auth/switch-workspace')
        .send({ workspaceMode: 'personal' })

      expect(switched.status).toBe(200)
      expect(switched.body.data.workspaceMode).toBe('personal')
      expect(switched.body.data.token).toBeUndefined()
      expect(switched.headers['set-cookie']?.[0]).toContain('oi_session=')

      const me = await agent.get('/api/auth/me')
      expect(me.status).toBe(200)
      expect(me.body.data.accountRole).toBe('user')
      expect(me.body.data).not.toHaveProperty('role')
      expect(me.body.data.workspaceMode).toBe('personal')

      const profile = await prisma.personalProfile.findUnique({ where: { userId: user.id } })
      expect(profile?.rating).toBe(1200)

      const restored = await agent
        .post('/api/auth/switch-workspace')
        .send({ workspaceMode: 'work' })
      expect(restored.status).toBe(200)
      expect(restored.body.data.workspaceMode).toBe('work')
    })

    it.each(['super_admin', 'platform_admin'] as const)(
      'keeps the %s role and rejects a personal workspace',
      async role => {

      const { user, password } = await createTestUser({ accountRole: role })
      const agent = request.agent(app)

      const login = await agent
        .post('/api/auth/login')
        .send({ username: user.username, password, workspaceMode: 'work' })
      expect(login.status).toBe(200)
      expect(login.body.data.accountRole).toBe(role)
      expect(login.body.data.workspaceMode).toBe('work')

      const switched = await agent
        .post('/api/auth/switch-workspace')
        .send({ workspaceMode: 'personal' })
      expect(switched.status).toBe(403)

      const me = await agent.get('/api/auth/me')
      expect(me.status).toBe(200)
      expect(me.body.data.accountRole).toBe(role)
      expect(me.body.data.workspaceMode).toBe('work')
    })

    it('rejects an invalid workspace without changing the session', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'teacher' } })
      const agent = request.agent(app)

      await agent
        .post('/api/auth/login')
        .send({ username: user.username, password, workspaceMode: 'work' })

      const invalid = await agent
        .post('/api/auth/switch-workspace')
        .send({ workspaceMode: 'campus' })
      expect(invalid.status).toBe(400)

      const me = await agent.get('/api/auth/me')
      expect(me.body.data.workspaceMode).toBe('work')
    })
  })

  describe('POST /api/auth/session/migrate', () => {
    it('is retired instead of silently rewriting old sessions', async () => {
      const response = await request(app).post('/api/auth/session/migrate')
      expect(response.status).toBe(404)
    })
  })

  describe('PUT /api/auth/password', () => {
    it('revokes other sessions while keeping the password-changing browser signed in', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const current = request.agent(app)
      const other = request.agent(app)
      await current.post('/api/auth/login').send({ username: user.username, password })
      await other.post('/api/auth/login').send({ username: user.username, password })

      const changed = await current.put('/api/auth/password').send({ currentPassword: password, newPassword: 'next-password-123' })
      expect(changed.status).toBe(200)
      expect((await current.get('/api/auth/me')).status).toBe(200)
      const stale = await other.get('/api/auth/me')
      expect(stale.status).toBe(401)
      expect(stale.body.code).toBe('SESSION_REVOKED')
    })

    it('can revoke other devices without signing out the current browser', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const current = request.agent(app)
      const other = request.agent(app)
      await current.post('/api/auth/login').send({ username: user.username, password })
      await other.post('/api/auth/login').send({ username: user.username, password })

      expect((await current.post('/api/auth/sessions/revoke')).status).toBe(200)
      expect((await current.get('/api/auth/me')).status).toBe(200)
      const stale = await other.get('/api/auth/me')
      expect(stale.status).toBe(401)
      expect(stale.body.code).toBe('SESSION_REVOKED')
    })

    it('should change password successfully', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .put('/api/auth/password')
        .set('Cookie', `oi_session=${token}`)
        .send({
          currentPassword: password,
          newPassword: 'newpassword123'
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
    })

    it('should fail with wrong current password', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .put('/api/auth/password')
        .set('Cookie', `oi_session=${token}`)
        .send({
          currentPassword: 'wrongpassword',
          newPassword: 'newpassword123'
        })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
      expect(res.body.message).toContain('当前密码错误')
    })

    it('should fail when new password is same as current', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .put('/api/auth/password')
        .set('Cookie', `oi_session=${token}`)
        .send({
          currentPassword: password,
          newPassword: password
        })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
      expect(res.body.message).toContain('不能与当前密码相同')
    })

    it('should fail with invalid new password format', async () => {
      const { user, password } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .put('/api/auth/password')
        .set('Cookie', `oi_session=${token}`)
        .send({
          currentPassword: password,
          newPassword: '123' // Too short
        })

      expect(res.status).toBe(400)
      expect(res.body.success).toBe(false)
    })

    it('should require authentication', async () => {
      const res = await request(app)
        .put('/api/auth/password')
        .send({
          currentPassword: 'oldpassword',
          newPassword: 'newpassword123'
        })

      expect(res.status).toBe(401)
    })
  })

  describe('PUT /api/auth/profile', () => {
    it('should update profile successfully', async () => {
      const { user } = await createTestUser({ organization: { role: 'student' } })
      const token = generateTestToken({ userId: user.id, username: user.username, accountRole: 'user' })

      const res = await request(app)
        .put('/api/auth/profile')
        .set('Cookie', `oi_session=${token}`)
        .send({
          name: 'Updated Name',
          bio: 'Updated bio'
        })

      expect(res.status).toBe(200)
      expect(res.body.success).toBe(true)
    })

    it('should require authentication', async () => {
      const res = await request(app)
        .put('/api/auth/profile')
        .send({
          name: 'New Name'
        })

      expect(res.status).toBe(401)
    })
  })
})
