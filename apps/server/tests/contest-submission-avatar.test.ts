import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ContestSubmissionListItemSchema } from '@oi-manager/contracts'

const mocks = vi.hoisted(() => ({
  users: vi.fn(),
  submissions: vi.fn(),
  count: vi.fn(),
  problems: vi.fn(),
  memberships: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: {
  user: { findMany: mocks.users },
  submission: { findMany: mocks.submissions, count: mocks.count },
  contestProblem: { findMany: mocks.problems },
  organizationMembership: { findMany: mocks.memberships },
} }))
import { queryContestSubmissions } from '../src/modules/contest/application/contest-submission-query.service'

describe('比赛提交账号头像', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.submissions.mockResolvedValue([{ userId: 'u1' }])
    mocks.count.mockResolvedValue(1)
    mocks.problems.mockResolvedValue([])
    mocks.memberships.mockResolvedValue([])
  })

  it('读取已授权提交用户的账号头像，不读取其他组织档案', async () => {
    mocks.users.mockResolvedValue([{ id: 'u1', username: 'alice', avatar: '/uploads/avatar.png' }])
    const result = await queryContestSubmissions({
      contest: { canonicalContestId: 'contest' }, requesterId: 'u1', isAdmin: false,
      filters: {}, pagination: { skip: 0, pageSize: 50 },
    })
    expect(mocks.users).toHaveBeenCalledWith({
      where: { id: { in: ['u1'] } }, select: { id: true, username: true, avatar: true },
    })
    expect(result.empty).toBe(false)
    if (!result.empty) expect(result.users[0].avatar).toBe('/uploads/avatar.png')
    expect(mocks.memberships).not.toHaveBeenCalled()
    expect(mocks.submissions.mock.calls[0][0].where.userId).toBe('u1')
  })

  it('普通用户查询他人提交时不额外读取头像', async () => {
    expect(await queryContestSubmissions({
      contest: { canonicalContestId: 'contest' }, requesterId: 'u1', isAdmin: false,
      filters: { userId: 'u2' }, pagination: { skip: 0, pageSize: 50 },
    })).toEqual({ empty: true })
    expect(mocks.users).not.toHaveBeenCalled()
  })

  it('返回契约保留真实头像和无头像状态', () => {
    const row = {
      id: 1, userId: 'u1', userName: 'Alice', username: 'alice',
      problemAlias: 'A', problemOrderIndex: 0, contestProblemId: null,
      language: 'cpp', result: 'Accepted', score: 100, timeUsed: 1,
      memoryUsed: 1024, codeLength: 20, ojRemoteId: null,
      createdAt: '2026-10-07T00:00:00.000Z',
    }
    for (const avatar of ['/uploads/avatar.png', null]) {
      expect(ContestSubmissionListItemSchema.parse({ ...row, avatar }).avatar).toBe(avatar)
    }
  })
})
