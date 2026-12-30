import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  status: 'pending',
  findCalls: 0,
  updateCalls: 0,
  existingProblems: [] as any[],
}))
const fetchedProblem = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock('../src/prisma', () => ({
  prisma: {
    ojFetchJob: {
      findFirst: vi.fn(async () => {
        state.findCalls += 1
        return state.status === 'pending'
          ? { id: 'job-1', platform: 'luogu', problemId: 'P1000', status: state.status, createdAt: new Date(0) }
          : null
      }),
      findMany: vi.fn(async () => state.status === 'pending'
        ? [{ id: 'job-1', platform: 'luogu', problemId: 'P1000' }]
        : []),
      updateMany: vi.fn(async ({ where, data }: any) => {
        state.updateCalls += 1
        if (where.id === 'job-1' && where.status === 'pending' && state.status === 'pending') {
          state.status = data.status
          return { count: 1 }
        }
        return { count: 0 }
      }),
    },
    problem: {
      findMany: vi.fn(async () => state.existingProblems),
    },
    $queryRaw: vi.fn(async () => state.existingProblems.some((problem: any) => Boolean(
      problem.description?.trim() || problem.statementPdfUrl ||
      problem.ProblemStatement?.some((statement: any) => statement.content?.trim() || statement.fileUrl),
    )) ? [{ id: 'job-1', createdProblemId: 42 }] : []),
    $queryRawUnsafe: vi.fn(async () => state.existingProblems.some((problem: any) => Boolean(
      problem.description?.trim() || problem.statementPdfUrl ||
      problem.ProblemStatement?.some((statement: any) => statement.content?.trim() || statement.fileUrl),
    )) ? [{ id: 'job-1', createdProblemId: 42 }] : []),
    $transaction: vi.fn(async (callback: any) => callback({
      $queryRaw: vi.fn(),
      problem: fetchedProblem,
      user: { findFirst: vi.fn(async () => ({ id: 'platform-manager' })) },
      problemStatement: { findMany: vi.fn(async () => []), deleteMany: vi.fn() },
      file: { findMany: vi.fn(async () => []) },
      problemAttachment: {
        findFirst: vi.fn(async () => ({ id: 'old-file', fileUrl: null })),
        delete: vi.fn(async () => undefined),
        create: vi.fn(async ({ data }: any) => ({ id: 'new-file', ...data })),
      },
      ojFetchJob: {
        updateMany: async ({ where, data }: any) => {
          state.updateCalls += 1
          if (where.id === 'job-1' && where.status === 'pending' && state.status === 'pending') {
            state.status = data.status
            return { count: 1 }
          }
          return { count: 0 }
        },
      },
    })),
  },
}))
vi.mock('../src/modules/problem/problem.access', () => ({
  canModifyProblem: vi.fn(),
  canViewProblem: vi.fn(),
}))

import {
  claimNextOjFetchJob,
  persistFetchedProblem,
  reconcileExistingOjFetchJobs,
  replaceProblemAttachment,
} from '../src/modules/oj-fetcher/application/oj-fetcher-queue.service'

describe('外部 OJ 题目发布状态', () => {
  const imported = {
    title: '导入题目', description: '导入题面',
    source: { platform: 'luogu' as const, problemId: 'P1000', url: 'https://www.luogu.com.cn/problem/P1000' },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    fetchedProblem.findFirst.mockResolvedValue(null)
    fetchedProblem.create.mockResolvedValue({ id: 42 })
  })

  it('将第一次导入的题目存为草稿，不设置发布时间', async () => {
    await expect(persistFetchedProblem('luogu', 'P1000', imported)).resolves.toMatchObject({ problemId: 42, created: true })
    const data = fetchedProblem.create.mock.calls[0][0].data
    expect(data).toMatchObject({ libraryScope: 'platform', status: 'draft' })
    expect(data).not.toHaveProperty('publishedAt')
  })

  it.each(['draft', 'published', 'archived'])('刷新题面时保留已有状态 %s', async status => {
    const existing = { id: 42, status, description: imported.description, statementType: 'markdown', statementPdfUrl: null }
    fetchedProblem.findFirst.mockResolvedValue(existing)
    fetchedProblem.findUnique.mockResolvedValue(existing)
    await expect(persistFetchedProblem('luogu', 'P1000', imported)).resolves.toMatchObject({ problemId: 42, created: false })
    expect(fetchedProblem.create).not.toHaveBeenCalled()
    const data = fetchedProblem.update.mock.calls[0][0].data
    expect(data).not.toHaveProperty('status')
    expect(data).not.toHaveProperty('publishedAt')
  })
})

describe('OJ fetch queue database claim', () => {
  beforeEach(() => {
    state.status = 'pending'
    state.findCalls = 0
    state.updateCalls = 0
    state.existingProblems = []
  })

  it('allows exactly one claimant across concurrent workers', async () => {
    const claims = await Promise.all(Array.from({ length: 20 }, () => claimNextOjFetchJob('luogu')))
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(claims.find(Boolean)).toMatchObject({ id: 'job-1', status: 'fetching' })
    expect(state.status).toBe('fetching')
  })
})


describe('OJ fetch queue reconciliation', () => {
  beforeEach(() => {
    state.status = 'pending'
    state.findCalls = 0
    state.updateCalls = 0
    state.existingProblems = []
  })

  it('terminates a pending job when a statement already exists', async () => {
    state.existingProblems = [{
      id: 42,
      platform: 'luogu',
      problemId: 'P1000',
      description: '已有题面',
      statementPdfUrl: null,
      ProblemStatement: [],
    }]
    await expect(reconcileExistingOjFetchJobs()).resolves.toEqual({ scanned: 1, reconciled: 1 })
    expect(state.status).toBe('success')
  })

  it('handles an existing attachment without a file URL', async () => {
    await expect(
      replaceProblemAttachment(42, 'statement.pdf', 10, '/api/files/new-file', '题面'),
    ).resolves.toMatchObject({ oldFileId: null })
  })

  it('keeps pending when the existing problem has no statement content', async () => {
    state.existingProblems = [{
      id: 42,
      platform: 'luogu',
      problemId: 'P1000',
      description: null,
      statementPdfUrl: null,
      ProblemStatement: [],
    }]
    await expect(reconcileExistingOjFetchJobs()).resolves.toEqual({ scanned: 0, reconciled: 0 })
    expect(state.status).toBe('pending')
  })
})
