import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { isolatedTestTarget } from './helpers/test-database-safety'

const app = createTestApp()
const storageRoot = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.STORAGE_ROOT
const uploadedPaths: string[] = []

afterEach(async () => {
  for (const filePath of uploadedPaths.splice(0)) {
    const realRoot = await fs.realpath(storageRoot)
    const realFile = await fs.realpath(filePath)
    if (!realFile.startsWith(realRoot + path.sep) || (await fs.lstat(filePath)).isSymbolicLink()) {
      throw new Error('品牌测试文件清理路径越界')
    }
    await fs.unlink(filePath)
  }
})

async function uploadBranding(user: Awaited<ReturnType<typeof createTestUser>>) {
  const upload = async (kind: 'avatar' | 'logo') => {
    const image = await sharp({ create: {
      width: kind === 'avatar' ? 256 : 640, height: 256, channels: 3, background: '#2f6fff',
    } }).png().toBuffer()
    const response = await request(app).post(`/api/organization-branding/drafts/${kind}`)
      .set('Cookie', `oi_session=${tokenFor(user)}`).attach('file', image, `${kind}.png`)
    expect(response.status).toBe(201)
    const file = await prisma.file.findUniqueOrThrow({ where: { id: response.body.data.id } })
    uploadedPaths.push(path.resolve(storageRoot, file.relativePath, file.fileName))
    return file.id
  }
  return { avatarFileId: await upload('avatar'), logoFileId: await upload('logo') }
}
const unique = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`

function tokenFor(user: Awaited<ReturnType<typeof createTestUser>>) {
  return generateTestToken({ userId: user.user.id, username: user.user.username, accountRole: user.user.accountRole })
}

describe('current transactional resource flows', () => {
  let superAdmin: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    superAdmin = await createTestUser({ accountRole: 'super_admin' })
  })


  it('creates organization, school, principal membership and profile atomically', async () => {
    const username = unique('principal')
    const branding = await uploadBranding(superAdmin)
    const response = await request(app)
      .post('/api/platform/organizations')
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ name: 'Transactional School', username, password: 'password123', teacherName: 'Principal', ...branding })
    expect(response.status).toBe(201)

    const organizationId: number = response.body.data.organizationId
    expect(Number.isInteger(organizationId)).toBe(true)
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        School: true,
        Membership: {
          include: { User: true, TeacherProfile: true, RoleAssignments: true },
        },
      },
    })
    expect(organization).toMatchObject({ name: 'Transactional School', type: 'school', status: 'active' })
    expect(organization?.School?.currentPrincipalMembershipId).toBe(organization?.Membership[0].id)
    expect(organization?.Membership[0]).toMatchObject({ memberRole: 'school_principal', status: 'active' })
    expect(organization?.Membership[0].User.username).toBe(username)
    expect(organization?.Membership[0].TeacherProfile?.name).toBe('Principal')
    expect(organization?.Membership[0].RoleAssignments.map(item => item.roleKey)).toEqual(['school_principal'])
    expect(await prisma.file.count({ where: {
      id: { in: [branding.avatarFileId, branding.logoFileId] }, ownerType: 'organization',
      ownerId: String(organizationId), isPublic: true,
    } })).toBe(2)
    expect(await prisma.platformAuditLog.count({ where: {
      action: 'organization_created_directly', targetId: String(organizationId),
    } })).toBe(1)
  })

  it('rejects duplicate principal usernames without creating a partial organization', async () => {
    const existing = await createTestUser({ organization: { role: 'teacher' } })
    const name = unique('No Partial School')
    const branding = await uploadBranding(superAdmin)
    const response = await request(app)
      .post('/api/platform/organizations')
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ name, username: existing.user.username, password: 'password123', teacherName: 'Principal', ...branding })
    expect(response.status).toBe(409)
    expect(await prisma.organization.count({ where: { name } })).toBe(0)
  })

  it('品牌归属校验失败时回滚组织创建，保留上传草稿且不创建负责人', async () => {
    const other = await createTestUser()
    const branding = await uploadBranding(other)
    const name = unique('Rollback School')
    const username = unique('rollback_principal')
    const before = await Promise.all([
      prisma.organization.count(), prisma.organizationBranding.count(), prisma.school.count(),
      prisma.organizationMembership.count(), prisma.organizationTeacherProfile.count(), prisma.platformAuditLog.count(),
    ])
    const response = await request(app).post('/api/platform/organizations')
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ name, username, password: 'password123', teacherName: 'Principal', ...branding })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ORGANIZATION_BRANDING_INVALID')
    expect(await prisma.organization.findFirst({ where: { name } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { username } })).toBeNull()
    expect(await Promise.all([
      prisma.organization.count(), prisma.organizationBranding.count(), prisma.school.count(),
      prisma.organizationMembership.count(), prisma.organizationTeacherProfile.count(), prisma.platformAuditLog.count(),
    ])).toEqual(before)
    expect(await prisma.file.count({ where: {
      id: { in: [branding.avatarFileId, branding.logoFileId] }, ownerType: 'organization_branding_draft',
      ownerId: String(other.user.id), status: 'active', isPublic: false,
    } })).toBe(2)
  })

  it('requires all school creation fields and a super-admin caller', async () => {
    const incomplete = await request(app)
      .post('/api/platform/organizations')
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ name: 'Missing principal' })
    expect(incomplete.status).toBe(422)

    const platformAdmin = await createTestUser({ accountRole: 'platform_admin' })
    const denied = await request(app)
      .post('/api/platform/organizations')
      .set('Cookie', `oi_session=${tokenFor(platformAdmin)}`)
      .send({ name: 'Denied', username: unique('principal'), teacherName: 'Denied' })
    expect(denied.status).toBe(403)
  })

  it('creates a student user, membership and profile in the active organization', async () => {
    const { school } = await createTestSchoolWithPrincipal()
    const teacher = await createTestUser({ organization: { role: 'teacher', organizationId: school.organizationId! } })
    const username = unique('student')
    const response = await request(app)
      .post(`/api/organizations/${school.organizationId}/members/students`)
      .set('Cookie', `oi_session=${tokenFor(teacher)}`)
      .set('x-oi-organization-id', String(school.organizationId))
      .send({ username, password: 'password123', name: 'Transactional Student' })
    expect(response.status).toBe(200)

    const profile = await prisma.organizationStudentProfile.findUnique({
      where: { id: response.body.data.id },
      include: { Membership: { include: { User: true } } },
    })
    expect(profile?.name).toBe('Transactional Student')
    expect(profile?.Membership).toMatchObject({ organizationId: school.organizationId, memberRole: 'student', status: 'active' })
    expect(profile?.Membership.User.username).toBe(username)
  })

  it('rejects cross-organization student creation before writing a user', async () => {
    const { school: schoolA } = await createTestSchoolWithPrincipal('School A')
    const { school: schoolB } = await createTestSchoolWithPrincipal('School B')
    const teacher = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.organizationId! } })
    const username = unique('cross_student')
    const response = await request(app)
      .post(`/api/organizations/${schoolB.organizationId}/members/students`)
      .set('Cookie', `oi_session=${tokenFor(teacher)}`)
      .set('x-oi-organization-id', String(schoolA.organizationId))
      .send({ username, password: 'password123', name: 'Cross Student' })
    expect(response.status).toBe(403)
    expect(await prisma.user.findUnique({ where: { username } })).toBeNull()
  })

  it('transfers the principal membership and demotes the previous principal atomically', async () => {
    const { school } = await createTestSchoolWithPrincipal()
    const next = await createTestUser({ organization: { role: 'teacher', organizationId: school.organizationId! } })
    const nextMembership = await prisma.organizationMembership.findFirstOrThrow({
      where: { organizationId: school.organizationId!, userId: next.user.id, status: 'active' },
    })
    const oldPrincipalId = (await prisma.school.findUniqueOrThrow({ where: { id: school.id } })).currentPrincipalMembershipId!

    const response = await request(app)
      .put(`/api/platform/organizations/${school.organizationId}/principal`)
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ membershipId: String(nextMembership.id) })
    expect(response.status).toBe(200)

    const [updatedSchool, oldPrincipal, newPrincipal] = await Promise.all([
      prisma.school.findUniqueOrThrow({ where: { id: school.id } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: oldPrincipalId } }),
      prisma.organizationMembership.findUniqueOrThrow({ where: { id: nextMembership.id } }),
    ])
    expect(updatedSchool.currentPrincipalMembershipId).toBe(nextMembership.id)
    expect(oldPrincipal.memberRole).toBe('teacher')
    expect(newPrincipal.memberRole).toBe('school_principal')
    expect(await prisma.organizationMembershipRole.findMany({
      where: { membershipId: { in: [oldPrincipalId, nextMembership.id] } },
      select: { membershipId: true, roleKey: true },
      orderBy: { membershipId: 'asc' },
    })).toEqual([
      { membershipId: oldPrincipalId, roleKey: 'teacher' },
      { membershipId: nextMembership.id, roleKey: 'school_principal' },
    ].sort((a, b) => a.membershipId - b.membershipId))
  })

  it('updates account status atomically', async () => {
    const target = await createTestUser({ organization: { role: 'teacher' } })
    const response = await request(app)
      .put(`/api/users/${target.user.id}/status`)
      .set('Cookie', `oi_session=${tokenFor(superAdmin)}`)
      .send({ status: 'disabled' })
    expect(response.status).toBe(200)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } })).status).toBe('disabled')
  })

  it('creates a campus team with an active owner in the request organization', async () => {
    const { school } = await createTestSchoolWithPrincipal()
    const teacher = await createTestUser({ organization: { role: 'teacher', organizationId: school.organizationId! } })
    const response = await request(app)
      .post('/api/teams')
      .set('Cookie', `oi_session=${tokenFor(teacher)}`)
      .set('x-oi-organization-id', String(school.organizationId))
      .send({ id: unique('team'), name: unique('Team'), isPublic: true })
    expect(response.status).toBe(200)

    const team = await prisma.team.findUniqueOrThrow({
      where: { id: response.body.data.id },
      include: { TeamMember: true },
    })
    expect(team).toMatchObject({ organizationId: school.organizationId, scope: 'campus' })
    expect(team.TeamMember).toContainEqual(expect.objectContaining({ userId: teacher.user.id, role: 'owner', status: 'active' }))
  })
})
