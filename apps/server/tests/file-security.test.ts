import crypto from 'node:crypto'
import path from 'path'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { resolveStoragePath, validateMimeForExtension, validateUploadedFileContent } from '../src/lib/file-security'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'
import { createTestSchool, createTestTeam, createTestUser } from './helpers/testUser'

const app = createTestApp()

function tokenFor(user: Awaited<ReturnType<typeof createTestUser>>) {
  return generateTestToken({ userId: user.user.id, username: user.user.username, accountRole: user.user.accountRole })
}

describe('file storage security', () => {
  it('rejects paths that only share the storage root string prefix', () => {
    const root = path.resolve('/srv/oi/storage')
    expect(resolveStoragePath(root, 'public/avatar.png')).toBe(path.join(root, 'public/avatar.png'))
    expect(() => resolveStoragePath(root, '../storage-evil/secret')).toThrow(/path traversal/)
    expect(() => resolveStoragePath(root, '/etc/passwd')).toThrow(/path traversal/)
  })

  it('rejects forged binary uploads and binary data disguised as text', () => {
    expect(() => validateUploadedFileContent(Buffer.from('not a png'), 'avatar.png')).toThrow(/does not match/)
    expect(() => validateUploadedFileContent(Buffer.from([0x41, 0x00, 0x42]), 'answer.txt')).toThrow(/does not match/)
    expect(() => validateUploadedFileContent(Buffer.from('%PDF-1.7\n'), 'statement.pdf')).not.toThrow()
    expect(() => validateUploadedFileContent(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'avatar.png')).not.toThrow()
    expect(() => validateMimeForExtension('notes.txt', 'application/pdf')).toThrow(/MIME does not match/)
    expect(() => validateMimeForExtension('archive.zip', 'application/x-zip-compressed')).not.toThrow()
  })

  it('rejects a forged PNG through the multipart API', async () => {
    const user = await createTestUser({ organization: { role: 'student' } })
    const response = await request(app)
      .post('/api/files/upload')
      .set('Cookie', `oi_session=${tokenFor(user)}`)
      .attach('file', Buffer.from('not a png'), { filename: 'avatar.png', contentType: 'image/png' })
      .field('category', 'avatar')
      .field('ownerType', 'user')
      .field('ownerId', user.user.id)

    expect(response.status).toBe(400)
    expect(response.body.message).toMatch(/does not match/)
  })

  it('requires active membership and the matching organization for team files', async () => {
    const schoolA = await createTestSchool({ name: 'File School A' })
    const schoolB = await createTestSchool({ name: 'File School B' })
    const member = await createTestUser({ organization: { role: 'teacher', organizationId: schoolA.organizationId! } })
    const team = await createTestTeam({ organizationId: schoolA.organizationId!, ownerId: member.user.id, ownerType: 'teacher' })

    const local = await request(app)
      .get(`/api/files/by-owner/team/${team.id}`)
      .set('Cookie', `oi_session=${tokenFor(member)}`)
      .set('x-oi-organization-id', schoolA.organizationId!)
    expect(local.status).toBe(200)

    await prisma.organizationMembership.create({
      data: {
        organizationId: schoolB.organizationId!,
        userId: member.user.id,
        memberRole: 'teacher',
        RoleAssignments: { create: { roleKey: 'teacher', source: 'test_fixture' } },
        relationType: 'employee',
        status: 'active',
        joinedAt: new Date(),
      },
    })
    const crossOrganization = await request(app)
      .get(`/api/files/by-owner/team/${team.id}`)
      .set('Cookie', `oi_session=${tokenFor(member)}`)
      .set('x-oi-organization-id', schoolB.organizationId!)
    expect(crossOrganization.status).toBe(403)

    await prisma.teamMember.updateMany({
      where: { teamId: team.id, userId: member.user.id },
      data: { status: 'removed' },
    })
    const inactive = await request(app)
      .get(`/api/files/by-owner/team/${team.id}`)
      .set('Cookie', `oi_session=${tokenFor(member)}`)
      .set('x-oi-organization-id', schoolA.organizationId!)
    expect(inactive.status).toBe(403)
  })

  it('supports canonical organization contest files without requiring a team and isolates active organization context', async () => {
    const schoolA = await createTestSchool({ name: 'Contest File School A' })
    const schoolB = await createTestSchool({ name: 'Contest File School B' })
    const manager = await createTestUser({ organization: { role: 'school_principal', organizationId: schoolA.organizationId! } })
    const contest = await prisma.contest.create({
      data: {
        createdBy: String(manager.user.id),
        organizationId: schoolA.organizationId!,
        title: 'Organization Contest Files',
        contestDate: new Date(),
        startAt: new Date(Date.now() + 60_000),
        endAt: new Date(Date.now() + 120_000),
        scope: 'campus',
        status: 'upcoming',
        type: 'contest',
      },
    })

    const local = await request(app)
      .get(`/api/files/by-owner/contest/${contest.id}`)
      .set('Cookie', `oi_session=${tokenFor(manager)}`)
      .set('x-oi-organization-id', schoolA.organizationId!)
    expect(local.status).toBe(200)

    const privateFile = await prisma.file.create({
      data: {
        relativePath: 'private/contest',
        fileName: 'contest-note.txt',
        originalName: 'contest-note.txt',
        mimeType: 'text/plain',
        fileSize: 4,
        isPublic: false,
        accessLevel: 'private',
        ownerType: 'contest',
        ownerId: String(contest.id),
        category: 'attachment',
        status: 'active',
      },
    })
    const metadata = await request(app)
      .get(`/api/files/${privateFile.id}`)
      .set('Cookie', `oi_session=${tokenFor(manager)}`)
      .set('x-oi-organization-id', schoolA.organizationId!)
    expect(metadata.status).toBe(200)

    const otherMembership = await prisma.organizationMembership.create({
      data: {
        organizationId: schoolB.organizationId!,
        userId: manager.user.id,
        memberRole: 'school_principal',
        RoleAssignments: { create: { roleKey: 'school_principal', source: 'test_fixture' } },
        relationType: 'employee',
        status: 'active',
        joinedAt: new Date(),
      },
    })
    await prisma.organizationTeacherProfile.create({
      data: { id: crypto.randomUUID(), membershipId: otherMembership.id, name: '跨组织测试负责人', status: 'active' },
    })
    const crossOrganization = await request(app)
      .get(`/api/files/by-owner/contest/${contest.id}`)
      .set('Cookie', `oi_session=${tokenFor(manager)}`)
      .set('x-oi-organization-id', schoolB.organizationId!)
    expect(crossOrganization.status).toBe(403)
    const crossMetadata = await request(app)
      .get(`/api/files/${privateFile.id}`)
      .set('Cookie', `oi_session=${tokenFor(manager)}`)
      .set('x-oi-organization-id', schoolB.organizationId!)
    expect(crossMetadata.status).toBe(404)
    const crossDownload = await request(app)
      .get(`/api/files/${privateFile.id}/download`)
      .set('Cookie', `oi_session=${tokenFor(manager)}`)
      .set('x-oi-organization-id', schoolB.organizationId!)
    expect(crossDownload.status).toBe(404)
  })

  it('does not let global administrators browse arbitrary user files', async () => {
    const owner = await createTestUser({ organization: { role: 'student' } })
    const admin = await createTestUser({ accountRole: 'platform_admin' })
    const response = await request(app)
      .get(`/api/files/by-owner/user/${owner.user.id}`)
      .set('Cookie', `oi_session=${tokenFor(admin)}`)

    expect(response.status).toBe(403)
  })

  it('hides soft-deleted public file metadata from authenticated callers', async () => {
    const user = await createTestUser({ organization: { role: 'student' } })
    const file = await prisma.file.create({
      data: {
        relativePath: 'public/avatars',
        fileName: 'deleted.png',
        originalName: 'deleted.png',
        mimeType: 'image/png',
        fileSize: 8,
        isPublic: true,
        accessLevel: 'public',
        ownerType: 'user',
        ownerId: String(user.user.id),
        category: 'avatar',
        status: 'deleted',
        deletedAt: new Date(),
      },
    })
    const response = await request(app)
      .get(`/api/files/${file.id}`)
      .set('Cookie', `oi_session=${tokenFor(user)}`)
    expect(response.status).toBe(404)
  })
})
