import { describe, expect, it, vi } from 'vitest'
import { buildProblemTagFilter, expandTagDescendants, parseTagFilter } from '../src/modules/problem/problem-tag-filter'

const tags = [
  { id: 1, parentId: null, dimension: 'K' },
  { id: 2, parentId: 1, dimension: 'K' },
  { id: 3, parentId: 2, dimension: 'K' },
  { id: 4, parentId: null, dimension: 'S' },
  { id: 5, parentId: null, dimension: 'L' },
]

function client() {
  return { problemTag: { findMany: vi.fn().mockResolvedValue(tags) } }
}

describe('题目六维筛选', () => {
  it('同维度去重，拒绝无效和超量标识', () => {
    expect(parseTagFilter({ tagK: '1,1,2', tagS: '4' })).toEqual([
      { dimension: 'K', ids: [1, 2] }, { dimension: 'S', ids: [4] },
    ])
    for (const value of ['0', '-1', 'x', '1.5', '9007199254740992', Array.from({ length: 31 }, (_, i) => i + 1).join(',')]) {
      expect(() => parseTagFilter({ tagK: value })).toThrow()
    }
  })

  it('父标签包含同维度后代，关闭继承后只匹配本身', () => {
    expect(expandTagDescendants(tags, 'K', [1], true)).toEqual([1, 2, 3])
    expect(expandTagDescendants(tags, 'K', [1], false)).toEqual([1])
    expect(expandTagDescendants(tags, 'S', [1], true)).toEqual([])
    expect(expandTagDescendants([{ id: 1, parentId: 2, dimension: 'K' }, { id: 2, parentId: 1, dimension: 'K' }], 'K', [1], true)).toEqual([1, 2])
  })

  it('空条件不查询字典', async () => {
    const db = client()
    expect(await buildProblemTagFilter(db as never, {})).toEqual([])
    expect(db.problemTag.findMany).not.toHaveBeenCalled()
  })

  it('同维度使用 OR，不同维度产生独立 AND 条件', async () => {
    const db = client()
    const filters = await buildProblemTagFilter(db as never, { tagK: '1,3', tagS: '4' })
    expect(filters).toHaveLength(2)
    expect(filters[0]).toMatchObject({ TagAssignments: { some: {
      status: 'APPROVED', tagId: { in: [1, 3, 2] },
      solutionVersionId: null, problemListEntryId: null, trainingRoundId: null,
    } } })
    expect(filters[1]).toMatchObject({ TagAssignments: { some: { tagId: { in: [4] } } } })
    expect(db.problemTag.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } } }))
  })

  it('无效维度和已不可选标签不会退化为无筛选', async () => {
    const filters = await buildProblemTagFilter(client() as never, { tagS: '1', includeDescendants: 'false' })
    expect(filters).toMatchObject([{ TagAssignments: { some: { tagId: { in: [] } } } }])
  })

  it('L 必须绑定可见上下文，不把学习用途当全局题目属性', async () => {
    const denied = await buildProblemTagFilter(client() as never, { tagL: '5' })
    expect(denied).toMatchObject([{ TagAssignments: { some: { id: { in: [] } } } }])
    const visibility = { OR: [{ problemListEntryId: { in: ['entry-owned'] } }, { trainingRoundId: { in: [12] } }] }
    const allowed = await buildProblemTagFilter(client() as never, { tagL: '5' }, visibility)
    expect(allowed).toMatchObject([{ TagAssignments: { some: { ...visibility, tagId: { in: [5] } } } }])
  })
})
