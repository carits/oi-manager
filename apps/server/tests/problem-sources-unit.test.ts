import { describe, expect, it, vi } from 'vitest'
import { exactSourceBindings, problemSourceFilter, problemSourcePlatforms } from '../src/modules/problem/problem.sources'

const sources = (bindings: unknown, platform = 'carits') => ({ platform, ojBindings: JSON.stringify(bindings) })

describe('题库主来源与附加来源', () => {
  it('USACO 原题关联保留 Carits 主来源，并去重', () => {
    expect(problemSourcePlatforms(sources([
      { platform: 'usaco', problemId: '856' },
      { platform: 'carits', problemId: '1074' },
      { platform: 'USACO', problemId: '856' },
    ]))).toEqual(['carits', 'usaco'])
  })
  it.each([null, '{broken', '{}', 'null'])('无效附加来源 %s 不影响主来源', ojBindings => {
    expect(problemSourcePlatforms({ platform: 'carits', ojBindings })).toEqual(['carits'])
  })
  it('仅匹配有效来源结构，不按链接、题号或其他字段猜来源', () => {
    expect(problemSourcePlatforms(sources([
      { platform: 'luogu', problemId: 'usaco-856', url: 'https://usaco.org/' },
      { platform: 'usaco', problemId: '' },
      { platform: 'usaco', problemId: 856 },
      { platform: 'not-a-platform', problemId: '856' }, null,
    ]))).toEqual(['carits', 'luogu'])
  })
  it('主来源与附加来源复用平台注册表规范化', () => {
    expect(problemSourcePlatforms(sources([{ platform: 'loj', problemId: '1000' }], 'HDU'))).toEqual(['hdu', 'libreoj'])
  })
})

describe('来源筛选在数据库分页和总数统计前应用', () => {
  it('把有效 USACO 关联与原有 USACO 主来源合并，保留组织与可见性范围', async () => {
    const scope = { libraryScope: 'school', organizationId: 42, status: 'published', AND: [{ title: { contains: 'USACO' } }] }
    const findMany = vi.fn().mockResolvedValue([
      { id: 149, ...sources([{ platform: 'usaco', problemId: '856' }]) },
      { id: 150, ...sources([{ platform: 'luogu', problemId: 'usaco-687' }]) },
      { id: 151, platform: 'carits', ojBindings: '{usaco' },
    ])
    const filter = await problemSourceFilter({ problem: { findMany } } as any, scope, 'usaco')
    expect(filter).toEqual({ OR: [{ platform: 'usaco' }, { id: { in: [149] } }] })
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { AND: [scope, { id: { gt: 0 }, ojBindings: { contains: 'usaco', mode: 'insensitive' } }] },
      select: { id: true, platform: true, ojBindings: true }, take: 256,
    })
    expect(scope.AND).toEqual([{ title: { contains: 'USACO' } }])
  })
  it('没有附加来源命中时保持原有主来源筛选', async () => {
    const findMany = vi.fn().mockResolvedValue([])
    expect(await problemSourceFilter({ problem: { findMany } } as any,
      { libraryScope: 'platform', status: 'published' }, 'hdu')).toEqual({ platform: 'hdu' })
  })
  it('分批扫描附加来源，不因超过一批漏掉后面的题', async () => {
    const batch = Array.from({ length: 256 }, (_, i) => ({ id: i + 1, ...sources([{ platform: 'usaco', problemId: String(i + 1) }]) }))
    const findMany = vi.fn().mockResolvedValueOnce(batch).mockResolvedValueOnce([
      { id: 300, ...sources([{ platform: 'usaco', problemId: '856' }]) },
    ])
    const filter: any = await problemSourceFilter({ problem: { findMany } } as any,
      { libraryScope: 'platform', status: 'published' }, 'usaco')
    expect(filter.OR[1].id.in).toHaveLength(257)
    expect(filter.OR[1].id.in.at(-1)).toBe(300)
    expect(findMany.mock.calls[1][0].where.AND[1].id).toEqual({ gt: 256 })
  })
})

describe('关联题号精确检索', () => {
  const raw = JSON.stringify([
    { platform: 'USACO', problemId: '856' },
    { platform: 'luogu', problemId: 'P1001', url: 'https://example.test/9999' },
  ])
  it('平台和题号必须成对命中，大小写不影响检索', () => {
    expect(exactSourceBindings(raw, 'luogu', 'p1001')).toEqual([{ platform: 'luogu', problemId: 'P1001' }])
    expect(exactSourceBindings(raw, 'usaco', 'P1001')).toEqual([])
    expect(exactSourceBindings(raw, null, '856')).toEqual([{ platform: 'usaco', problemId: '856' }])
  })
  it('不将部分题号、链接、损坏记录作为匹配结果', () => {
    expect(exactSourceBindings(raw, null, '100')).toEqual([])
    expect(exactSourceBindings(raw, null, '9999')).toEqual([])
    expect(exactSourceBindings('{broken', null, '856')).toEqual([])
  })
})
