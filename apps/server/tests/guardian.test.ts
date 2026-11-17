import crypto from 'crypto'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchool, createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { prisma } from '../src/prisma'

const app = createTestApp()

describe('guardian link workflow', () => {
  let organizationId: number
  let manager: Awaited<ReturnType<typeof createTestUser>>
  let secondManager: Awaited<ReturnType<typeof createTestUser>>
  let guardian: Awaited<ReturnType<typeof createTestUser>>
  let learner: Awaited<ReturnType<typeof createTestUser>>
  let outsider: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    const school = await createTestSchool({ name: `家长测试学校_${Date.now()}_${crypto.randomUUID().slice(0, 6)}` })
    organizationId = school.id
    manager = await createTestUser({ organization: { role: 'school_principal', organizationId } })
    secondManager = await createTestUser({ organization: { role: 'organization_admin', organizationId } })
    learner = await createTestUser({ username: `guardian-learner-${crypto.randomUUID().slice(0, 8)}`, organization: { role: 'student', organizationId } })
    guardian = await createTestUser({ username: `guardian-${crypto.randomUUID().slice(0, 8)}` })
    outsider = await createTestUser({ username: `guardian-outsider-${crypto.randomUUID().slice(0, 8)}` })
  })

  const auth = (fixture: Awaited<ReturnType<typeof createTestUser>>) => generateTokenFromUser(fixture.user)

  it('supports request, manager approval and a scoped learner overview', async () => {
    const requested = await createAuthenticatedRequest(app, auth(guardian)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username, verificationMethod: 'guardian_request' })
    expect(requested.status).toBe(201)
    expect(requested.body.data).toMatchObject({ status: 'pending', organizationId, learner: { id: learner.user.id } })

    const linkId = requested.body.data.id
    const managerList = await createAuthenticatedRequest(app, auth(manager), { organizationId: String(organizationId) })
      .get(`/api/guardian/organization-links?organizationId=${organizationId}`)
    expect(managerList.status).toBe(200)
    expect(managerList.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: linkId, guardian: expect.objectContaining({ id: guardian.user.id }) })]))

    const approved = await createAuthenticatedRequest(app, auth(manager)).patch(`/api/guardian/links/${linkId}`)
      .send({ status: 'active', expectedUpdatedAt: requested.body.data.updatedAt })
    expect(approved.status).toBe(200)
    expect(approved.body.data.status).toBe('active')

    const overview = await createAuthenticatedRequest(app, auth(guardian)).get(`/api/guardian/links/${linkId}/overview`)
    expect(overview.status).toBe(200)
    expect(overview.body.data).toMatchObject({
      link: { id: linkId, learner: { id: learner.user.id } },
      assignments: [],
      training: { activeSessions: 0, completedStages: 0 },
      recentFeedback: [],
    })

    const outsiderOverview = await createAuthenticatedRequest(app, auth(outsider)).get(`/api/guardian/links/${linkId}/overview`)
    expect(outsiderOverview.status).toBe(403)
    expect(outsiderOverview.body.code).toBe('GUARDIAN_OVERVIEW_FORBIDDEN')
  })

  it('allows only one concurrent approval and rejects stale decisions', async () => {
    const requested = await createAuthenticatedRequest(app, auth(guardian)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username })
    expect(requested.status).toBe(201)
    const linkId = requested.body.data.id
    const expectedUpdatedAt = requested.body.data.updatedAt

    const responses = await Promise.all([
      createAuthenticatedRequest(app, auth(manager)).patch(`/api/guardian/links/${linkId}`).send({ status: 'active', expectedUpdatedAt }),
      createAuthenticatedRequest(app, auth(secondManager)).patch(`/api/guardian/links/${linkId}`).send({ status: 'active', expectedUpdatedAt }),
    ])
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    expect(responses.find(response => response.status === 409)?.body.code).toBe('GUARDIAN_LINK_STALE')
  })

  it('revokes the link and immediately blocks further overview access', async () => {
    const requested = await createAuthenticatedRequest(app, auth(guardian)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username })
    const approved = await createAuthenticatedRequest(app, auth(manager)).patch(`/api/guardian/links/${requested.body.data.id}`)
      .send({ status: 'active', expectedUpdatedAt: requested.body.data.updatedAt })
    expect(approved.status).toBe(200)

    const revoked = await createAuthenticatedRequest(app, auth(manager)).patch(`/api/guardian/links/${requested.body.data.id}`)
      .send({ status: 'revoked', expectedUpdatedAt: approved.body.data.updatedAt, reason: '测试撤销' })
    expect(revoked.status).toBe(200)
    expect(revoked.body.data.status).toBe('revoked')

    const overview = await createAuthenticatedRequest(app, auth(guardian)).get(`/api/guardian/links/${requested.body.data.id}/overview`)
    expect(overview.status).toBe(403)
    expect(overview.body.code).toBe('GUARDIAN_OVERVIEW_FORBIDDEN')
  })

  it('blocks overview after the learner leaves the organization', async () => {
    const requested = await createAuthenticatedRequest(app, auth(guardian)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username })
    const approved = await createAuthenticatedRequest(app, auth(manager)).patch(`/api/guardian/links/${requested.body.data.id}`)
      .send({ status: 'active', expectedUpdatedAt: requested.body.data.updatedAt })
    expect(approved.status).toBe(200)

    await prisma.organizationMembership.updateMany({ where: { organizationId, userId: learner.user.id }, data: { status: 'disabled' } })
    const overview = await createAuthenticatedRequest(app, auth(guardian)).get(`/api/guardian/links/${requested.body.data.id}/overview`)
    expect(overview.status).toBe(403)
    expect(overview.body.code).toBe('GUARDIAN_OVERVIEW_FORBIDDEN')
  })

  it('does not allow a learner to link themselves or a non-manager to approve', async () => {
    const self = await createAuthenticatedRequest(app, auth(learner)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username })
    expect(self.status).toBe(422)
    expect(self.body.code).toBe('GUARDIAN_SELF_LINK_FORBIDDEN')

    const requested = await createAuthenticatedRequest(app, auth(guardian)).post('/api/guardian/links')
      .send({ organizationId, learnerUsername: learner.user.username })
    expect(requested.status).toBe(201)
    const learnerDecision = await createAuthenticatedRequest(app, auth(learner)).patch(`/api/guardian/links/${requested.body.data.id}`)
      .send({ status: 'active', expectedUpdatedAt: requested.body.data.updatedAt })
    expect(learnerDecision.status).toBe(403)
    expect(learnerDecision.body.code).toBe('GUARDIAN_LINK_FORBIDDEN')
  })
})
