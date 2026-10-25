import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemDifficultyFilters } from './ProblemDifficultyFilters'

const render = (query: string) => renderToStaticMarkup(<ProblemDifficultyFilters query={query} onChange={vi.fn()} />)
describe('难度筛选', () => {
  it('单档、区间、待评定从 URL 恢复，保留全部十五档', () => {
    const single = render('difficultyMin=D7&difficultyMax=D7')
    expect(single).toContain('value="single" selected=""')
    expect(single).toContain('value="D7" selected=""')
    expect(single).toContain('value="D14"')
    expect(single).toContain('难度等级')
    const range = render('difficultyMin=D4&difficultyMax=D10')
    expect(range).toContain('最低难度')
    expect(range).toContain('最高难度')
    expect(range).toContain('value="D4" selected=""')
    expect(range).toContain('value="D10" selected=""')
    const pending = render('difficultyPending=true')
    expect(pending).toContain('value="pending" selected=""')
    expect(pending).not.toContain('最低难度')
  })
  it('未知或旧三档 URL 不成为可选等级', () => {
    const html = render('difficultyMin=FUTURE_INTERNAL_VALUE&difficultyMax=简单')
    expect(html).toContain('value="all" selected=""')
    expect(html).not.toContain('FUTURE_INTERNAL_VALUE')
  })
})
