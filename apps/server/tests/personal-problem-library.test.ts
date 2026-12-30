import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import crypto from 'node:crypto'
import { defaultProtocolFor } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { createDataContributionWork } from '../src/modules/contribution/application/data-contribution-v2.service'
import { updateJudgeProgram } from '../src/modules/problem/problem.judge-program.service'
import { cleanupTestdataFixtures, createTestdataFixture, registerPracticeFixtureJudge } from './helpers/testdataFixture'

const app = createTestApp()
async function session(role: 'user' | 'super_admin' = 'user') {
  const { user } = await createTestUser({ accountRole: role })
  const actor = { userId: user.id, username: user.username, accountRole: role }
  const token = generateTestToken({ ...actor, workspaceMode: 'personal' })
  return { actor, client: createAuthenticatedRequest(app, token) }
}
const payload = (suffix = '') => ({
  title: '我的题目' + suffix,
  targetLibrary: { scope: 'personal' },
})

describe('个人题库所有权和可运行性', () => {
  beforeEach(() => vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1'))
  afterEach(async () => {
    await cleanupTestdataFixtures()
    vi.unstubAllEnvs()
  })

  it('相同标题分配独立 Carits 题号，列表与直接访问均按本人归属判断', async () => {
    const owner = await session(),
      peer = await session(),
      admin = await session('super_admin')
    const created = await owner.client.post('/api/problems').send(payload())
    expect(created.status, JSON.stringify(created.body)).toBe(201)
    const { id, updatedAt } = created.body.data
    expect(await prisma.problem.findUnique({ where: { id } })).toMatchObject({
      libraryKey: `personal:${owner.actor.userId}`,
      personalOwnerUserId: owner.actor.userId,
      organizationId: null,
      visibility: 'private',
    })
    const other = await peer.client.post('/api/problems').send(payload())
    expect(other.status).toBe(201)
    expect(other.body.data.id).not.toBe(id)
    expect(other.body.data.platform).toBe('carits')
    expect(other.body.data.problemId).not.toBe(created.body.data.problemId)
    const own = await owner.client.get('/api/problems?library=personal&keyword=' + created.body.data.problemId)
    expect(own.status, JSON.stringify(own.body)).toBe(200)
    expect(own.body.data.data.map((row: { id: number }) => row.id)).toEqual([id])
    for (const account of [peer, admin]) {
      expect((await account.client.get(`/api/problems/${id}`)).status).toBe(404)
      expect((await account.client.get(`/api/problems/${id}/hack-config`)).status).toBe(404)
      expect(
        (await account.client.put(`/api/problems/${id}`).send({ title: '越权', expectedUpdatedAt: updatedAt })).status,
      ).toBe(404)
    }
    expect(
      (await owner.client.post('/api/problems').send({ ...payload('P2'), personalOwnerUserId: peer.actor.userId })).status,
    ).toBe(422)
    expect(
      (await owner.client.put(`/api/problems/${id}`).send({ status: 'published', expectedUpdatedAt: updatedAt })).body.code,
    ).toBe('INVALID_PROBLEM_STATUS')
    const active = await owner.client.put(`/api/problems/${id}`).send({ status: 'active', expectedUpdatedAt: updatedAt })
    expect(active.status).toBe(200)
    const detail = await owner.client.get(`/api/problems/${id}`)
    expect(detail.status, JSON.stringify(detail.body)).toBe(200)
    expect(detail.body.data).toMatchObject({ status: 'active', permissions: { canEdit: true, canSubmit: false } })
    expect((await owner.client.post(`/api/problems/${id}/copy-to-school`)).status).toBe(410)
  })

  it('关闭写入后本人仍可查看既有题目，但不能继续创建及编辑', async () => {
    const { client } = await session()
    const created = await client.post('/api/problems').send(payload())
    expect(created.status).toBe(201)
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '0')
    expect((await client.post('/api/problems').send(payload('P2'))).status).toBe(403)
    const { id, updatedAt } = created.body.data
    const detail = await client.get(`/api/problems/${id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data.permissions.canEdit).toBe(false)
    expect((await client.put(`/api/problems/${id}`).send({ expectedUpdatedAt: updatedAt, title: '修改' })).status).toBe(404)
  })

  it('归档计入上限，两个并发请求只能占用最后一个名额', async () => {
    const { actor, client } = await session()
    await prisma.problem.createMany({
      data: Array.from({ length: 19 }, (_, i) => ({
        title: '额度测试',
        platform: 'luogu',
        problemId: String(i),
        libraryScope: 'personal',
        ownerType: 'user',
        ownerId: actor.userId,
        personalOwnerUserId: actor.userId,
        libraryKey: `personal:${actor.userId}`,
        visibility: 'private',
        status: i ? 'draft' : 'archived',
      })),
    })
    const responses = await Promise.all(['P20', 'P21'].map((value) => client.post('/api/problems').send(payload(value))))
    expect(responses.map((row) => row.status).sort()).toEqual([201, 409])
    expect(responses.find((row) => row.status === 409)?.body.code).toBe('PERSONAL_PROBLEM_QUOTA')
    expect(await prisma.problem.count({ where: { personalOwnerUserId: actor.userId } })).toBe(20)
  })

  it('本人从常规接口编写标准程序和 Validator、导入样例，其他账号无法下载隐藏数据', async () => {
    const { client, actor } = await session(),
      peer = await session()
    const created = await client.post('/api/problems').send(payload('P2100'))
    expect(created.status).toBe(201)
    const base = '/api/problems/' + created.body.data.id
    await registerPracticeFixtureJudge()
    await createTestdataFixture(created.body.data.id, actor.userId)
    for (const kind of ['standard', 'validator'] as const) {
      const body = {
        kind,
        name: kind,
        language: 'cpp17',
        protocol: defaultProtocolFor(kind, 'cpp17'),
        source: 'int main(){return 0;}',
        fixtures: [{ name: '空输入', stdin: '', expectedExitCode: 0 }],
      }
      const own = await client.post(base + '/judge-programs').send(body)
      expect(own.status, JSON.stringify(own.body)).toBe(201)
      expect((await peer.client.post(base + '/judge-programs').send(body)).status).toBe(404)
    }
    const intent = await client
      .post(base + '/data-imports')
      .send({ requestKey: crypto.randomUUID(), mode: 'append', source: 'sample' })
    expect(intent.status, JSON.stringify(intent.body)).toBe(201)
    const operationUrl = base + '/data-imports/' + intent.body.data.operationId
    const upload = await client
      .put(operationUrl + '/files/batch')
      .attach('files', Buffer.from('4\n'), 'example.in')
      .attach('files', Buffer.from('8\n'), 'example.out')
    expect(upload.status, JSON.stringify(upload.body)).toBe(200)
    const commit = await client.post(operationUrl + '/commit').send({ confirm: true })
    expect(commit.status, JSON.stringify(commit.body)).toBeLessThan(300)
    const files = await client.get(base + '/testdata')
    expect(files.status).toBe(200)
    expect(files.body.data.samples).toHaveLength(1)
    const sample = files.body.data.files.find(
      (f: { filename: string; source: string }) => f.source === 'sample' && f.filename.endsWith('.in'),
    )
    expect(sample.source).toBe('sample')
    const download = base + '/testdata/files/' + sample.id + '/download'
    expect((await client.get(download)).status).toBe(200)
    expect((await peer.client.get(download)).status).toBe(404)
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '0')
    expect((await client.get(download)).status).toBe(200)
    expect(
      (
        await client
          .post(base + '/data-imports')
          .send({ requestKey: crypto.randomUUID(), mode: 'append', source: 'official' })
      ).status,
    ).toBe(403)
  }, 60_000)

  it('个人程序须经编译和协议验证才能启用，验证后无须第二人审核，私题不能登记公共贡献', async () => {
    const { actor, client } = await session()
    const created = await client.post('/api/problems').send(payload())
    expect(created.status).toBe(201)
    const id = created.body.data.id as number
    const program = await prisma.problemJudgeProgram.create({
      data: {
        problemId: id,
        kind: 'generator',
        name: '生成器',
        language: 'python3',
        createdBy: String(actor.userId),
      },
    })
    const source = 'print(1)'
    const version = await prisma.problemJudgeProgramVersion.create({
      data: {
        problemId: String(id),
        programId: program.id,
        versionNumber: 1,
        language: 'python3',
        source,
        sourceSha256: crypto.createHash('sha256').update(source).digest('hex'),
        createdBy: String(actor.userId),
        lifecycleStatus: 'compiled',
        compileStatus: 'passed',
      },
    })
    const change = {
      user: actor,
      problemId: String(id),
      programId: String(program.id),
      currentVersionId: String(version.id),
    }
    await expect(updateJudgeProgram(change)).rejects.toMatchObject({ code: 'PROGRAM_VERSION_STATE_CONFLICT' })
    await prisma.problemJudgeProgramVersion.update({
      where: { id: version.id },
      data: { lifecycleStatus: 'verified', verifiedAt: new Date() },
    })
    const result = await updateJudgeProgram(change)
    expect(result.currentVersionId).toBe(String(version.id))
    expect(await prisma.contributionEvent.count({ where: { actorUserId: actor.userId } })).toBe(0)
    await expect(
      prisma.$transaction((tx) =>
        createDataContributionWork(tx, {
          problemId: id,
          sourceKind: 'UPLOAD',
          sourceRef: 'any',
          contributorUserId: actor.userId,
          inputSha256: 'a'.repeat(64),
          outputSha256: 'b'.repeat(64),
        }),
      ),
    ).rejects.toMatchObject({ code: 'PRIVATE_CONTRIBUTION_INELIGIBLE' })
  })
})
