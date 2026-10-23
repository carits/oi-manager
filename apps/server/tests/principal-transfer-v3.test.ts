import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'
import { createTestSchool, createTestUser } from './helpers/testUser'
import { prisma } from '../src/prisma'

const app = createTestApp()
const transferPath = (organizationId: number) => `/api/organizations/${organizationId}/members/principal-transfer`
const pendingPath = (organizationId: number) => `${transferPath(organizationId)}/pending`

type TestUser = Awaited<ReturnType<typeof createTestUser>>

function tokenFor(user: TestUser) {
  return generateTestToken({
    userId: user.user.id,
    username: user.user.username,
    accountRole: user.user.accountRole,
  })
}

function withOrganization(user: TestUser, organizationId: number) {
  return {
    Cookie: `oi_session=${tokenFor(user)}`,
    'X-OI-Organization-ID': String(organizationId),
  }
}

describe('组织 V3 负责人交接', () => {
  let school: Awaited<ReturnType<typeof createTestSchool>>
  let principal: TestUser
  let successor: TestUser

  beforeEach(async () => {
    school = await createTestSchool({ name: '负责人交接 V3 学校' })
    principal = await createTestUser({
      organization: { role: 'school_principal', organizationId: school.organizationId },
    })
    successor = await createTestUser({
      organization: { role: 'teacher', organizationId: school.organizationId },
    })
  })

  it('proposes, exposes to the successor, and accepts atomically', async () => {
    const organizationId = school.organizationId
    const successorMembershipId = successor.organization!.membershipId
    const proposed = await request(app)
      .post(transferPath(organizationId))
      .set(withOrganization(principal, organizationId))
      .send({ newPrincipalMembershipId: String(successorMembershipId) })

    expect(proposed.status).toBe(200)
    expect(proposed.body.data).toMatchObject({ status: 'pending' })
    const transferId = proposed.body.data.transferId as number

    const pending = await request(app)
      .get(pendingPath(organizationId))
      .set(withOrganization(successor, organizationId))
    expect(pending.status).toBe(200)
    expect(pending.body.data.items).toEqual([
      expect.objectContaining({
        id: transferId,
        oldPrincipalMembershipId: principal.organization!.membershipId,
        newPrincipalMembershipId: successorMembershipId,
        status: 'pending',
      }),
    ])

    const accepted = await request(app)
      .post(`${transferPath(organizationId)}/${transferId}/accept`)
      .set(withOrganization(successor, organizationId))
      .send({})
    expect(accepted.status).toBe(200)
    expect(accepted.body.data).toEqual({ principalMembershipId: successorMembershipId, status: 'accepted' })

    const [oldMembership, newMembership, schoolAfter, transferAfter] = await Promise.all([
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: principal.organization!.membershipId }, include: { RoleAssignments: true } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: successorMembershipId }, include: { RoleAssignments: true } }),
      prisma.school.findUniqueOrThrow({ where: { id: organizationId } }),
      prisma.principalTransferLog.findUniqueOrThrow({ where: { id: transferId } }),
    ])
    expect(oldMembership.memberRole).toBe('teacher')
    expect(oldMembership.RoleAssignments.map(item => item.roleKey)).toEqual(['teacher'])
    expect(newMembership.memberRole).toBe('school_principal')
    expect(newMembership.RoleAssignments.map(item => item.roleKey)).toEqual(['school_principal'])
    expect(schoolAfter.currentPrincipalMembershipId).toBe(successorMembershipId)
    expect(transferAfter.result).toBe('accepted')
    // Organization membership roles, not a global account role, carry the
    // organization-level principal identity.
    expect((await prisma.user.findUniqueOrThrow({ where: { id: principal.userId } })).role).toBe('user')
    expect((await prisma.user.findUniqueOrThrow({ where: { id: successor.userId } })).role).toBe('user')
  })

  it('lets the successor decline without changing roles or the school pointer', async () => {
    const organizationId = school.organizationId
    const oldMembershipId = principal.organization!.membershipId
    const proposed = await request(app)
      .post(transferPath(organizationId))
      .set(withOrganization(principal, organizationId))
      .send({ newPrincipalMembershipId: String(successor.organization!.membershipId) })
    const transferId = proposed.body.data.transferId as number

    const declined = await request(app)
      .post(`${transferPath(organizationId)}/${transferId}/decline`)
      .set(withOrganization(successor, organizationId))
      .send({})
    expect(declined.status).toBe(200)
    expect(declined.body.data).toEqual({ declined: true })

    const [oldMembership, newMembership, schoolAfter, transferAfter, pending] = await Promise.all([
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: oldMembershipId } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: successor.organization!.membershipId } }),
      prisma.school.findUniqueOrThrow({ where: { id: organizationId } }),
      prisma.principalTransferLog.findUniqueOrThrow({ where: { id: transferId } }),
      request(app).get(pendingPath(organizationId)).set(withOrganization(successor, organizationId)),
    ])
    expect(oldMembership.memberRole).toBe('school_principal')
    expect(newMembership.memberRole).toBe('teacher')
    expect(schoolAfter.currentPrincipalMembershipId).toBe(oldMembershipId)
    expect(transferAfter.result).toBe('declined')
    expect(pending.status).toBe(200)
    expect(pending.body.data.items).toEqual([])
  })

  it('rejects an expired proposal and leaves the current principal unchanged', async () => {
    const organizationId = school.organizationId
    const oldMembershipId = principal.organization!.membershipId
    const proposed = await request(app)
      .post(transferPath(organizationId))
      .set(withOrganization(principal, organizationId))
      .send({ newPrincipalMembershipId: String(successor.organization!.membershipId) })
    const transferId = proposed.body.data.transferId as number
    await prisma.principalTransferLog.update({
      where: { id: transferId },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) },
    })

    const accepted = await request(app)
      .post(`${transferPath(organizationId)}/${transferId}/accept`)
      .set(withOrganization(successor, organizationId))
      .send({})
    expect(accepted.status).toBe(409)
    expect(accepted.body.code).toBe('PRINCIPAL_TRANSFER_EXPIRED')

    const [oldMembership, newMembership, schoolAfter, transferAfter] = await Promise.all([
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: oldMembershipId } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: successor.organization!.membershipId } }),
      prisma.school.findUniqueOrThrow({ where: { id: organizationId } }),
      prisma.principalTransferLog.findUniqueOrThrow({ where: { id: transferId } }),
    ])
    expect(oldMembership.memberRole).toBe('school_principal')
    expect(newMembership.memberRole).toBe('teacher')
    expect(schoolAfter.currentPrincipalMembershipId).toBe(oldMembershipId)
    expect(transferAfter.result).toBe('expired')
  })

  it('rejects a stale proposal when the school pointer changed before acceptance', async () => {
    const organizationId = school.organizationId
    const oldMembershipId = principal.organization!.membershipId
    const thirdTeacher = await createTestUser({ organization: { role: 'teacher', organizationId } })
    const proposed = await request(app)
      .post(transferPath(organizationId))
      .set(withOrganization(principal, organizationId))
      .send({ newPrincipalMembershipId: String(successor.organization!.membershipId) })
    const transferId = proposed.body.data.transferId as number
    await prisma.school.update({
      where: { id: organizationId },
      data: { currentPrincipalMembershipId: thirdTeacher.organization!.membershipId },
    })

    const accepted = await request(app)
      .post(`${transferPath(organizationId)}/${transferId}/accept`)
      .set(withOrganization(successor, organizationId))
      .send({})
    expect(accepted.status).toBe(409)
    expect(accepted.body.code).toBe('PRINCIPAL_TRANSFER_STALE')

    const [oldMembership, newMembership, thirdMembership, schoolAfter, transferAfter] = await Promise.all([
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: oldMembershipId } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: successor.organization!.membershipId } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: thirdTeacher.organization!.membershipId } }),
      prisma.school.findUniqueOrThrow({ where: { id: organizationId } }),
      prisma.principalTransferLog.findUniqueOrThrow({ where: { id: transferId } }),
    ])
    expect(oldMembership.memberRole).toBe('school_principal')
    expect(newMembership.memberRole).toBe('teacher')
    expect(thirdMembership.memberRole).toBe('teacher')
    expect(schoolAfter.currentPrincipalMembershipId).toBe(thirdTeacher.organization!.membershipId)
    expect(transferAfter.result).toBe('expired')
  })
})
