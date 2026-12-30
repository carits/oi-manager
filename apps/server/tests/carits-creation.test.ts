import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { createProblem, updateProblem } from '../src/modules/problem/application/problem-crud.service'
import { copySchoolProblemToPlatform } from '../src/modules/problem/problem.copy'
import { completeManualOjFetchJob } from '../src/modules/oj-fetcher/application/oj-fetcher-admin.service'
import { persistFetchedProblem } from '../src/modules/oj-fetcher/application/oj-fetcher-queue.service'

const app = createTestApp()
afterEach(() => vi.unstubAllEnvs())

it.each(['user', 'platform_admin', 'super_admin'] as const)('%s 只能创建系统编号的 Carits 私有草稿', async accountRole => {
  vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
  const { user } = await createTestUser({ accountRole })
  const actor = { userId: user.id, username: user.username, accountRole, workspaceMode: 'personal' as const }
  const client = createAuthenticatedRequest(app, generateTestToken(actor))
  const scope = accountRole === 'user' ? 'personal' : 'platform'
  const draft = { title: '原创题', targetLibrary: { scope }, draftRequestId: randomUUID() }
  const external = { ...draft, platform: 'hdu', problemId: '1000' }
  for (const body of [external, { ...draft, platform: 'carits', problemId: '9999' }]) {
    expect((await client.post('/api/problems').send(body)).status).toBe(422)
  }
  await expect(createProblem(actor, external)).rejects.toMatchObject({ code: 'EXTERNAL_PROBLEM_CREATION_FORBIDDEN' })
  expect(await prisma.problem.count({ where: { ownerId: user.id } })).toBe(0)
  const response = await client.post('/api/problems').send(draft)
  expect(response.status, JSON.stringify(response.body)).toBe(201)
  const saved = response.body.data
  expect(saved).toMatchObject({ platform: 'carits', libraryScope: scope, status: 'draft', visibility: 'private' })
  expect(Number(saved.problemId)).toBeGreaterThanOrEqual(1000)
  const changed = await client.put('/api/problems/' + saved.id).send({ platform: 'hdu', problemId: '1000', expectedUpdatedAt: saved.updatedAt })
  expect(changed.body.code).toBe('CARITS_PROBLEM_ID_IMMUTABLE')
  expect((await client.post('/api/problems').send(draft)).body.data.id).toBe(saved.id)
})

it('人工补题面不能首次入库，系统同步后才能补充，历史外部草稿不可改号', async () => {
  const { user } = await createTestUser({ accountRole: 'super_admin' })
  const actor = { userId: user.id, username: user.username, accountRole: 'super_admin' as const }
  const job = await prisma.ojFetchJob.create({ data: { id: randomUUID(), platform: 'luogu', problemId: 'P1000', status: 'pending' } })
  const manual = { title: '补充', content: '补充题面', language: 'zh' as const }
  await expect(completeManualOjFetchJob(job.id, manual)).rejects.toMatchObject({ statusCode: 409 })
  expect(await prisma.problem.count({ where: { platform: 'luogu' } })).toBe(0)
  const fetched = { title: '同步题目', description: '原题面', source: { platform: 'luogu' as const, problemId: 'P1000', url: 'https://example.invalid/P1000' } }
  await expect(persistFetchedProblem('luogu', 'P1001', fetched)).rejects.toMatchObject({ statusCode: 400 })
  const synced = await persistFetchedProblem('luogu', 'P1000', fetched)
  expect(synced.created).toBe(true)
  await expect(completeManualOjFetchJob(job.id, manual)).resolves.toMatchObject({ problemId: String(synced.problemId) })
  const draft = await prisma.problem.update({ where: { id: synced.problemId }, data: { status: 'draft', publishedAt: null } })
  expect(draft.title).toBe(manual.title)
  const version = { expectedUpdatedAt: draft.updatedAt.toISOString() }
  await expect(updateProblem(actor, String(draft.id), { ...version, platform: 'luogu', problemId: 'P2000' }))
    .rejects.toMatchObject({ code: 'PROBLEM_IDENTITY_LOCKED' })
  await expect(updateProblem(actor, String(draft.id), { ...version, title: '更正标题' }))
    .resolves.toMatchObject({ platform: 'luogu', problemId: 'P1000' })
})

it('收录历史个人题时分配 Carits 题号，重试复用副本，不改变原题', async () => {
  const { user } = await createTestUser()
  const manager = await createTestUser({ accountRole: 'platform_admin' })
  const source = await prisma.problem.create({ data: { title: '历史个人题', platform: 'hdu', problemId: '1234', ownerId: user.id,
    libraryScope: 'personal', libraryKey: 'personal:' + user.id, personalOwnerUserId: user.id, visibility: 'private' },
    include: { ProblemStatement: true, ProblemAttachment: true } })
  const leaseToken = randomUUID()
  const admission = await prisma.platformProblemAdmission.create({ data: { sourceProblemId: source.id, applicantUserId: user.id,
    Candidate: { create: { snapshotHash: 'fixture', frozenSnapshot: {}, progress: {}, leaseToken, leaseExpiresAt: new Date(Date.now() + 60000) } } } })
  const copy = () => copySchoolProblemToPlatform(String(source.id), String(manager.user.id), {
    admissionId: admission.id, frozenSource: source, leaseToken, assets: new Map(), saveAssets: async () => {},
  })
  const first = await copy()
  expect(first?.created).toMatchObject({ platform: 'carits', libraryScope: 'platform', sourceProblemId: source.id })
  expect((await copy())?.created?.id).toBe(first?.created?.id)
  expect(await prisma.problem.count({ where: { platform: 'hdu' } })).toBe(1)
})
