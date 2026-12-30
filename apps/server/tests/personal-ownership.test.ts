import { randomUUID, createHash } from 'node:crypto'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../src/prisma'
import { cleanupTestdataFixtures, prepareFixtureDirectory } from './helpers/testdataFixture'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { findPrimaryProblemIdentities, primaryIdentityKey } from '../src/modules/problem/problem.identity'
import { createProblem, getLibraryDirectory, getProblemDetail, listProblems } from '../src/modules/problem/application/problem-crud.service'
import { canModifyProblem, canUseProblem } from '../src/modules/problem/problem.authorization'
import { freezeActivityEvaluation, verifyActivityFiles, submissionEvaluation } from '../src/modules/problem/activity-evaluation-snapshot'

afterEach(async () => {
  vi.unstubAllEnvs()
  await cleanupTestdataFixtures()
})

async function teacher(): Promise<JwtPayload> {
  vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
  const { user } = await createTestUser()
  return { userId: user.id, username: user.username, accountRole: 'user', organizationId: 42,
    organizationCapabilities: ['problem.create', 'problem.manage:own'] } as JwtPayload
}

it('同一建题请求并发重试只占一次额度，跨学校可管理，管理员不能修改私人原题', async () => {
  const actor = await teacher()
  const request = { platform: 'carits', title: '同一道题', draftRequestId: randomUUID() }
  const results = await Promise.all([createProblem(actor, request), createProblem(actor, request)])
  expect(results[0].id).toBe(results[1].id)
  expect(results[0]).toMatchObject({ libraryScope: 'personal', visibility: 'private', status: 'draft' })
  await expect(createProblem(actor, { ...request, title: '不同的题' })).rejects.toMatchObject({ code: 'DRAFT_REQUEST_CONFLICT' })
  await expect(createProblem(actor, { ...request, targetLibrary: { scope: 'organization', organizationId: 42 } })).rejects.toMatchObject({ code: 'INVALID_LIBRARY_SCOPE' })
  expect(await getLibraryDirectory(actor)).toMatchObject({ personalUsage: { count: 1 } })
  const otherWorkspace = { ...actor, organizationId: 99 }
  const row = await prisma.problem.update({ where: { id: results[0].id }, data: { status: 'active' } })
  expect(canModifyProblem(otherWorkspace, row)).toBe(true)
  expect(canUseProblem(otherWorkspace, row)).toBe(true)
  const admin = { ...actor, userId: 999, accountRole: 'platform_admin' as const }
  expect(canModifyProblem(admin, row)).toBe(false)
  expect(canUseProblem(admin, row)).toBe(false)
  const query = (user: JwtPayload, library: string, ownerId?: string) => listProblems({ user, query: { library, ownerId },
    pagination: { page: 1, pageSize: 20, skip: 0 } })
  expect((await query(otherWorkspace, 'discover')).total).toBe(1)
  expect((await query(otherWorkspace, 'discover', String(actor.userId))).total).toBe(0)
  await prisma.problem.update({ where: { id: row.id }, data: { status: 'archived' } })
  expect((await query(otherWorkspace, 'personal')).total).toBe(1)
  expect((await query(otherWorkspace, 'discover')).total).toBe(0)
})

it('活动快照在原题改版后保持初始版本，文件损坏时拒绝执行', async () => {
  const actor = await teacher()
  const { id: problemId } = await createProblem(actor, { title: '评测快照', platform: 'carits' })
  const spec = { mode: 'acm', cases: [] }
  const graphHash = createHash('sha256').update(JSON.stringify(spec)).digest('hex')
  const root = await prepareFixtureDirectory(problemId)
  const dir = path.join(root, 'isolated-stable')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'checker'), 'original')
  await fs.writeFile(path.join(dir, '.slot-manifest.json'), JSON.stringify({ problemId, spec, graphHash, slot: 'STABLE', judgeConfigHash: 'config-v1' }))
  await prisma.problemTestSetSlot.create({ data: { problemId, slot: 'STABLE', mode: 'acm', source: 'test_fixture',
    judgeConfig: '{}', judgeConfigHash: 'config-v1', graphHash, materializedPath: 'isolated-stable', fencingToken: 7 } })
  const binding = { activityType: 'assignment' as const, referenceId: 19, problemId }
  const original = await prisma.$transaction(tx => freezeActivityEvaluation(tx, binding, 7))
  await prisma.problemTestSetSlot.updateMany({ where: { problemId }, data: { fencingToken: 8, judgeConfigHash: 'config-v2' } })
  await fs.writeFile(path.join(dir, 'checker'), 'new')
  const stored = await submissionEvaluation(prisma, { submitScope: 'assignment', assignmentProblemId: 19, problemInternalId: String(problemId) })
  expect(stored).toEqual(original)
  await verifyActivityFiles(problemId, original)
  await expect(prisma.$transaction(tx => freezeActivityEvaluation(tx, { ...binding, referenceId: 20 }, 7))).rejects.toThrow('评测数据已变化')
  const checker = path.join(root, original.materializedPath, 'checker')
  expect(await fs.readFile(checker, 'utf8')).toBe('original')
  await fs.writeFile(checker, 'changed')
  try { await expect(verifyActivityFiles(problemId, original)).rejects.toThrow('文件已变化') }
  finally { await fs.writeFile(checker, 'original') }
})

it('组织题仅在所属组织按权限可搜索和选用，切换工作区后即使是创建者也无法访问', async () => {
  const { school, principal } = await createTestSchoolWithPrincipal()
  const author = { ...await teacher(), organizationId: school.id, userId: principal.userId }
  const peer = { ...await teacher(), organizationId: school.id }
  const elsewhere = { ...author, organizationId: school.id + 1 }
  const personal = { ...author, organizationId: undefined, organizationCapabilities: [] }
  const create = (problemId: string, visibility: string, status = 'published') => prisma.problem.create({ data: {
    problemId, platform: 'carits', title: '校内题' + problemId, ownerId: author.userId,
    libraryScope: 'school', libraryKey: 'organization:' + school.id, organizationId: school.id, visibility, status,
  } })
  const shared = await create('7101', 'public')
  await create('7102', 'private')
  await create('7103', 'public', 'draft')
  const list = (user: JwtPayload, query: Record<string, string> = {}) => listProblems({
    user, query: { library: 'discover', ...query }, pagination: { page: 1, pageSize: 10, skip: 0 },
  })
  expect((await list(author)).total).toBe(2)
  expect((await list(author, { ownership: 'mine' })).total).toBe(0)
  expect((await list(peer, { ownership: 'organization' })).total).toBe(1)
  expect((await list(peer, { keyword: '7102' })).total).toBe(0)
  const identity = { platform: shared.platform, problemId: shared.problemId, canonicalProblemId: String(shared.id) }
  const lookup = async (user: JwtPayload) => (await findPrimaryProblemIdentities(user, [identity])).get(primaryIdentityKey(identity))
  expect(await lookup(peer)).toMatchObject({ kind: 'found', usable: true })
  for (const user of [personal, elsewhere]) {
    expect((await list(user)).total).toBe(0)
    expect((await list(user, { keyword: '7101', ownership: 'organization', random: 'true' })).total).toBe(0)
    await expect(getProblemDetail(user, String(shared.id))).rejects.toMatchObject({ code: 'PROBLEM_NOT_FOUND' })
    expect(await lookup(user)).toEqual({ kind: 'not_found' })
  }
})
