import path from 'node:path'
import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemListAssignmentSelectionSchema } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestTeam, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { selectAssignmentEntries } from '../src/modules/problem-list/application/problem-list-assignment-selection'

const ready = vi.hoisted(() => vi.fn())
// 此组只核验范围、权限与真实事务；物理文件检查由原有 readiness 专项负责。
vi.mock('../src/modules/problem/problem.judge-readiness.service', () => ({ getSlotJudgeReadiness: ready }))
const app = createTestApp()
let school: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
let team: Awaited<ReturnType<typeof createTestTeam>>
let list: { id: number }
let sections: Array<{ id: number; title: string; ProblemListEntry: Array<{ id: string; problemId: number }> }>
let token: string
const post = (path: string) => request(app).post(path).set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', String(school.school.id))
const body = () => ({ teamId: team.id, startTime: new Date(Date.now() + 60000).toISOString(), endTime: new Date(Date.now() + 3600000).toISOString() })
beforeEach(async () => {
  ready.mockReset().mockResolvedValue({ ready: true, pending: false, checks: [] })
  school = await createTestSchoolWithPrincipal()
  token = generateTestToken({ userId: school.principal.userId, username: school.principal.username, accountRole: 'user', workspaceMode: 'work' })
  team = await createTestTeam({ organizationId: school.school.id, ownerId: school.principal.userId })
  const problems = []
  for (let index = 0; index < 3; index++) {
    const problem = await prisma.problem.create({ data: { title: '章节题 ' + index, platform: 'carits', problemId: String(7100 + index), ownerId: school.principal.userId, status: 'published', visibility: 'public' } })
    problems.push(problem)
    const spec = { mode: 'acm', cases: [] }
    const graphHash = createHash('sha256').update(JSON.stringify(spec)).digest('hex')
    const dir = path.join(process.env.TESTDATA_DIR!, String(problem.id), 'isolated-fixture')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, '.slot-manifest.json'), JSON.stringify({
      problemId: problem.id, slot: 'STABLE', judgeConfigHash: 'config-fixture', graphHash, spec,
    }))
    await prisma.problemTestSetSlot.create({ data: { problemId: problem.id, slot: 'STABLE', mode: 'acm', source: 'test_fixture', judgeConfig: '{}', judgeConfigHash: 'config-fixture', graphHash, materializedPath: 'isolated-fixture', fencingToken: 3 } })
  }
  const created = await prisma.problemList.create({ data: { title: '章节作业题单', ownerId: String(school.principal.userId), organizationId: school.school.id, scope: 'campus',
    ProblemListSection: { create: [
      { title: '第一章', sortOrder: 0, ProblemListEntry: { create: [
        { id: randomUUID(), problemId: problems[1].id, sortOrder: 1, alias: '乙', notes: '保留备注' },
        { id: randomUUID(), problemId: problems[0].id, sortOrder: 0, alias: '甲' },
      ] } },
      { title: '第二章', sortOrder: 1, ProblemListEntry: { create: { id: randomUUID(), problemId: problems[2].id, sortOrder: 0 } } },
    ] } }, include: { ProblemListSection: { orderBy: { sortOrder: 'asc' }, include: { ProblemListEntry: { orderBy: { sortOrder: 'asc' } } } } } })
  list = created; sections = created.ProblemListSection
})
describe('题单章节转作业的范围与分类', () => {
  it('契约拒绝 UUID 章节、未知分类和空范围，选择顺序不能重排原教学顺序', () => {
    expect(ProblemListAssignmentSelectionSchema.safeParse({ sectionIds: [randomUUID()] }).success).toBe(false)
    expect(ProblemListAssignmentSelectionSchema.safeParse({ sectionIds: [] }).success).toBe(false)
    expect(ProblemListAssignmentSelectionSchema.safeParse({ entryCategories: [{ entryId: randomUUID(), category: 'OTHER' }] }).success).toBe(false)
    const result = selectAssignmentEntries(sections, { sectionIds: sections.map(section => section.id).reverse() })
    expect(result.map(entry => entry.problemId)).toEqual(sections.flatMap(section => section.ProblemListEntry.map(entry => entry.problemId)))
  })
  it('预检只检查所选章节，不因未选择的缺数据题阻断，也不创建数据', async () => {
    const excluded = sections[1].ProblemListEntry[0].problemId
    ready.mockImplementation(async (id: number) => ({ ready: id !== excluded, pending: false, checks: [] }))
    const response = await post('/api/problem-lists/' + list.id + '/assignment-preflight').send({ sectionIds: [sections[0].id] })
    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({ valid: true, total: 2, ready: 2, blocked: 0 })
    expect(ready.mock.calls.map(args => args[0])).toEqual(sections[0].ProblemListEntry.map(entry => entry.problemId))
    expect(await prisma.assignment.count()).toBe(0)
    expect(await prisma.problemTestSetSlot.count()).toBe(3)
  })
  it('创建作业保留章节顺序、必做选做挑战、别名与备注；原题单不变', async () => {
    const entries = sections.flatMap(section => section.ProblemListEntry)
    const response = await post('/api/problem-lists/' + list.id + '/create-assignment').send({ ...body(), sectionIds: [sections[1].id, sections[0].id],
      entryCategories: [{ entryId: entries[1].id, category: 'OPTIONAL' }, { entryId: entries[2].id, category: 'CHALLENGE' }] })
    expect(response.status).toBe(201)
    expect(response.body.data.status).toBe('OPEN')
    const created = await prisma.assignment.findUniqueOrThrow({ where: { id: response.body.data.assignmentId }, include: { Problems: { orderBy: { orderIndex: 'asc' } } } })
    expect(created.Problems.map(item => item.problemId)).toEqual(entries.map(item => item.problemId))
    expect(created.Problems.map(item => [item.category, item.required, item.orderIndex])).toEqual([['REQUIRED', true, 0], ['OPTIONAL', false, 1], ['CHALLENGE', false, 2]])
    expect(created.Problems[1].settings).toMatchObject({ alias: '乙', notes: '保留备注', sourceProblemListSectionTitle: '第一章' })
    expect(created.Problems.map(item => item.stableFencingToken)).toEqual([3, 3, 3])
    expect(await prisma.problemListEntry.count()).toBe(3)
    expect(await prisma.problemTestSetSlot.count()).toBe(3)
  })
  it('越界章节、未选条目分类、重复分类及重复章节均拒绝且不产生草稿', async () => {
    for (const selection of [
      { sectionIds: [sections[0].id + 999999] }, { sectionIds: [sections[0].id, sections[0].id] },
      { sectionIds: [sections[0].id], entryCategories: [{ entryId: sections[1].ProblemListEntry[0].id, category: 'OPTIONAL' }] },
      { entryCategories: [{ entryId: sections[0].ProblemListEntry[0].id, category: 'OPTIONAL' }, { entryId: sections[0].ProblemListEntry[0].id, category: 'REQUIRED' }] },
    ]) expect((await post('/api/problem-lists/' + list.id + '/create-assignment').send({ ...body(), ...selection })).status).toBe(422)
    expect(await prisma.assignment.count()).toBe(0)
  })
  it('预检成功不能替代实际创建时重新检查，缺失 Stable 时事务整体回滚', async () => {
    expect((await post('/api/problem-lists/' + list.id + '/assignment-preflight').send({ sectionIds: [sections[0].id] })).body.data.valid).toBe(true)
    ready.mockResolvedValue({ ready: false, pending: true, checks: [{ passed: false, code: 'WRITER_GATE_CLOSED' }] })
    expect((await post('/api/problem-lists/' + list.id + '/create-assignment').send({ ...body(), sectionIds: [sections[0].id] })).status).toBe(422)
    ready.mockResolvedValue({ ready: true, pending: false, checks: [] })
    await prisma.problemTestSetSlot.deleteMany({ where: { problemId: sections[0].ProblemListEntry[1].problemId } })
    expect((await post('/api/problem-lists/' + list.id + '/create-assignment').send({ ...body(), sectionIds: [sections[0].id] })).status).toBe(422)
    expect(await prisma.assignment.count()).toBe(0)
    expect(await prisma.assignmentProblem.count()).toBe(0)
  })
  it('重复题目明确拒绝，不静默删条目，不变成数据库 500', async () => {
    await prisma.problemListEntry.create({ data: { id: randomUUID(), sectionId: sections[1].id, problemId: sections[0].ProblemListEntry[0].problemId, sortOrder: 1 } })
    const response = await post('/api/problem-lists/' + list.id + '/assignment-preflight').send({})
    expect(response.status).toBe(422)
    expect(response.body.message).toContain('重复题目')
    expect(await prisma.assignment.count()).toBe(0)
  })
  it('其他组织和没有题单编辑权限的成员不能用范围参数绕过授权', async () => {
    const outsider = await createTestUser({ organization: { role: 'teacher', organizationId: school.school.id } })
    token = generateTestToken({ userId: outsider.user.id, username: outsider.user.username, accountRole: 'user', workspaceMode: 'work' })
    expect((await post('/api/problem-lists/' + list.id + '/create-assignment').send(body())).status).toBe(403)
    const other = await createTestSchoolWithPrincipal()
    token = generateTestToken({ userId: other.principal.userId, username: other.principal.username, accountRole: 'user', workspaceMode: 'work' })
    expect((await request(app).post('/api/problem-lists/' + list.id + '/assignment-preflight').set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', String(other.school.id)).send({})).status).toBe(403)
  })
})
