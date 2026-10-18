import { beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import crypto from 'node:crypto'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { createTestProblem } from './helpers/problemListHelpers'
import { prisma } from '../src/prisma'

const app = createTestApp()

describe('problem Judge configuration boundary', () => {
  let manager: Awaited<ReturnType<typeof createTestUser>>
  let student: Awaited<ReturnType<typeof createTestUser>>
  let problem: Awaited<ReturnType<typeof createTestProblem>>
  let managerToken: string

  beforeEach(async () => {
    manager = await createTestUser({ accountRole: 'platform_admin' })
    student = await createTestUser({ organization: { role: 'student' } })
    problem = await createTestProblem({ ownerId: manager.user.id, title: 'Checker API 测试题' })
    managerToken = generateTokenFromUser(manager.user)
  })

  it('uploads, replaces, downloads and deletes one safe Checker source', async () => {
    const first = await request(app)
      .post(`/api/problems/${problem.id}/checker`)
      .set('Cookie', `oi_session=${managerToken}`)
      .attach('file', Buffer.from('#include <iostream>\nint main() { return 0; }\n'), {
        filename: 'checker.cpp',
        contentType: 'text/plain',
      })
    expect(first.status).toBe(200)
    expect(first.body.data.fileName).toBe('checker.cpp')

    const replacementSource = '#include <iostream>\nint main() { return 1; }\n'
    const replacement = await request(app)
      .post(`/api/problems/${problem.id}/checker`)
      .set('Cookie', `oi_session=${managerToken}`)
      .attach('file', Buffer.from(replacementSource), {
        filename: 'checker.cpp',
        contentType: 'text/plain',
      })
    expect(replacement.status).toBe(200)
    expect(await prisma.problemChecker.count({ where: { problemId: problem.id } })).toBe(1)

    const download = await request(app)
      .get(`/api/problems/${problem.id}/checker/checker.cpp/download`)
      .set('Cookie', `oi_session=${managerToken}`)
    expect(download.status).toBe(200)
    expect(download.text).toContain('return 1')

    const removed = await createAuthenticatedRequest(app, managerToken)
      .delete(`/api/problems/${problem.id}/checker/${replacement.body.data.id}`)
    expect(removed.status).toBe(200)
    expect((await createAuthenticatedRequest(app, managerToken)
      .get(`/api/problems/${problem.id}/checker`)).body.data).toEqual([])
    expect((await createAuthenticatedRequest(app, managerToken)
      .get(`/api/problems/${problem.id}/checker/checker.cpp/download`)).status).toBe(404)
  })

  it('rejects binary source content and hides Checker management from participants', async () => {
    const binary = await request(app)
      .post(`/api/problems/${problem.id}/checker`)
      .set('Cookie', `oi_session=${managerToken}`)
      .attach('file', Buffer.from([0, 1, 2, 3, 4]), {
        filename: 'checker.cpp',
        contentType: 'text/plain',
      })
    expect(binary.status).toBe(400)
    expect(binary.body.code).toBe('INVALID_CHECKER_FILE')
    expect(await prisma.problemChecker.count({ where: { problemId: problem.id } })).toBe(0)

    const studentClient = createAuthenticatedRequest(app, generateTokenFromUser(student.user))
    expect((await studentClient.get(`/api/problems/${problem.id}/checker`)).status).toBe(404)
  })

  it.each(['acm', 'oi'] as const)('全新 %s 题通过上传自动配对和首次配置进入可评测状态', async mode => {
    const client = createAuthenticatedRequest(app, managerToken)
    const count = mode === 'oi' ? 3 : 1
    const pairs = Array.from({ length: count }, (_, index) => ({ input: `${index + 1}.in`, output: `${index + 1}.out` }))
    for (const [index, pair] of pairs.entries()) {
      const upload = await request(app).post(`/api/problems/${problem.id}/testdata`)
        .set('Cookie', `oi_session=${managerToken}`)
        .attach('files', Buffer.from(`${index + 1}\n`), { filename: pair.input, contentType: 'text/plain' })
        .attach('files', Buffer.from(`${index + 1}\n`), { filename: pair.output, contentType: 'text/plain' })
      expect(upload.status, JSON.stringify(upload.body)).toBe(200)
    }
    expect(await prisma.problemTestcase.count({ where: { problemId: problem.id } })).toBe(count)
    const before = await client.get(`/api/problems/${problem.id}/judge-config`)
    expect(before.status).toBe(200)
    expect(before.body.data.expectedFencingToken).toBeNull()
    const config = mode === 'oi' ? { mode, checker_type: 'default', subtasks: [{ id: 1, score: 100, type: 'min', cases: pairs }] } : { mode, checker_type: 'default', cases: pairs }
    const saved = await client.put(`/api/problems/${problem.id}/judge-config`).send({
      requestId: crypto.randomUUID(), expectedUpdatedAt: before.body.data.updatedAt, expectedFencingToken: 0,
      problemType: 'default', timeLimit: 1000, memoryLimit: 256, config,
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.data.mutation.status).toBe('applied')
    const slot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    expect(slot).toMatchObject({ mode, source: 'initial' })
    const readiness = await client.get(`/api/problems/${problem.id}/local-judge-readiness`)
    expect(readiness.status, JSON.stringify(readiness.body)).toBe(200)
    expect(readiness.body.data.ready).toBe(true)
    if (mode === 'oi') {
      const graph = await client.get(`/api/problems/${problem.id}/test-graph?slot=STABLE`)
      expect(graph.status, JSON.stringify(graph.body)).toBe(200)
      expect(graph.body.data.subtasks).toHaveLength(1)
      expect(typeof graph.body.data.subtasks[0].dbId).toBe('string')
      expect(typeof graph.body.data.subtasks[0].groups[0].id).toBe('string')
      expect(typeof graph.body.data.subtasks[0].groups[0].cases[0].testcaseId).toBe('string')
      expect(typeof graph.body.data.files[0].id).toBe('string')
      expect(typeof graph.body.data.testcases[0].id).toBe('string')
      expect(graph.body.data.subtasks[0].groups.some((group: { kind: string; cases: unknown[] }) => group.kind === 'official' && group.cases.length === 3)).toBe(true)
    }
  })

  it('读取 OI 分组时保留完整分组，不要求不存在的子任务聚合字段', async () => {
    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig: 'mode: oi\nsubtasks:\n  - id: 1\n    score: 100\n    groups:\n      - id: official\n        kind: official\n        score: 100\n        type: min\n        cases:\n          - input: 1.in\n            output: 1.out\n' } })
    const response = await createAuthenticatedRequest(app, managerToken).get(`/api/problems/${problem.id}/judge-config`)
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    expect(response.body.data.config.subtasks[0]).not.toHaveProperty('type')
    expect(response.body.data.config.subtasks[0].groups[0]).toMatchObject({ id: 'official', type: 'min', cases: [{ input: '1.in', output: '1.out' }] })
  })

  it('已有 OI 配置真实读取保存后保留分组、依赖和测试点限制', async () => {
    const client = createAuthenticatedRequest(app, managerToken)
    for (const index of [1, 2]) {
      const uploaded = await request(app).post(`/api/problems/${problem.id}/testdata`)
        .set('Cookie', `oi_session=${managerToken}`)
        .attach('files', Buffer.from(`${index}\n`), { filename: `${index}.in`, contentType: 'text/plain' })
        .attach('files', Buffer.from(`${index}\n`), { filename: `${index}.out`, contentType: 'text/plain' })
      expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(200)
    }
    const config = { mode: 'oi', checker_type: 'default', subtasks: [
      { id: 1, score: 30, time: '800ms', memory: '64MB', groups: [
        { id: 'small', kind: 'official', score: 30, type: 'min', cases: [{ input: '1.in', output: '1.out', time: '600ms', memory: '32MB' }] },
      ] },
      { id: 2, score: 70, if: [1], groups: [
        { id: 'large', kind: 'official', score: 70, type: 'max', cases: [{ input: '2.in', output: '2.out' }] },
      ] },
    ] }
    const initial = await client.get(`/api/problems/${problem.id}/judge-config`)
    const initialized = await client.put(`/api/problems/${problem.id}/judge-config`).send({
      requestId: crypto.randomUUID(), expectedUpdatedAt: initial.body.data.updatedAt, expectedFencingToken: 0,
      config, problemType: 'default', timeLimit: 1000, memoryLimit: 256,
    })
    expect(initialized.status, JSON.stringify(initialized.body)).toBe(200)
    expect(initialized.body.data.mutation.status).toBe('applied')
    const before = await client.get(`/api/problems/${problem.id}/judge-config`)
    expect(before.status, JSON.stringify(before.body)).toBe(200)
    expect(before.body.data.config.subtasks[1].if).toEqual([1])
    const saved = await client.put(`/api/problems/${problem.id}/judge-config`).send({
      requestId: crypto.randomUUID(), expectedUpdatedAt: before.body.data.updatedAt,
      expectedFencingToken: before.body.data.expectedFencingToken, config: before.body.data.config,
      problemType: 'default', timeLimit: 2300, memoryLimit: 256,
    })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect(saved.body.data.mutation.status).toBe('applied')
    const after = await client.get(`/api/problems/${problem.id}/judge-config`)
    expect(after.status, JSON.stringify(after.body)).toBe(200)
    expect(after.body.data.timeLimit).toBe(2300)
    expect(after.body.data.config.subtasks).toEqual(before.body.data.config.subtasks)
    expect(after.body.data.config.subtasks[0]).toMatchObject({
      time: '800ms', memory: '64MB', groups: [expect.objectContaining({
        id: 'small', cases: [expect.objectContaining({ time: '600ms', memory: '32MB' })],
      })],
    })
  })

  it('validates judge limits before writing the problem', async () => {
    const response = await createAuthenticatedRequest(app, managerToken)
      .put(`/api/problems/${problem.id}/judge-config`)
      .send({ timeLimit: -1 })
    expect(response.status).toBe(400)
    expect(response.body.code).toBe('INVALID_JUDGE_LIMIT')
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).timeLimit).toBeNull()
  })
})
