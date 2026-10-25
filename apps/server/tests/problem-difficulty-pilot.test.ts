import { describe, it, expect } from 'vitest'
import { selectDifficultyPilot } from '../scripts/audit-problem-difficulty.mjs'
describe('代表题选择不伪造平台定级', () => {
  it('覆盖来源及原始难度、保留稳定顺序，不选草稿和校内题', () => {
    const rows = Array.from({ length: 150 }, (_, id) => ({ id: id + 1, status: 'published', libraryScope: 'platform', platform: id % 2 ? 'luogu' : 'carits', difficulty: id % 3 ? '中等' : '困难' }))
    rows.push({ id: 999, status: 'draft', libraryScope: 'platform', platform: 'carits', difficulty: '简单' })
    const result = selectDifficultyPilot(rows)
    expect(result).toHaveLength(50); expect(new Set(result.map(item => item.id)).size).toBe(50)
    expect(result.some(item => item.id === 999)).toBe(false)
    expect(new Set(result.map(item => item.platform)).size).toBe(2)
    expect(result).toEqual(selectDifficultyPilot([...rows].reverse()))
    expect(result.every(item => !/^D\d+$/.test(item.difficulty))).toBe(true)
  })
  it('现有58题只抽取50题，不足50题时不重复补齐', () => {
    const rows = Array.from({ length: 58 }, (_, id) => ({ id: id + 1, status: 'published', libraryScope: 'platform', platform: 'carits' }))
    expect(selectDifficultyPilot(rows)).toHaveLength(50)
    expect(selectDifficultyPilot(rows.slice(0, 49))).toHaveLength(49)
  })
})
