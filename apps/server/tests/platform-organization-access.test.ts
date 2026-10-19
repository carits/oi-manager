import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createTestApp } from './helpers/testRequest'
import { prisma } from '../src/prisma'
import { getJwtSecret } from '../src/lib/jwtSecret'
import { platformOrganizationRouter } from '../src/routes/platform-organizations'

const app = createTestApp()
app.use('/api/platform/organizations', platformOrganizationRouter)

async function tokenFor(role: 'super_admin' | 'platform_admin') {
  const username = `org-admin-${crypto.randomUUID().slice(0, 8)}`
  const user = await prisma.user.create({ data: { username, passwordHash: await bcrypt.hash('test-password', 4), role, status: 'active' } })
  return jwt.sign({ userId: user.id, username, accountRole: role, sessionVersion: 1, workspaceMode: 'work' }, getJwtSecret(), { expiresIn: '1h' })
}

beforeEach(async () => {
  for (const table of ['User', 'Organization', 'OrganizationMembership', 'File']) {
    await prisma.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('"${table}"', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM "${table}"), 1), true)`,
    )
  }
})

describe('platform organization authorization', () => {
  it('keeps school lifecycle APIs super-admin only', async () => {
    const platformToken = await tokenFor('platform_admin')
    const superToken = await tokenFor('super_admin')
    const platformResponse = await request(app).get('/api/platform/organizations').set('Cookie', `oi_session=${platformToken}`)
    const superResponse = await request(app).get('/api/platform/organizations').set('Cookie', `oi_session=${superToken}`)
    expect(platformResponse.status).toBe(403)
    expect(superResponse.status).toBe(200)
  })

  it('creates verified schools and lets only super admins govern directory status', async () => {
    const superToken = await tokenFor('super_admin')
    const platformToken = await tokenFor('platform_admin')
    const suffix = crypto.randomUUID()
    const ownerId = (jwt.decode(superToken) as { userId: number }).userId
    const draft = async (kind: 'avatar' | 'logo') => prisma.file.create({ data: {
      relativePath: 'test/organization-branding',
      fileName: `${suffix}-${kind}.webp`,
      originalName: `${kind}.webp`,
      mimeType: 'image/webp',
      fileSize: 128,
      ownerType: 'organization_branding_draft',
      ownerId: String(ownerId),
      category: 'image',
    } })
    const [avatar, logo] = await Promise.all([draft('avatar'), draft('logo')])
    const created = await request(app).post('/api/platform/organizations').set('Cookie', `oi_session=${superToken}`).send({
      name: `目录治理学校-${suffix}`, username: `directory-principal-${suffix}`, teacherName: '目录负责人', password: 'test-password',
      avatarFileId: avatar.id, logoFileId: logo.id,
    })
    expect(created.status).toBe(201)
    const organizationId = created.body.data.organizationId
    const list = await request(app).get('/api/platform/organizations?directoryStatus=verified').set('Cookie', `oi_session=${superToken}`)
    const school = list.body.data.data.find((item: any) => item.id === organizationId)
    expect(school.directoryStatus).toBe('verified')

    const forbidden = await request(app).patch(`/api/platform/organizations/${organizationId}/directory-status`).set('Cookie', `oi_session=${platformToken}`).send({ status: 'hidden', reason: '内部学校', expectedUpdatedAt: school.updatedAt })
    expect(forbidden.status).toBe(403)
    const hidden = await request(app).patch(`/api/platform/organizations/${organizationId}/directory-status`).set('Cookie', `oi_session=${superToken}`).send({ status: 'hidden', reason: '内部学校', expectedUpdatedAt: school.updatedAt })
    expect(hidden.status).toBe(200)
    expect(hidden.body.data.school.directoryStatus).toBe('hidden')
  })
})
