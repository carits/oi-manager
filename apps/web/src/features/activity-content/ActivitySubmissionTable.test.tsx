import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ActivitySubmissionTable } from './ActivitySubmissionTable'
import { submissionColumns } from './submissionLayout'

describe('共享活动评测表实际渲染', () => {
  it('binds styled table headers and centered empty colspan for all permission combinations', () => {
    for (let mask = 0; mask < 32; mask++) {
      const options = { showProblem: Boolean(mask & 1), showUser: Boolean(mask & 2), showScore: Boolean(mask & 4), showPerformance: Boolean(mask & 8), showCodeLength: Boolean(mask & 16) }
      const html = renderToStaticMarkup(<ActivitySubmissionTable {...options} rows={[]} onOpen={() => undefined} page={1} pageCount={0} onPageChange={() => undefined} />)
      expect(html).toContain('submissionTable')
      expect(html).toContain(`colSpan="${submissionColumns(options).length}"`)
      expect(html.match(/<th scope="col"/g)?.length).toBe(submissionColumns(options).length)
      for (const column of submissionColumns(options)) expect(html).toContain(`<col width="${column.width}"/>`)
      expect(html).toContain('submissionEmpty')
      expect(html).not.toContain('OJ')
    }
  })
  it('uses same-line problem identity, complete tooltip, fallback avatar and no platform source', () => {
    const title = '长题目'.repeat(20)
    const html = renderToStaticMarkup(<ActivitySubmissionTable rows={[{
      id: 1, problemLabel: 'AA', problemTitle: title, user: { id: 'u', username: 'long-user', displayName: '学生' },
      resultLabel: 'Wrong Answer', resultTone: 'danger', score: 0, languageLabel: 'C++ 17', createdAt: new Date(2026, 9, 7, 1, 2, 3),
    }]} showUser onOpen={() => undefined} page={1} pageCount={0} onPageChange={() => undefined} />)
    expect(html).toContain(`title="AA - ${title}"`)
    expect(html).toContain('data-size="sm"')
    expect(html).toContain('@long-user')
    expect(html).toContain('>用户</th>')
    expect(html).toContain('submissionAvatar')
    expect(html).toContain('userText')
    expect(html).toContain('2026-10-07 01:02:03')
  })
  it('比赛题号可在当前活动中打开对应题目', () => {
    const html = renderToStaticMarkup(<ActivitySubmissionTable rows={[{
      id: 3816, problemId: 154, problemLabel: 'D', resultLabel: 'Wrong Answer',
      languageLabel: 'C++', createdAt: '2026-08-18T07:56:37Z',
    }]} onOpen={() => undefined} onOpenProblem={() => undefined} page={1} pageCount={1} onPageChange={() => undefined} />)
    expect(html).toContain('aria-label="查看题目 D"')
    expect(html).toContain('>D</button>')
  })
  it('renders the supplied account avatar instead of a generated initial', () => {
    const html = renderToStaticMarkup(<ActivitySubmissionTable rows={[{
      id: 2, user: { id: 'u', username: 'alice', displayName: 'Alice', avatar: '/uploads/avatar/alice.png' },
      resultLabel: 'Accepted', languageLabel: 'C++', createdAt: '2026-10-07T00:00:00Z',
    }]} showUser onOpen={() => undefined} page={1} pageCount={1} onPageChange={() => undefined} />)
    expect(html).toContain('/uploads/avatar/alice.png')
    expect(html).toContain('<img')
    expect(html).toContain('data-size="sm"')
  })
})
