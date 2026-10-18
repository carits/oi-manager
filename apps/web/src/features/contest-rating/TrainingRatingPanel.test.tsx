import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TrainingRatingPanel } from './ui/TrainingRatingPanel'

const baseContest = {
  status: 'finished',
  format: 'ioi' as const,
  isAdmin: true,
  finalizationStatus: 'LIVE' as const,
}

function render(contest: Parameters<typeof TrainingRatingPanel>[0]['training']) {
  return renderToStaticMarkup(
    <TrainingRatingPanel trainingId="713" training={contest} onChanged={() => undefined} />,
  )
}

describe('比赛排名中的 Rating 展示', () => {
  it('不计 Rating 时只保留管理员生成最终榜单的操作', () => {
    const html = render({ ...baseContest, ratingConfig: null })
    expect(html).toContain('生成最终榜单')
    expect(html).not.toContain('Rating')
    expect(html).not.toContain('学校归属')
    expect(html).not.toContain('进行中')
  })

  it('普通参赛者查看不计 Rating 的比赛时不出现额外面板', () => {
    expect(render({ ...baseContest, isAdmin: false, ratingConfig: null })).toBe('')
  })

  it('计 Rating 的比赛继续显示结算信息', () => {
    const html = render({
      ...baseContest,
      ratingConfig: { scope: 'ORGANIZATION', track: 'IOI', weight: 1, locked: false },
    })
    expect(html).toContain('比赛 Rating')
    expect(html).toContain('本场计 Rating')
  })
})
