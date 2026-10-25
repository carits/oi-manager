import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProblemContracts } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { cleanupTestdataFixtures, createTestdataFixture } from './helpers/testdataFixture'

const app = createTestApp()

async function createGraphProblem(ownerId: number) {
  // 专用数字身份避免复用其他回归遗留的文件目录；已有目录仍由夹具拒绝覆盖。
  const id = crypto.randomInt(10_000_000, 2_000_000_000)
  return prisma.problem.create({ data: {
    id, platform: 'carits', problemId: String(id), title: '测试图数字边界回归',
    ownerId, libraryScope: 'platform', libraryKey: 'platform',
    visibility: 'public', status: 'published', publishedAt: new Date(),
    statementType: 'none', solutionType: 'none',
  } })
}
let manager: Awaited<ReturnType<typeof createTestUser>>
let problem: Awaited<ReturnType<typeof createGraphProblem>>
let client: ReturnType<typeof createAuthenticatedRequest>

beforeEach(async () => {
  manager = await createTestUser({ accountRole: 'platform_admin' })
  problem = await createGraphProblem(manager.user.id)
  await createTestdataFixture(problem.id, manager.user.id, 'oi')
  client = createAuthenticatedRequest(app, generateTokenFromUser(manager.user))
})
afterEach(cleanupTestdataFixtures)

async function workspace() {
  const response = await client.get('/api/problems/' + problem.id + '/test-graph?slot=STABLE')
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return ProblemContracts.getTestGraph.data.parse(response.body.data)
}

async function graphDraft() {
  const current = await workspace()
  const testcase = current.testcases[0]
  expect(testcase).toBeDefined()
  return {
    requestId: crypto.randomUUID(), slot: 'STABLE' as const,
    expectedFencingToken: current.fencingToken,
    subtasks: [{
      id: 1, score: 100, if: [] as number[], groups: [
        { key: 'official-1', name: '官方测试组', kind: 'official' as const, score: 100, type: 'min' as const,
          cases: [{ testcaseId: testcase.id, input: testcase.input, output: testcase.output, source: testcase.source }] },
        { key: 'hack-gate', name: '系统测试组', kind: 'hack_gate' as const, score: 0, type: 'min' as const, cases: [] },
      ],
    }],
  }
}

async function immutableState() {
  return {
    problem: await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } }),
    slots: await prisma.problemTestSetSlot.findMany({ where: { problemId: problem.id }, orderBy: { slot: 'asc' } }),
    writers: await prisma.problemTestSetWriter.findMany({ where: { problemId: problem.id }, orderBy: { id: 'asc' } }),
    cases: await prisma.problemTestcase.findMany({ where: { problemId: problem.id }, orderBy: { id: 'asc' } }),
    readers: await prisma.problemTestSetReader.findMany({ where: { problemId: problem.id }, orderBy: { id: 'asc' } }),
  }
}

describe('测试图真实 HTTP 数字资源边界', () => {
  it('文本文件编号可重复登记同一测试点，不出现数字哈希锁错误', async () => {
    const current = await workspace()
    const testcase = current.testcases[0]
    const pairs = [{ inputFileId: testcase.inputFileId, outputFileId: testcase.outputFileId }]
    const before = await immutableState()
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await client.post('/api/problems/' + problem.id + '/test-graph/testcases').send({ pairs })
      expect(response.status, JSON.stringify(response.body)).toBe(200)
      const data = ProblemContracts.registerTestGraphTestcases.data.parse(response.body.data)
      expect(data.testcases).toHaveLength(1)
      expect(data.testcases[0].id).toBe(testcase.id)
    }
    expect(await immutableState()).toEqual(before)
  })

  it('真实文件上的文本测试点编号能够保存并往返，再次保存仍保留系统组及过期基准拒绝', async () => {
    const draft = await graphDraft()
    const saved = await client.put('/api/problems/' + problem.id + '/test-graph').send(draft)
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    const first = ProblemContracts.saveTestGraph.data.parse(saved.body.data)
    expect(first.mutation?.status).toBe('applied')
    expect(first.subtasks[0].groups[0].cases[0].testcaseId).toBe(draft.subtasks[0].groups[0].cases[0].testcaseId)
    expect(first.subtasks[0].groups.some(group => group.kind === 'hack_gate' && group.cases.length === 0)).toBe(true)
    const second = {
      requestId: crypto.randomUUID(), slot: 'STABLE', expectedFencingToken: first.fencingToken,
      subtasks: first.subtasks.map(subtask => ({ ...subtask, groups: subtask.groups.map(group =>
        ({ ...group, name: group.kind === 'official' ? '修改后的测试组' : group.name })) })),
    }
    const changed = await client.put('/api/problems/' + problem.id + '/test-graph').send(second)
    expect(changed.status, JSON.stringify(changed.body)).toBe(200)
    const updated = ProblemContracts.saveTestGraph.data.parse(changed.body.data)
    expect(updated.mutation?.status).toBe('applied')
    expect(updated.fencingToken).toBeGreaterThan(first.fencingToken)
    expect(updated.subtasks[0].groups.find(group => group.kind === 'official')?.name).toBe('修改后的测试组')
    const before = await immutableState()
    const stale = await client.put('/api/problems/' + problem.id + '/test-graph').send({ ...second, requestId: crypto.randomUUID() })
    expect(stale.status, JSON.stringify(stale.body)).toBe(409)
    expect(stale.body.code).toBe('TEST_GRAPH_STALE')
    const modifiedGate = updated.subtasks.map(subtask => ({ ...subtask, groups: subtask.groups.map(group =>
      ({ ...group, key: group.kind === 'hack_gate' ? 'forged-gate' : group.key })) }))
    const denied = await client.put('/api/problems/' + problem.id + '/test-graph').send({
      requestId: crypto.randomUUID(), slot: 'STABLE', expectedFencingToken: updated.fencingToken, subtasks: modifiedGate,
    })
    expect(denied.status, JSON.stringify(denied.body)).toBe(422)
    expect(denied.body.code).toBe('HACK_GATE_READ_ONLY')
    expect(await immutableState()).toEqual(before)
  })

  it('无效测试点编号逐项业务拒绝，不进入整数查询或留下写入及 Reader', async () => {
    const draft = await graphDraft()
    const before = await immutableState()
    for (const id of ['', '0', '-1', '1.5', '0x10', '1e2', ' 1 ', '2147483648', crypto.randomUUID()]) {
      const response = await client.put('/api/problems/' + problem.id + '/test-graph').send({
        ...draft, requestId: crypto.randomUUID(), subtasks: draft.subtasks.map(subtask => ({
          ...subtask, groups: subtask.groups.map(group => ({
            ...group, cases: group.cases.map(item => ({ ...item, testcaseId: id })),
          })),
        })),
      })
      expect(response.status, JSON.stringify(response.body)).toBe(422)
      expect(response.body.code).toBe('INVALID_TEST_GRAPH')
    }
    expect(await immutableState()).toEqual(before)
  })

  it('本题保存不能引用另一题的测试点，拒绝后两题均保持原样', async () => {
    const other = await createGraphProblem(manager.user.id)
    await createTestdataFixture(other.id, manager.user.id)
    const foreignCase = await prisma.problemTestcase.findFirstOrThrow({ where: { problemId: other.id } })
    const draft = await graphDraft()
    draft.subtasks[0].groups[0].cases[0].testcaseId = String(foreignCase.id)
    const before = await immutableState()
    const otherBefore = await prisma.problemTestSetSlot.findMany({ where: { problemId: other.id } })
    const response = await client.put('/api/problems/' + problem.id + '/test-graph').send(draft)
    expect(response.status, JSON.stringify(response.body)).toBe(422)
    expect(response.body.code).toBe('INVALID_TEST_GRAPH')
    expect(await immutableState()).toEqual(before)
    expect(await prisma.problemTestSetSlot.findMany({ where: { problemId: other.id } })).toEqual(otherBefore)
  })

  it('混合合法与非法文件配对整批拒绝，不静默跳过失败项', async () => {
    const current = await workspace()
    const testcase = current.testcases[0]
    const valid = { inputFileId: testcase.inputFileId, outputFileId: testcase.outputFileId }
    const before = await immutableState()
    for (const id of ['bad', '0', '-1', '1.2', '0x10', '1e2', '2147483648']) {
      const response = await client.post('/api/problems/' + problem.id + '/test-graph/testcases').send({
        pairs: [valid, { ...valid, inputFileId: id }],
      })
      expect(response.status, JSON.stringify(response.body)).toBe(422)
      expect(response.body.code).toBe('INVALID_TESTCASE_PAIR')
    }
    expect(await immutableState()).toEqual(before)
  })

  it('普通用户不能读取或改写测试图及登记测试点', async () => {
    const draft = await graphDraft()
    const current = await workspace()
    const testcase = current.testcases[0]
    const user = await createTestUser()
    const outsider = createAuthenticatedRequest(app, generateTokenFromUser(user.user))
    const before = await immutableState()
    expect((await outsider.get('/api/problems/' + problem.id + '/test-graph')).status).toBe(404)
    expect((await outsider.put('/api/problems/' + problem.id + '/test-graph').send(draft)).status).toBe(404)
    expect((await outsider.post('/api/problems/' + problem.id + '/test-graph/testcases').send({
      pairs: [{ inputFileId: testcase.inputFileId, outputFileId: testcase.outputFileId }],
    })).status).toBe(404)
    expect(await immutableState()).toEqual(before)
  })
})
