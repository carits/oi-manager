import { describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { validateRelatedSources } from '../src/modules/problem/problem.identity'

vi.mock('../src/prisma', () => ({ prisma: {} }))
vi.mock('../src/modules/problem/problem.access', () => ({ getGrantedPlatformProblemIds: async () => new Set() }))
vi.mock('../src/modules/problem/problem.authorization', () => ({
  canViewProblem: () => true,
  canUseProblem: (_user: unknown, row: { status: string }) => row.status === 'published',
}))

const user = { userId: 1 } as JwtPayload
const primary = { platform: 'carits', problemId: '1000' }
const source = { platform: 'luogu', problemId: 'P1001' }
const row = { ...source, libraryScope: 'platform', id: 12, status: 'published', visibility: 'public' }
function client(rows: unknown[]) {
  return { problem: { findMany: vi.fn().mockResolvedValue(rows) } } as unknown as Prisma.TransactionClient
}

describe('保存关联来源', () => {
  it('仅允许有权限使用的真实主来源', async () => {
    await expect(validateRelatedSources(client([row]), user, primary, [source])).resolves.toBeUndefined()
    for (const rows of [[], [{ ...row, status: 'draft' }], [row, { ...row, id: 13 }]]) {
      await expect(validateRelatedSources(client(rows), user, primary, [source])).rejects.toThrow()
    }
  })
  it('拒绝自身、重复及修改主身份造成的自身关联', async () => {
    await expect(validateRelatedSources(client([row]), user, primary, [primary])).rejects.toThrow('主来源')
    await expect(validateRelatedSources(client([row]), user, primary, [source, source])).rejects.toThrow('已添加')
    const existing = { ...primary, id: 5, ojBindings: JSON.stringify([source]) }
    await expect(validateRelatedSources(client([]), user, source, undefined, existing)).rejects.toThrow('主来源')
  })
  it('失效历史来源可保留和移除，但不能创建新关联', async () => {
    const existing = { ...primary, id: 5, ojBindings: JSON.stringify([source]) }
    const tx = client([])
    await validateRelatedSources(tx, user, primary, [source], existing)
    await validateRelatedSources(tx, user, primary, [], existing)
    expect(tx.problem.findMany).not.toHaveBeenCalled()
    await expect(validateRelatedSources(tx, user, primary, [{ ...source, problemId: 'P2000' }], existing)).rejects.toThrow('未找到')
  })
})
