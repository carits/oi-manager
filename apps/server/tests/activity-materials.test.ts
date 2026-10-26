import crypto from 'node:crypto'
import request, { type Response } from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { ActivityMaterialContracts } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { createTestSchool, createTestUser } from './helpers/testUser'
import {
  createMaterialFixture, createOtherMaterialActivity, materialApp, materialBytes, materialClient,
  materialFileName, materialRows, materialUrl, uploadMaterial,
  type MaterialFixture,
} from './helpers/activity-materials-fixture'

let fixture: MaterialFixture
beforeEach(async () => { fixture = await createMaterialFixture() })

function expectDenied(response: Response, status: number) {
  expect(response.status, response.text).toBe(status)
  expect(response.body.success).toBe(false)
  expect(response.body.data).toBeUndefined()
  expect(response.text).not.toContain(materialFileName)
}

function expectDownload(response: Response, bytes = materialBytes, name = materialFileName) {
  expect(response.status, response.text).toBe(200)
  const actual = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.text ?? '')
  expect(actual).toEqual(bytes)
  expect(response.headers['content-length']).toBe(String(bytes.length))
  expect(response.headers['content-type']).toMatch(/^text\/plain\b/)
  expect(decodeURIComponent(response.headers['content-disposition'])).toContain(name)
}

for (const kind of ['contest', 'training'] as const) {
  describe(`${kind} 活动资料真实 HTTP`, () => {
    const activityId = () => kind === 'contest' ? fixture.contest.id : fixture.session.id
    const url = () => materialUrl(kind, activityId())
    const manager = () => materialClient(fixture.manager, fixture.school.id)
    const student = () => materialClient(fixture.student, fixture.school.id)
    const rows = () => materialRows(kind, activityId())
    const ownerType = kind === 'contest' ? 'contest_material' : 'training_material'

    async function uploaded(options: Parameters<typeof uploadMaterial>[2] = {}) {
      const response = await uploadMaterial(manager(), url(), options)
      expect(response.status, response.text).toBe(201)
      expect(response.body.success).toBe(true)
      const dto = ActivityMaterialContracts.upload.data.parse(response.body.data)
      expect(Object.keys(response.body.data).sort()).toEqual([
        'id', 'fileName', 'fileSize', 'mimeType', 'description', 'uploadedAt', 'downloadUrl',
      ].sort())
      expect(dto.downloadUrl).toBe(`${url()}/${dto.id}/download`)
      return dto
    }

    async function hideUntilStarted() {
      if (kind === 'contest') {
        await prisma.contest.update({ where: { id: activityId() }, data: {
          status: 'upcoming', startAt: new Date(Date.now() + 3_600_000), endAt: new Date(Date.now() + 7_200_000),
        } })
      } else {
        await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: {
          lifecycle: 'PENDING', startedAt: null, runningSince: null,
        } })
      }
    }

    async function expectHidden(fileId: number, materialId: number) {
      const listed = await student().get(url())
      expect(listed.status, listed.text).toBe(200)
      expect(listed.body.data).toEqual({ items: [], available: false, canManage: false })
      expect(listed.text).not.toContain(materialFileName)
      expectDenied(await student().get(`${url()}/${materialId}/download`), 404)
      expectDenied(await student().get(`/api/files/${fileId}`), 404)
      expectDenied(await student().get(`/api/files/${fileId}/download`), 404)
      expectDenied(await request(materialApp).get(`/api/files/${fileId}/public`), 404)
      expectDenied(await student().get(`/api/files/by-owner/${ownerType}/${activityId()}`), 400)
    }

    it('上传、列表、修改说明、下载和撤下形成完整闭环，返回真实字节和私有归属', async () => {
      const beforeSnapshot = await prisma.trainingSessionProblem.findUniqueOrThrow({ where: { id: fixture.sessionProblem.id } })
      const material = await uploaded({ description: '第一版资料说明' })
      expect(material).toMatchObject({ fileName: materialFileName, fileSize: materialBytes.length, mimeType: 'text/plain', description: '第一版资料说明' })
      const [stored] = await rows()
      expect(stored).toMatchObject({ id: material.id, uploadedBy: fixture.manager.user.id, description: '第一版资料说明', withdrawnAt: null })
      expect(stored.File).toMatchObject({ ownerType, ownerId: String(activityId()), isPublic: false, accessLevel: 'private', fileSize: materialBytes.length })
      for (const [client, canManage] of [[manager(), true], [student(), false]] as const) {
        const listed = await client.get(url())
        expect(listed.status, listed.text).toBe(200)
        expect(listed.body.data).toEqual({ items: [material], available: true, canManage })
        expect(ActivityMaterialContracts.list.data.safeParse(listed.body.data).success).toBe(true)
      }
      const changed = await manager().patch(`${url()}/${material.id}`).send({ description: '修订后的资料说明' })
      expect(changed.status, changed.text).toBe(200)
      expect(changed.body.data).toEqual({ ...material, description: '修订后的资料说明' })
      const cleared = await manager().patch(`${url()}/${material.id}`).send({ description: null })
      expect(cleared.status, cleared.text).toBe(200)
      expect(cleared.body.data.description).toBeNull()
      expect((await rows())[0].description).toBeNull()
      const download = await student().get(material.downloadUrl)
      expectDownload(download)
      expect(download.headers['cache-control']).toBe('private, no-store')
      expect(download.headers['x-content-type-options']).toBe('nosniff')
      const metadata = await student().get(`/api/files/${stored.fileId}`)
      expect(metadata.status, metadata.text).toBe(200)
      expect(metadata.body.data).toMatchObject({ id: stored.fileId, originalName: materialFileName, isPublic: false })
      expectDownload(await student().get(`/api/files/${stored.fileId}/download`))
      expectDenied(await request(materialApp).get(`/api/files/${stored.fileId}/public`), 404)
      const withdrawn = await manager().delete(`${url()}/${material.id}`)
      expect(withdrawn.status, withdrawn.text).toBe(200)
      expect(withdrawn.body.data).toEqual({ id: material.id })
      expect((await rows())[0].withdrawnAt).toBeInstanceOf(Date)
      for (const client of [manager(), student()]) {
        const listed = await client.get(url())
        expect(listed.status).toBe(200)
        expect(listed.body.data.items).toEqual([])
        expectDenied(await client.get(material.downloadUrl), 404)
        expectDenied(await client.get(`/api/files/${stored.fileId}`), 404)
        expectDenied(await client.get(`/api/files/${stored.fileId}/download`), 404)
      }
      expectDenied(await manager().patch(`${url()}/${material.id}`).send({ description: '不能恢复' }), 404)
      expectDenied(await manager().delete(`${url()}/${material.id}`), 404)
      expectDenied(await request(materialApp).get(`/api/files/${stored.fileId}/public`), 404)
      expect(await prisma.trainingSessionProblem.findUniqueOrThrow({ where: { id: fixture.sessionProblem.id } })).toEqual(beforeSnapshot)
    })

    it('中文文件名按浏览器 UTF-8 正确保留，下载名称与上传一致', async () => {
      const name = '第一阶段课堂讲义与练习说明.txt'
      const material = await uploaded({ fileName: name })
      expect(material.fileName).toBe(name)
      expectDownload(await student().get(material.downloadUrl), materialBytes, name)
    })

    it('说明可省略；未开始只向管理者展示，普通列表不暴露文件名或下载入口', async () => {
      const material = await uploaded()
      expect(material.description).toBeNull()
      const [stored] = await rows()
      await hideUntilStarted()
      const listed = await manager().get(url())
      expect(listed.status).toBe(200)
      expect(listed.body.data).toEqual({ items: [material], available: true, canManage: true })
      expectDownload(await manager().get(material.downloadUrl))
      await expectHidden(stored.fileId, material.id)
    })

    it('资料不是公开文件，持久层误置 isPublic 也不能从 public 或赛前通用接口绕过', async () => {
      const material = await uploaded()
      const [stored] = await rows()
      await hideUntilStarted()
      await prisma.file.update({ where: { id: stored.fileId }, data: { isPublic: true } })
      await expectHidden(stored.fileId, material.id)
      expectDenied(await manager().get(`/api/files/${stored.fileId}/public`), 404)
    })

    it('所有领域入口均要求会话', async () => {
      const material = await uploaded()
      expectDenied(await request(materialApp).get(url()), 401)
      expectDenied(await request(materialApp).post(url()).field('requestKey', crypto.randomUUID())
        .attach('file', materialBytes, { filename: materialFileName, contentType: 'text/plain' }), 401)
      expectDenied(await request(materialApp).patch(`${url()}/${material.id}`).send({ description: null }), 401)
      expectDenied(await request(materialApp).delete(`${url()}/${material.id}`), 401)
      expectDenied(await request(materialApp).get(material.downloadUrl), 401)
    })

    it('学生和非管理教师即使能阅读，也不能上传、改说明或撤下', async () => {
      const material = await uploaded({ description: '不可越权修改' })
      if (kind === 'contest') {
        await prisma.contestParticipant.create({ data: {
          id: crypto.randomUUID(), contestId: activityId(), userId: String(fixture.peer.user.id), userType: 'teacher', accessStatus: 'active',
        } })
      } else {
        const participant = await prisma.trainingSessionParticipant.create({ data: { sessionId: activityId(), userId: fixture.peer.user.id } })
        await prisma.trainingRoundMember.create({ data: { roundId: fixture.round.id, groupId: fixture.group.id,
          participantId: participant.id, status: 'confirmed', confirmedAt: new Date() } })
      }
      for (const client of [student(), materialClient(fixture.peer, fixture.school.id)]) {
        expectDownload(await client.get(material.downloadUrl))
        expectDenied(await uploadMaterial(client, url()), 403)
        expectDenied(await client.patch(`${url()}/${material.id}`).send({ description: '伪造管理者' }), 403)
        expectDenied(await client.delete(`${url()}/${material.id}`), 403)
      }
      expect(await rows()).toHaveLength(1)
      expect((await rows())[0]).toMatchObject({ description: '不可越权修改', withdrawnAt: null })
    })

    it('同组织未参与者不能通过资源编号或通用文件入口枚举资料', async () => {
      const material = await uploaded()
      const [stored] = await rows()
      const outsider = materialClient(fixture.peer, fixture.school.id)
      expectDenied(await outsider.get(url()), 404)
      expectDenied(await outsider.get(material.downloadUrl), 404)
      expectDenied(await outsider.get(`/api/files/${stored.fileId}`), 404)
      expectDenied(await outsider.get(`/api/files/${stored.fileId}/download`), 404)
      expectDenied(await uploadMaterial(outsider, url()), 404)
      expectDenied(await outsider.patch(`${url()}/${material.id}`).send({ description: null }), 404)
      expectDenied(await outsider.delete(`${url()}/${material.id}`), 404)
    })

    it('本组织负责人是管理者，不依赖其本人参与阶段或比赛', async () => {
      const principal = await createTestUser({ organization: { role: 'school_principal', organizationId: fixture.school.id } })
      const client = materialClient(principal, fixture.school.id)
      await hideUntilStarted()
      const response = await uploadMaterial(client, url())
      expect(response.status, response.text).toBe(201)
      const listed = await client.get(url())
      expect(listed.status).toBe(200)
      expect(listed.body.data).toMatchObject({ available: true, canManage: true })
      expectDownload(await client.get(response.body.data.downloadUrl))
      expect((await client.patch(`${url()}/${response.body.data.id}`).send({ description: '负责人说明' })).status).toBe(200)
      expect((await client.delete(`${url()}/${response.body.data.id}`)).status).toBe(200)
    })

    it.each(['manager', 'student', 'school_principal', 'platform_admin', 'super_admin'] as const)('停用账号 %s 的旧会话不能读写资料', async role => {
      const material = await uploaded()
      const user = role === 'manager' ? fixture.manager : role === 'student' ? fixture.student
        : role === 'school_principal'
          ? await createTestUser({ organization: { role, organizationId: fixture.school.id } })
          : await createTestUser({ accountRole: role })
      const client = materialClient(user, fixture.school.id)
      await prisma.user.update({ where: { id: user.user.id }, data: { status: 'disabled' } })
      expectDenied(await client.get(url()), 401)
      expectDenied(await client.get(material.downloadUrl), 401)
      expectDenied(await uploadMaterial(client, url()), 401)
      expectDenied(await client.patch(`${url()}/${material.id}`).send({ description: null }), 401)
      expectDenied(await client.delete(`${url()}/${material.id}`), 401)
      const [stored] = await rows()
      expect(stored.withdrawnAt).toBeNull()
      expectDenied(await client.get(`/api/files/${stored.fileId}`), 401)
      expectDenied(await client.get(`/api/files/${stored.fileId}/download`), 401)
    })

    it.each(['manager', 'student'] as const)('组织成员关系失效后 %s 不能沿用旧会话', async role => {
      const material = await uploaded()
      const user = fixture[role]
      const client = materialClient(user, fixture.school.id)
      await prisma.organizationMembership.update({ where: { id: user.organization!.membershipId }, data: { status: 'removed' } })
      expectDenied(await client.get(url()), 403)
      expectDenied(await client.get(material.downloadUrl), 403)
      expectDenied(await uploadMaterial(client, url()), 403)
      expectDenied(await client.patch(`${url()}/${material.id}`).send({ description: null }), 403)
      expectDenied(await client.delete(`${url()}/${material.id}`), 403)
    })

    it.each(['status', 'revokedAt'] as const)('参与关系通过 %s 撤销后资料和通用文件入口同时失效', async mode => {
      const material = await uploaded()
      const [stored] = await rows()
      if (kind === 'contest') {
        await prisma.contestParticipant.update({ where: { id: fixture.contestParticipant.id }, data:
          mode === 'status' ? { accessStatus: 'removed' } : { accessRevokedAt: new Date() } })
      } else {
        await prisma.trainingSessionParticipant.update({ where: { id: fixture.participant.id }, data:
          mode === 'status' ? { status: 'removed' } : { accessRevokedAt: new Date() } })
      }
      expectDenied(await student().get(url()), 404)
      expectDenied(await student().get(material.downloadUrl), 404)
      expectDenied(await student().get(`/api/files/${stored.fileId}`), 404)
      expectDenied(await student().get(`/api/files/${stored.fileId}/download`), 404)
      expectDownload(await manager().get(material.downloadUrl))
    })

    it('额外上传字段不能伪造文件引用、操作者、归属或公开标记', async () => {
      for (const [field, value] of Object.entries({ fileId: '123', actor: '1', actorUserId: '1', uploadedBy: '1', ownerType: 'user', ownerId: '1', isPublic: 'true' })) {
        const response = await uploadMaterial(manager(), url()).field(field, value)
        expectDenied(response, 422)
        expect(await rows()).toHaveLength(0)
      }
      expect(await prisma.file.count({ where: { ownerType, ownerId: String(activityId()) } })).toBe(0)
    })

    it('缺少文件、缺少请求键、非 UUID 请求键及多文件均被拒绝且不留下资料', async () => {
      expectDenied(await manager().post(url()).field('requestKey', crypto.randomUUID()), 422)
      expectDenied(await manager().post(url()).attach('file', materialBytes, { filename: materialFileName, contentType: 'text/plain' }), 422)
      expectDenied(await uploadMaterial(manager(), url(), { requestKey: 'not-a-uuid' }), 422)
      expectDenied(await uploadMaterial(manager(), url(), { description: 'x'.repeat(1001) }), 422)
      expectDenied(await uploadMaterial(manager(), url()).attach('file', materialBytes, { filename: 'second.txt', contentType: 'text/plain' }), 422)
      expect(await rows()).toHaveLength(0)
    })

    it('说明更新仅接受 null 或受限字符串，不允许其他字段顺带修改', async () => {
      const material = await uploaded({ description: '保留原说明' })
      const original = (await rows())[0]
      for (const body of [{}, { description: 1 }, { description: false }, { description: [] },
        { description: 'x'.repeat(1001) }, { description: null, fileId: original.fileId },
        { description: null, actor: fixture.manager.user.id }, { description: null, uploadedBy: fixture.student.user.id },
        { description: null, isPublic: true }]) {
        expectDenied(await manager().patch(`${url()}/${material.id}`).send(body), 422)
      }
      expect((await rows())[0]).toEqual(original)
    })

    it('沿用扩展名、MIME 和真实内容校验，不接受伪装 PDF、PNG 或含二进制的文本', async () => {
      for (const options of [
        { fileName: 'payload.exe', mimeType: 'application/octet-stream', bytes: Buffer.from('MZ') },
        { fileName: 'fake.pdf', mimeType: 'application/pdf', bytes: Buffer.from('not a PDF') },
        { fileName: 'fake.png', mimeType: 'image/png', bytes: Buffer.from('not a PNG') },
        { fileName: 'notes.txt', mimeType: 'application/pdf', bytes: materialBytes },
        { fileName: 'binary.txt', mimeType: 'text/plain', bytes: Buffer.from([0x41, 0, 0x42]) },
      ]) expectDenied(await uploadMaterial(manager(), url(), options), 422)
      expect(await rows()).toHaveLength(0)
      expect(await prisma.file.count({ where: { ownerType, ownerId: String(activityId()) } })).toBe(0)
    })

    it('真实 multipart 超过 50 MiB 返回 413，不写入资料或 File', async () => {
      const response = await uploadMaterial(manager(), url(), { bytes: Buffer.alloc(50 * 1024 * 1024 + 1, 0x61) })
      expectDenied(response, 413)
      expect(await rows()).toHaveLength(0)
      expect(await prisma.file.count({ where: { ownerType, ownerId: String(activityId()) } })).toBe(0)
    })

    it('同一 UUID 的顺序重试与并发重试只产生一条资料和一份有效文件', async () => {
      const requestKey = crypto.randomUUID()
      const first = await uploaded({ requestKey, description: '首次请求' })
      const retry = await uploaded({ requestKey, description: '重试不覆盖' })
      expect(retry).toEqual(first)
      const concurrentKey = crypto.randomUUID()
      const concurrent = await Promise.all([
        uploadMaterial(manager(), url(), { requestKey: concurrentKey }),
        uploadMaterial(manager(), url(), { requestKey: concurrentKey }),
      ])
      for (const response of concurrent) expect(response.status, response.text).toBe(201)
      expect(concurrent[0].body.data).toEqual(concurrent[1].body.data)
      expect(await rows()).toHaveLength(2)
      expect((await rows()).filter(row => row.requestKey === concurrentKey)).toHaveLength(1)
      expect(await prisma.file.count({ where: { ownerType, ownerId: String(activityId()), status: 'active', deletedAt: null } })).toBe(2)
      const listed = await student().get(url())
      expect(listed.status).toBe(200)
      expect(new Set(listed.body.data.items.map((item: { id: number }) => item.id)).size).toBe(2)
    })

    it('请求键不可跨资源或操作者重放，撤下后同键也不能复活资料', async () => {
      const requestKey = crypto.randomUUID()
      const material = await uploaded({ requestKey })
      const otherId = await createOtherMaterialActivity(kind, fixture)
      expectDenied(await uploadMaterial(manager(), materialUrl(kind, otherId), { requestKey }), 409)
      const principal = await createTestUser({ organization: { role: 'school_principal', organizationId: fixture.school.id } })
      expectDenied(await uploadMaterial(materialClient(principal, fixture.school.id), url(), { requestKey }), 409)
      expect(await materialRows(kind, otherId)).toHaveLength(0)
      expect((await manager().delete(`${url()}/${material.id}`)).status).toBe(200)
      expectDenied(await uploadMaterial(manager(), url(), { requestKey }), 409)
      expect(await rows()).toHaveLength(1)
      const fresh = await uploaded()
      expect(fresh.id).not.toBe(material.id)
    })

    it('不能将另一活动的 materialId 或不关联的 fileId 用作本活动资料', async () => {
      const otherId = await createOtherMaterialActivity(kind, fixture)
      const otherUrl = materialUrl(kind, otherId)
      const other = await uploadMaterial(manager(), otherUrl)
      expect(other.status, other.text).toBe(201)
      expectDenied(await manager().get(`${url()}/${other.body.data.id}/download`), 404)
      expectDenied(await manager().patch(`${url()}/${other.body.data.id}`).send({ description: '串改其他活动' }), 404)
      expectDenied(await manager().delete(`${url()}/${other.body.data.id}`), 404)
      const unrelated = await prisma.file.create({ data: {
        id: 2_000_001, relativePath: 'private/unrelated-material-test', fileName: 'unrelated.txt', originalName: 'unrelated.txt',
        mimeType: 'text/plain', fileSize: 1, category: 'attachment', ownerType: 'user', ownerId: String(fixture.manager.user.id), isPublic: false,
      } })
      expectDenied(await manager().get(`${otherUrl}/${unrelated.id}/download`), 404)
      expectDenied(await manager().patch(`${otherUrl}/${unrelated.id}`).send({ description: null }), 404)
      expectDenied(await manager().delete(`${otherUrl}/${unrelated.id}`), 404)
      expect((await materialRows(kind, otherId))[0].withdrawnAt).toBeNull()
    })

    it('管理者和参与者切换到另一个有效组织后不能读取或修改原组织资料', async () => {
      const material = await uploaded()
      const [stored] = await rows()
      const schoolB = await createTestSchool({ name: '附件专项另一学校' })
      for (const user of [fixture.manager, fixture.student]) {
        const role = user.organization!.role
        const membership = await prisma.organizationMembership.create({ data: {
          organizationId: schoolB.id, userId: user.user.id, memberRole: role,
          relationType: role === 'student' ? 'enrolled' : 'employee', status: 'active', joinedAt: new Date(),
          RoleAssignments: { create: { roleKey: role, source: 'test_fixture' } },
        } })
        if (role === 'student') {
          await prisma.organizationStudentProfile.create({ data: { membershipId: membership.id, name: '另一学校学员', status: 'active' } })
        } else {
          await prisma.organizationTeacherProfile.create({ data: { id: crypto.randomUUID(), membershipId: membership.id, name: '另一学校教师', status: 'active' } })
        }
        const cross = materialClient(user, schoolB.id)
        expectDenied(await cross.get(url()), 404)
        expectDenied(await cross.get(material.downloadUrl), 404)
        expectDenied(await uploadMaterial(cross, url()), 404)
        expectDenied(await cross.patch(`${url()}/${material.id}`).send({ description: null }), 404)
        expectDenied(await cross.delete(`${url()}/${material.id}`), 404)
        expectDenied(await cross.get(`/api/files/${stored.fileId}`), 404)
        expectDenied(await cross.get(`/api/files/${stored.fileId}/download`), 404)
      }
      expectDownload(await manager().get(material.downloadUrl))
    })

    it('非法资源编号和资料编号在 HTTP 边界拒绝', async () => {
      for (const invalid of ['0', '-1', '01', '2147483648', 'not-an-id']) {
        expectDenied(await manager().get(materialUrl(kind, activityId()).replace(`/${activityId()}/materials`, `/${invalid}/materials`)), 400)
        expectDenied(await manager().get(`${url()}/${invalid}/download`), 400)
        expectDenied(await manager().patch(`${url()}/${invalid}`).send({ description: null }), 400)
        expectDenied(await manager().delete(`${url()}/${invalid}`), 400)
      }
    })
  })
}

describe('训练整场资料的阶段授权边界', () => {
  const url = () => materialUrl('training', fixture.session.id)
  const manager = () => materialClient(fixture.manager, fixture.school.id)
  const student = () => materialClient(fixture.student, fixture.school.id)

  async function uploaded() {
    const response = await uploadMaterial(manager(), url())
    expect(response.status, response.text).toBe(201)
    const material = ActivityMaterialContracts.upload.data.parse(response.body.data)
    const row = await prisma.trainingSessionMaterial.findUniqueOrThrow({ where: { id: material.id } })
    return { material, fileId: row.fileId }
  }

  async function expectUnavailable(material: { downloadUrl: string }, fileId: number) {
    const listed = await student().get(url())
    expect(listed.status, listed.text).toBe(200)
    expect(listed.body.data).toEqual({ items: [], available: false, canManage: false })
    expectDenied(await student().get(material.downloadUrl), 404)
    expectDenied(await student().get(`/api/files/${fileId}`), 404)
    expectDenied(await student().get(`/api/files/${fileId}/download`), 404)
  }

  async function pendingRound() {
    const round = await prisma.trainingSessionRound.create({ data: {
      sessionId: fixture.session.id, name: '下一阶段', orderIndex: 1, lifecycle: 'PENDING',
    } })
    const group = await prisma.trainingSessionGroup.create({ data: { roundId: round.id, name: '下一阶段组' } })
    await prisma.trainingSession.update({ where: { id: fixture.session.id }, data: { currentRoundId: round.id } })
    return { round, group }
  }

  async function grantHistory() {
    return prisma.trainingRoundProblemAccess.create({ data: {
      roundId: fixture.round.id, groupId: fixture.group.id, participantId: fixture.participant.id,
      sessionProblemId: fixture.sessionProblem.id,
    } })
  }

  it.each(['invited', 'pending', 'removed'])('active participant 在已开始阶段只有 %s 成员状态时仍不可读整场资料', async status => {
    const { material, fileId } = await uploaded()
    await prisma.trainingRoundMember.update({ where: { id: fixture.member.id }, data: { status, confirmedAt: null } })
    await expectUnavailable(material, fileId)
  })

  it('仅有已确认的待开始阶段不能借用其他已开始阶段开放资料', async () => {
    const { material, fileId } = await uploaded()
    await prisma.trainingRoundMember.update({ where: { id: fixture.member.id }, data: { status: 'removed' } })
    const pending = await pendingRound()
    await prisma.trainingRoundMember.create({ data: {
      roundId: pending.round.id, groupId: pending.group.id, participantId: fixture.participant.id,
      status: 'confirmed', confirmedAt: new Date(),
    } })
    await expectUnavailable(material, fileId)
  })

  it('阶段即使写为 RUNNING，startedAt 为空仍不能向学员公开资料', async () => {
    const { material, fileId } = await uploaded()
    await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: { startedAt: null, runningSince: null } })
    await expectUnavailable(material, fileId)
  })

  it('只有邀请而没有 active participant 的账号不能读取资料或元信息', async () => {
    const { material, fileId } = await uploaded()
    const invited = await createTestUser({ organization: { role: 'student', organizationId: fixture.school.id } })
    await prisma.trainingInvitation.create({ data: {
      sessionId: fixture.session.id, inviteeUserId: invited.user.id, invitedBy: fixture.manager.user.id,
      status: 'pending', expiresAt: new Date(Date.now() + 86_400_000),
    } })
    await prisma.trainingRoundMember.create({ data: {
      roundId: fixture.round.id, groupId: fixture.group.id, invitedUserId: invited.user.id, status: 'invited',
    } })
    const client = materialClient(invited, fixture.school.id)
    expectDenied(await client.get(url()), 404)
    expectDenied(await client.get(material.downloadUrl), 404)
    expectDenied(await client.get(`/api/files/${fileId}`), 404)
    expectDenied(await client.get(`/api/files/${fileId}/download`), 404)
  })

  it('曾确认参加已开始阶段的 active participant 在进入下一待开始阶段后仍可读资料', async () => {
    const { material, fileId } = await uploaded()
    await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: { lifecycle: 'ENDED', runningSince: null, endedAt: new Date() } })
    await pendingRound()
    const listed = await student().get(url())
    expect(listed.status, listed.text).toBe(200)
    expect(listed.body.data).toEqual({ items: [material], available: true, canManage: false })
    expectDownload(await student().get(material.downloadUrl))
    expectDownload(await student().get(`/api/files/${fileId}/download`))
  })

  it('分组成员已移出但保留已开始阶段的历史题目授权时，active participant 仍可读资料', async () => {
    const { material, fileId } = await uploaded()
    await grantHistory()
    await prisma.trainingRoundMember.update({ where: { id: fixture.member.id }, data: { status: 'removed' } })
    await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: { lifecycle: 'ENDED', runningSince: null, endedAt: new Date() } })
    await pendingRound()
    const listed = await student().get(url())
    expect(listed.status, listed.text).toBe(200)
    expect(listed.body.data).toEqual({ items: [material], available: true, canManage: false })
    expectDownload(await student().get(material.downloadUrl))
    expectDownload(await student().get(`/api/files/${fileId}/download`))
  })

  it('只有 startedAt 为空阶段的题目授权不构成历史资料授权', async () => {
    const { material, fileId } = await uploaded()
    await grantHistory()
    await prisma.trainingRoundMember.update({ where: { id: fixture.member.id }, data: { status: 'removed' } })
    await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: { lifecycle: 'PENDING', startedAt: null, runningSince: null } })
    await expectUnavailable(material, fileId)
  })

  it('历史题目授权不抵消 participant 撤销，也不开放其他 participant 的历史授权', async () => {
    const { material, fileId } = await uploaded()
    await grantHistory()
    await prisma.trainingSessionParticipant.update({ where: { id: fixture.participant.id }, data: { accessRevokedAt: new Date() } })
    expectDenied(await student().get(url()), 404)
    expectDenied(await student().get(material.downloadUrl), 404)
    expectDenied(await student().get(`/api/files/${fileId}/download`), 404)
    const peerParticipant = await prisma.trainingSessionParticipant.create({ data: { sessionId: fixture.session.id, userId: fixture.peer.user.id } })
    expect(peerParticipant.status).toBe('active')
    const peer = materialClient(fixture.peer, fixture.school.id)
    const listed = await peer.get(url())
    expect(listed.status, listed.text).toBe(200)
    expect(listed.body.data).toEqual({ items: [], available: false, canManage: false })
    expectDenied(await peer.get(material.downloadUrl), 404)
    expectDenied(await peer.get(`/api/files/${fileId}/download`), 404)
  })

  it.each(['super_admin', 'platform_admin'] as const)('有效 %s 不需要参与阶段即可管理训练资料', async accountRole => {
    const admin = await createTestUser({ accountRole })
    const client = materialClient(admin)
    await prisma.trainingSessionRound.update({ where: { id: fixture.round.id }, data: { lifecycle: 'PENDING', startedAt: null, runningSince: null } })
    const response = await uploadMaterial(client, url())
    expect(response.status, response.text).toBe(201)
    const listed = await client.get(url())
    expect(listed.status).toBe(200)
    expect(listed.body.data).toMatchObject({ available: true, canManage: true })
    expectDownload(await client.get(response.body.data.downloadUrl))
    expect((await client.patch(`${url()}/${response.body.data.id}`).send({ description: '管理员资料' })).status).toBe(200)
    expect((await client.delete(`${url()}/${response.body.data.id}`)).status).toBe(200)
  })
})

it('删除无提交比赛不被资料引用阻塞，文件和审计仍保留且旧链接失效', async () => {
  const manager = materialClient(fixture.manager, fixture.school.id)
  const url = materialUrl('contest', fixture.contest.id)
  const uploaded = await uploadMaterial(manager, url)
  expect(uploaded.status, uploaded.text).toBe(201)
  const [material] = await materialRows('contest', fixture.contest.id)
  const deleted = await manager.delete(`/api/contests/${fixture.contest.id}`)
  expect(deleted.status, deleted.text).toBe(200)
  expect(await prisma.file.findUnique({ where: { id: material.fileId } })).toBeTruthy()
  expect(await prisma.platformAuditLog.count({ where: { action: 'contest.material.upload', targetId: String(fixture.contest.id) } })).toBe(1)
  expectDenied(await manager.get(uploaded.body.data.downloadUrl), 404)
  expectDenied(await manager.get(`/api/files/${material.fileId}/download`), 404)
})

describe('比赛题目配套文件投影与下载边界', () => {
  interface Attachment {
    id: string
    fileName: string
    fileUrl: string
    fileSize: number
    description: string | null
  }

  async function attachmentFixture() {
    const manager = materialClient(fixture.manager, fixture.school.id)
    const problem = await prisma.problem.create({ data: {
      platform: 'luogu', problemId: `P1000-${crypto.randomUUID()}`, title: '来源保密题', ownerId: fixture.manager.user.id,
      libraryScope: 'school', libraryKey: `organization:${fixture.school.id}`, organizationId: fixture.school.id,
      status: 'published', visibility: 'public',
    } })
    const contestProblem = await prisma.contestProblem.create({ data: {
      contestId: fixture.contest.id, canonicalProblemId: problem.id, orderIndex: 0,
      title: '比赛题一', alias: 'A', ojName: 'luogu', problemId: problem.problemId,
    } })
    const files = []
    for (const [index, name] of ['luogu-P1000-first.txt', 'luogu-P1000-second.txt', 'luogu-P1000-library.txt'].entries()) {
      const bytes = Buffer.from(`Real attachment ${index}\n`)
      const response = await manager.post('/api/files/upload')
        .field('category', 'attachment').field('ownerType', 'problem').field('ownerId', String(problem.id))
        .attach('file', bytes, { filename: name, contentType: 'text/plain' })
      expect(response.status, response.text).toBe(200)
      files.push({ id: response.body.data.id as number, name, bytes, url: `/api/files/${response.body.data.id}/download` })
    }
    // 两张业务表刻意使用相同数字编号，确保前缀真正消除聚合列表键冲突。
    const resource = await prisma.contestResource.create({ data: {
      id: 1_900_001, contestId: fixture.contest.id, contestProblemId: contestProblem.id,
      fileName: files[0].name, fileType: 'attachment', fileFormat: 'txt', fileUrl: files[0].url,
      uploadedBy: String(fixture.manager.user.id), uploadedAt: new Date('2026-10-20T01:00:00Z'),
    } })
    const secondResource = await prisma.contestResource.create({ data: {
      id: 1_900_002, contestId: fixture.contest.id, contestProblemId: contestProblem.id,
      fileName: files[1].name, fileType: 'attachment', fileFormat: 'txt', fileUrl: files[1].url,
      uploadedBy: String(fixture.manager.user.id), uploadedAt: new Date('2026-10-21T01:00:00Z'),
    } })
    const canonical = await prisma.problemAttachment.create({ data: {
      id: resource.id, problemId: problem.id, fileName: files[2].name, fileSize: files[2].bytes.length,
      fileUrl: files[2].url, description: 'luogu P1000 原题配套说明',
    } })
    return { manager, problem, contestProblem, files, resource, secondResource, canonical,
      base: `/api/contests/${fixture.contest.id}/problems/${contestProblem.id}` }
  }

  async function listAttachments(client: ReturnType<typeof materialClient>, base: string, problemId: number) {
    const single = await client.get(`${base}/attachments`)
    const aggregate = await client.get(`/api/contests/${fixture.contest.id}/attachments`)
    expect(single.status, single.text).toBe(200)
    expect(aggregate.status, aggregate.text).toBe(200)
    expect(Array.isArray(single.body.data)).toBe(true)
    const items = single.body.data as Attachment[]
    const combined = aggregate.body.data[String(problemId)] as Attachment[]
    expect(items).toHaveLength(3)
    expect(combined).toHaveLength(3)
    const byId = (values: Attachment[]) => [...values].sort((left, right) => left.id.localeCompare(right.id))
    expect(byId(items)).toEqual(byId(combined))
    return items
  }

  it('专用资源与题库附件编号前缀不冲突，管理者获得真实 fileSize 和原说明', async () => {
    const data = await attachmentFixture()
    const items = await listAttachments(data.manager, data.base, data.contestProblem.id)
    expect(new Set(items.map(item => item.id)).size).toBe(3)
    expect(items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: `contest-resource:${data.resource.id}`, fileName: data.files[0].name, fileSize: data.files[0].bytes.length }),
      expect.objectContaining({ id: `contest-resource:${data.secondResource.id}`, fileName: data.files[1].name, fileSize: data.files[1].bytes.length }),
      expect.objectContaining({ id: `problem-attachment:${data.canonical.id}`, fileName: data.files[2].name,
        fileSize: data.files[2].bytes.length, description: data.canonical.description }),
    ]))
    for (const item of items) {
      const file = data.files.find(candidate => item.fileUrl === `${data.base}/files/${candidate.id}`)
      expect(file).toBeDefined()
      expectDownload(await data.manager.get(item.fileUrl), file!.bytes, item.fileName)
    }
    const materials = await data.manager.get(materialUrl('contest', fixture.contest.id))
    expect(materials.status).toBe(200)
    expect(materials.body.data.items).toEqual([])
  })

  it('来源隐藏时单题、聚合和真实下载名称一致，不泄露原题号、原文件名或说明', async () => {
    const data = await attachmentFixture()
    const student = materialClient(fixture.student, fixture.school.id)
    const items = await listAttachments(student, data.base, data.contestProblem.id)
    expect(new Set(items.map(item => item.fileName)).size).toBe(3)
    expect(JSON.stringify(items)).not.toContain('luogu')
    expect(JSON.stringify(items)).not.toContain('P1000')
    for (const item of items) {
      expect(item.fileName).toMatch(/\.txt$/)
      expect(item.description).toBeNull()
      const file = data.files.find(candidate => item.fileUrl === `${data.base}/files/${candidate.id}`)
      expect(file).toBeDefined()
      const download = await student.get(item.fileUrl)
      expectDownload(download, file!.bytes, item.fileName)
      expect(decodeURIComponent(download.headers['content-disposition'])).not.toContain('luogu')
      expect(decodeURIComponent(download.headers['content-disposition'])).not.toContain('P1000')
      expectDenied(await student.get(`/api/files/${file!.id}/download`), 404)
      expectDenied(await student.get(`/api/files/${file!.id}`), 404)
    }
    await prisma.contest.update({ where: { id: fixture.contest.id }, data: { problemIdVisible: true } })
    const visible = await listAttachments(student, data.base, data.contestProblem.id)
    expect(visible.find(item => item.id === `problem-attachment:${data.canonical.id}`)).toMatchObject({
      fileName: data.files[2].name, description: data.canonical.description,
    })
  })

  it('题目下载不得借另一个题目或活动的 fileId，赛前也不能越过时间门禁', async () => {
    const data = await attachmentFixture()
    const student = materialClient(fixture.student, fixture.school.id)
    const otherProblem = await prisma.contestProblem.create({ data: {
      contestId: fixture.contest.id, orderIndex: 1, isCustom: true, title: '无附件题',
    } })
    expectDenied(await student.get(`/api/contests/${fixture.contest.id}/problems/${otherProblem.id}/files/${data.files[0].id}`), 404)
    const material = await uploadMaterial(data.manager, materialUrl('contest', fixture.contest.id))
    expect(material.status, material.text).toBe(201)
    const stored = await prisma.contestMaterial.findUniqueOrThrow({ where: { id: material.body.data.id } })
    expectDenied(await student.get(`${data.base}/files/${stored.fileId}`), 404)
    await prisma.contest.update({ where: { id: fixture.contest.id }, data: {
      status: 'upcoming', startAt: new Date(Date.now() + 3_600_000), endAt: new Date(Date.now() + 7_200_000),
    } })
    expectDenied(await student.get(`${data.base}/attachments`), 403)
    expectDenied(await student.get(`/api/contests/${fixture.contest.id}/attachments`), 403)
    expectDenied(await student.get(`${data.base}/files/${data.files[0].id}`), 403)
  })
})
