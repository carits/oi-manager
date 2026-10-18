import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  mapping: vi.fn(),
  users: vi.fn(),
  authorizations: vi.fn(),
}))

vi.mock('../src/prisma', () => ({
  prisma: {
    resourceIdMigrationMap: { findUnique: mocks.mapping },
    user: { findMany: mocks.users },
  },
}))
vi.mock('../src/modules/authorization/capabilities', () => ({
  resolveOrganizationAuthorizationsForOrganization: mocks.authorizations,
}))

import { excludedManagerIds } from '../src/modules/contest/application/contest-ranking.service'

describe('比赛榜单管理员排除', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.mapping.mockResolvedValue(null)
    mocks.users.mockResolvedValue([{ id: 888 }])
    mocks.authorizations.mockResolvedValue([
      { userId: 777, capabilities: new Set(['contest.manage']) },
    ])
  })

  const contest = (createdBy: string) => ({
    includeAdminInRanking: false,
    teamId: null,
    organizationId: 42,
    createdBy,
  })

  it('将旧 UUID 创建者映射为数字 ID，不清空参赛者榜单', async () => {
    mocks.mapping.mockResolvedValue({ newId: 319n })

    expect(await excludedManagerIds(contest('0534666f-44d8-491a-b62e-771fd95eefaa')))
      .toEqual([319, 777, 888])
    expect(mocks.mapping).toHaveBeenCalledWith({
      where: {
        modelName_oldId: {
          modelName: 'User',
          oldId: '0534666f-44d8-491a-b62e-771fd95eefaa',
        },
      },
      select: { newId: true },
    })
  })

  it('缺少旧 ID 映射时也不把无效值送入 SQL 过滤', async () => {
    const excluded = await excludedManagerIds(contest('missing-legacy-id'))
    expect(excluded).toEqual([777, 888])
    expect(excluded.every(Number.isSafeInteger)).toBe(true)
  })

  it('数字创建者不查询迁移映射', async () => {
    expect(await excludedManagerIds(contest('319'))).toEqual([319, 777, 888])
    expect(mocks.mapping).not.toHaveBeenCalled()
  })

  it('允许管理员参赛时不构造排除列表', async () => {
    expect(await excludedManagerIds({ ...contest('legacy-id'), includeAdminInRanking: true })).toEqual([])
    expect(mocks.mapping).not.toHaveBeenCalled()
  })
})
