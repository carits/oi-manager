import { beforeEach, describe, expect, it } from 'vitest'
import { createAuthenticatedRequest, createTestApp } from './helpers/testRequest'
import { generateTokenFromUser } from './helpers/testToken'
import { createTestUser } from './helpers/testUser'

const app = createTestApp()

describe('public user profile contract', () => {
  let viewer: Awaited<ReturnType<typeof createTestUser>>
  let student: Awaited<ReturnType<typeof createTestUser>>
  let organizationId: number

  beforeEach(async () => {
    viewer = await createTestUser({ organization: { role: 'teacher' } })
    student = await createTestUser({ organization: { role: 'student', organizationId: viewer.organization!.organizationId } })
    organizationId = viewer.organization!.organizationId
  })

  it('returns only account profile data in personal context', async () => {
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user))
      .get(`/api/users/${student.user.id}/profile?userType=student`)

    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({
      id: student.user.id,
      username: student.user.username,
      userType: 'user',
    })
    expect(response.body.data).not.toHaveProperty('school')
    expect(response.body.data).not.toHaveProperty('name')
    expect(response.body.data).not.toHaveProperty('profileId')
  })

  it('returns the requested organization profile in explicit organization context', async () => {
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), { organizationId: String(organizationId) })
      .get(`/api/users/${student.user.id}/profile?userType=student`)

    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({
      id: student.user.id,
      profileId: student.organization!.studentProfileId,
      username: student.user.username,
      userType: 'student',
      school: { id: organizationId },
    })
  })

  it('显式组织上下文不泄露其他组织的成员档案', async () => {
    const remote = await createTestUser({ organization: { role: 'student' } })
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), {
      organizationId: String(organizationId),
    }).get(`/api/users/${remote.user.id}/profile?userType=student`)
    expect(response.status).toBe(404)
    expect(response.body).not.toHaveProperty('data')
  })

  it('不接受没有有效成员关系的组织上下文', async () => {
    const remote = await createTestUser({ organization: { role: 'teacher' } })
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), {
      organizationId: String(remote.organization!.organizationId),
    }).get(`/api/users/${remote.user.id}/profile?userType=teacher`)
    expect(response.status).toBe(403)
    expect(response.body.code).toBe('ORGANIZATION_ACCESS_DENIED')
    expect(response.body).not.toHaveProperty('data')
  })

  it('userType=user 在显式组织上下文中返回该组织对应姓名，不泄露其他组织姓名', async () => {
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), { organizationId: String(organizationId) })
      .get(`/api/users/${student.user.id}/profile?userType=user`)

    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({
      id: student.user.id,
      profileId: student.organization!.studentProfileId,
      username: student.user.username,
      userType: 'student',
      school: { id: organizationId },
    })
    expect(typeof response.body.data.name).toBe('string')

    const remote = await createTestUser({ organization: { role: 'student' } })
    const remoteRes = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), { organizationId: String(organizationId) })
      .get(`/api/users/${remote.user.id}/profile?userType=user`)
    expect(remoteRes.status).toBe(200)
    expect(remoteRes.body.data).toMatchObject({ id: remote.user.id, username: remote.user.username, userType: 'user' })
    expect(remoteRes.body.data).not.toHaveProperty('name')
    expect(remoteRes.body.data).not.toHaveProperty('school')
  })

  it('rejects unsupported profile types at the shared contract boundary', async () => {
    const response = await createAuthenticatedRequest(app, generateTokenFromUser(viewer.user), { organizationId: String(organizationId) })
      .get(`/api/users/${student.user.id}/profile?userType=principal`)

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('API_CONTRACT_REQUEST_INVALID')
  })
})
