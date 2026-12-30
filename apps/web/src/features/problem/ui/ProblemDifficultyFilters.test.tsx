import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemDifficultyFilters } from './ProblemDifficultyFilters'

const render = (query: string) => renderToStaticMarkup(<ProblemDifficultyFilters query={query} onChange={vi.fn()} />)
describe('难度筛选', () => {
  it('一个下拉框按数值顺序直接列出全部十五档和待评定', () => {
    const html = render('')
    expect(html.match(/<select\b/g)).toHaveLength(1)
    expect([...html.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]))
      .toEqual(['all', ...Array.from({ length: 15 }, (_, i) => 'D' + i), 'pending'])
    expect(html).toContain('全部难度')
    expect(html).toContain('D0 · 基础')
    expect(html).toContain('D14 · 高阶+')
    expect(html).toContain('待评定')
    expect(html).not.toMatch(/单档难度|难度区间|难度等级|最低难度|最高难度/)
  })
  it.each([
    ['difficulty=D0', 'D0'],
    ['difficulty=D10', 'D10'],
    ['difficultyMin=D7&difficultyMax=D7', 'D7'],
    ['difficultyPending=true', 'pending'],
  ])('从 URL 直接恢复当前难度 %s', (query, selected) => {
    expect(render(query)).toContain(`value="${selected}" selected=""`)
  })
  it.each([
    ['difficultyMin=D4&difficultyMax=D10', 'D4 至 D10'],
    ['difficultyMin=D3', 'D3 至 D14'],
    ['difficultyMax=D9', 'D0 至 D9'],
  ])('旧区间只回显当前条件，不增加控件 %s', (query, label) => {
    const html = render(query)
    expect(html.match(/<select\b/g)).toHaveLength(1)
    expect(html).toMatch(/value="range"[^>]*hidden=""[^>]*disabled=""[^>]*selected=""/)
    expect(html).toContain(label)
  })
  it('未知或旧三档 URL 不成为可选等级', () => {
    const html = render('difficultyMin=FUTURE_INTERNAL_VALUE&difficultyMax=简单')
    expect(html).toContain('value="all" selected=""')
    expect(html).not.toContain('FUTURE_INTERNAL_VALUE')
  })
})
