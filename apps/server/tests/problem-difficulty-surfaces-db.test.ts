import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'

const app = createTestApp()
const evidenceFields = ['difficultyStatus', 'difficultyRevision', 'difficultyLegacy', 'difficultyExternalRatings']

describe('隔离数据库中的难度跨页面响应一致性', () => {
  it.each(['PENDING', 'SUGGESTED', 'REVIEW_REQUIRED'] as const)('管理者与普通读者均不能把 %s 的旧等级当作正式等级', async difficultyStatus => {
    const manager = await createTestUser({ accountRole: 'platform_admin' })
    const reader = await createTestUser()
    const problem = await prisma.problem.create({ data: { ownerId: manager.user.id, title: '待确认等级展示',
      platform: 'carits', problemId: 'DQ-UNCONFIRMED', libraryScope: 'platform', libraryKey: 'platform',
      status: 'published', difficulty: 'D7', difficultyStatus, difficultyLegacy: '历史中档' } })
    for (const user of [manager.user, reader.user]) {
      const request = createAuthenticatedRequest(app, generateTokenFromUser({ ...user, workspaceMode: 'personal' }))
      const detail = await request.get(`/api/problems/${problem.id}`)
      expect(detail.status, detail.body.message).toBe(200)
      expect(detail.body.data.difficulty).toBeNull()
      for (const field of evidenceFields) expect(detail.body.data).not.toHaveProperty(field)
      const browse = await request.get('/api/problems').query({ library: 'platform', keyword: problem.title })
      expect(browse.status, browse.body.message).toBe(200)
      expect(browse.body.data.data.find((item: any) => item.id === problem.id)).toMatchObject({ difficulty: null })
      const list = await prisma.problemList.create({ data: { title: '难度展示题单', scope: 'personal', ownerId: String(user.id), ownerType: 'user',
        ProblemListSection: { create: { title: '章节', ProblemListEntry: { create: { id: crypto.randomUUID(), problemId: problem.id } } } } },
        include: { ProblemListSection: { include: { ProblemListEntry: true } } } })
      const entry = list.ProblemListSection[0].ProblemListEntry[0]
      const listed = await request.get(`/api/problem-lists/${list.id}`)
      expect(listed.status, listed.body.message).toBe(200)
      const nested = listed.body.data.ProblemListSection[0].ProblemListEntry[0].Problem
      expect(nested.difficulty).toBeNull()
      for (const field of evidenceFields) expect(nested).not.toHaveProperty(field)
      const statement = await request.get(`/api/problem-lists/${list.id}/entries/${entry.id}/problem`)
      expect(statement.status, statement.body.message).toBe(200)
      expect(statement.body.data.difficulty).toBeNull()
    }
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: problem.id } })).toMatchObject({ difficulty: 'D7', difficultyStatus, difficultyLegacy: '历史中档' })
  })

  it('单档、待评定和非法难度参数经过真实查询契约，不能静默丢弃', async () => {
    const actor = await createTestUser({ accountRole: 'platform_admin' })
    const request = createAuthenticatedRequest(app, generateTokenFromUser({ ...actor.user, workspaceMode: 'personal' }))
    for (const [difficulty, difficultyStatus] of [['D0', 'CONFIRMED'], ['D10', 'CONFIRMED'], ['D7', 'PENDING']] as const) {
      await prisma.problem.create({ data: { ownerId: actor.user.id, title: '过滤状态夹具', platform: 'carits', problemId: `DQ-${difficulty}`,
        libraryScope: 'platform', libraryKey: 'platform', status: 'published', difficulty, difficultyStatus } })
    }
    for (const [filter, expected] of [[{ difficulty: 'D0' }, 'D0'], [{ difficultyMin: 'D10', difficultyMax: 'D10' }, 'D10'], [{ difficultyPending: 'true' }, null]] as const) {
      const response = await request.get('/api/problems').query({ library: 'platform', ...filter })
      expect(response.status, response.body.message).toBe(200)
      expect(response.body.data.total).toBe(1)
      expect(response.body.data.data).toEqual([expect.objectContaining({ difficulty: expected })])
    }
    for (const filter of [{ difficulty: 'D15' }, { difficultyMin: 'D01' }, { difficultyPending: 'yes' }]) {
      const response = await request.get('/api/problems').query({ library: 'platform', ...filter })
      expect(response.status).toBe(422)
      expect(response.body.code).toBe('API_CONTRACT_REQUEST_INVALID')
    }
    for (const filter of [{ difficultyMin: 'D11', difficultyMax: 'D9' }, { difficultyPending: 'true', difficulty: 'D0' }]) {
      const response = await request.get('/api/problems').query({ library: 'platform', ...filter })
      expect(response.status).toBe(400)
      expect(response.body.code).toBe('INVALID_DIFFICULTY_FILTER')
    }
  })
  it('已确认 D0–D14 在列表、详情和题单中完整保留，范围按数字过滤后分页', async () => {
    const actor = await createTestUser({ accountRole: 'platform_admin' })
    const request = createAuthenticatedRequest(app, generateTokenFromUser({ ...actor.user, workspaceMode: 'personal' }))
    const problems = []
    for (let level = 0; level <= 14; level++) {
      const problem = await prisma.problem.create({ data: { ownerId: actor.user.id, title: `正式难度回归 ${level}`,
        platform: 'carits', problemId: `DQ-${level}`, libraryScope: 'platform', libraryKey: 'platform', status: 'published',
        difficulty: `D${level}`, difficultyStatus: 'CONFIRMED' } })
      problems.push(problem)
      const detail = await request.get(`/api/problems/${problem.id}`)
      expect(detail.status, detail.body.message).toBe(200)
      expect(detail.body.data.difficulty).toBe(`D${level}`)
    }
    const list = await prisma.problemList.create({ data: { title: '十五档展示', scope: 'personal', ownerId: String(actor.user.id), ownerType: 'user',
      ProblemListSection: { create: { title: '全部档位', ProblemListEntry: { create: problems.map((problem, sortOrder) => ({ id: crypto.randomUUID(), problemId: problem.id, sortOrder })) } } } } })
    const listed = await request.get(`/api/problem-lists/${list.id}`)
    expect(listed.status, listed.body.message).toBe(200)
    expect(listed.body.data.ProblemListSection[0].ProblemListEntry.map((entry: any) => entry.Problem.difficulty)).toEqual(problems.map(problem => problem.difficulty))
    const browse = await request.get('/api/problems').query({ library: 'platform', pageSize: 100 })
    expect(browse.status, browse.body.message).toBe(200)
    expect(new Set(browse.body.data.data.map((problem: any) => problem.difficulty))).toEqual(new Set(problems.map(problem => problem.difficulty)))
    const filtered = await request.get('/api/problems').query({ library: 'platform', difficultyMin: 'D9', difficultyMax: 'D11', pageSize: 2 })
    expect(filtered.status, filtered.body.message).toBe(200)
    expect(filtered.body.data.total).toBe(3)
    expect(filtered.body.data.data).toHaveLength(2)
    for (const item of filtered.body.data.data) expect(['D9', 'D10', 'D11']).toContain(item.difficulty)
  })
})
