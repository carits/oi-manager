import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ActivityProblemReader, type ActivityStatement } from './ActivityProblemReader'
import { ActivityContentTabs } from './ActivityContentTabs'
import { activityProblemLabel, type ActivityMetadataItem } from './model'

vi.mock('@/components/ui/MarkdownRenderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => createElement('p', null, content),
}))

const official: ActivityStatement = {
  id: 'official', label: '官方中文', format: 'markdown', content: '活动内题面',
}
const alternate: ActivityStatement = {
  id: 'alternate', label: '另一题面', format: 'markdown', content: '另一版本正文',
}
const render = (statements: ActivityStatement[], selectedStatementId?: string, source?: ActivityMetadataItem, edit = false, contentState?: string) =>
  renderToStaticMarkup(createElement(ActivityProblemReader, {
    problems: Array.from({ length: 28 }, (_, orderIndex) => ({ id: String(orderIndex), orderIndex, title: '完整标题' })),
    selectedId: '0', onSelect: vi.fn(), title: '完整标题', metadata: [{ label: '分值', value: 100 }], source,
    statements, selectedStatementId, onSelectStatement: vi.fn(), contentState,
    documentActions: edit ? () => createElement('button', null, '编辑题面') : undefined,
    resourceUrl: url => new URL(url, 'https://files.example.test').href,
    actions: createElement('button', null, '提交代码'),
  }))

describe('比赛与训练题目阅读区', () => {
  it('零或单版本不显示选择器，单版本直接展示正文和既有操作', () => {
    expect(render([])).not.toContain('<select')
    expect(render([])).toContain('暂无内容')
    const html = render([official])
    expect(html).not.toContain('<select')
    expect(html).toContain('活动内题面')
    expect(html).toContain('aria-label="题目操作"')
    expect(html).toContain('提交代码')
  })

  it('多版本按当前选择读取，失效选择回到可访问首版本', () => {
    const html = render([official, alternate], 'alternate')
    expect(html).toContain('<select')
    expect(html).toContain('value="alternate" selected=""')
    expect(html).toContain('另一版本正文')
    expect(html).not.toContain('活动内题面')
    expect(render([official, alternate], 'removed')).toContain('活动内题面')
  })

  it('编辑入口与选择器同在工具栏，单版本管理员仍可编辑', () => {
    const html = render([official], undefined, undefined, true)
    expect(html).not.toContain('<select')
    expect(html).toContain('编辑题面')
    expect(html.indexOf('编辑题面')).toBeLessThan(html.indexOf('活动内题面'))
  })

  it('矩阵仅显示序号，标题保留在悬停和辅助说明中', () => {
    const html = render([official])
    const nav = html.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)![1]
    expect(nav).toContain('<strong>A</strong>')
    expect(nav).toContain('<strong>Z</strong>')
    expect(nav).toContain('<strong>AA</strong>')
    expect(nav).not.toContain('<span')
    expect(nav).toContain('title="完整标题"')
    expect(html).toContain('<h3>A - 完整标题</h3>')
    expect(nav).toContain('aria-label="A - 完整标题"')
    expect(html).not.toContain('A · 完整标题')
    expect(activityProblemLabel(26)).toBe('AA')
  })

  it('来源与限制信息分层，有地址才渲染链接，隐藏来源无文字或链接', () => {
    const source = { label: '来源', value: 'Codeforces 1493B', href: 'https://codeforces.com/problemset/problem/1493/B', external: true }
    const html = render([official], undefined, source)
    expect(html).toContain('href="https://codeforces.com/problemset/problem/1493/B"')
    expect(html).toContain('rel="noopener noreferrer"')
    const header = html.match(/<header[^>]*>([\s\S]*?)<\/header>/)![1]
    expect(header).toContain('<h3>A - 完整标题</h3><span')
    expect(header).toContain('Codeforces 1493B')
    expect(html.indexOf('Codeforces 1493B')).toBeLessThan(html.indexOf('<dl'))
    expect(render([official], undefined, { label: '来源', value: 'Carits 1001' })).not.toContain('<a ')
    expect(render([official])).not.toContain('Codeforces')
  })

  it('PDF 保留文件鉴权转换，加载反馈不会被空正文遮盖', () => {
    const html = render([{ id: 'pdf', label: '官方 PDF', format: 'pdf', fileUrl: '/scoped.pdf' }], 'pdf')
    expect(html).toContain('src="https://files.example.test/scoped.pdf"')
    expect(html).toContain('href="https://files.example.test/scoped.pdf"')
    expect(render([official], undefined, undefined, false, '题面正在准备')).not.toContain('活动内题面')
  })

  it('比赛按顺序开放六个入口，训练保持原来五个入口', () => {
    const props = { value: 'problems' as const, onChange: vi.fn() }
    const training = renderToStaticMarkup(createElement(ActivityContentTabs, props))
    expect(training).not.toContain('题目列表')
    const contest = renderToStaticMarkup(createElement(ActivityContentTabs, { ...props, problemListVisible: true }))
    for (const label of ['题目列表', '题目', '提交记录', '题解', '比赛资料', '排名']) expect(contest).toContain(label)
    const trainingMaterials = renderToStaticMarkup(createElement(ActivityContentTabs, { ...props, materialsLabel: '训练资料' }))
    expect(trainingMaterials).toContain('训练资料')
    expect(trainingMaterials).not.toContain('比赛资料')
    expect(contest.indexOf('题目列表')).toBeLessThan(contest.indexOf('提交记录'))
    expect(renderToStaticMarkup(createElement(ActivityContentTabs, { ...props, problemListVisible: true, rankingVisible: false }))).not.toContain('排名')
  })

  it('矩阵自动换行、工具栏全宽左对齐，右侧轨道不改', () => {
    const css = readFileSync(new URL('./ActivityContent.module.css', import.meta.url), 'utf8')
    expect(css).toContain('repeat(auto-fit, minmax(30px, 1fr))')
    const headingCss = css.match(/\.readerIdentity \{([\s\S]*?)\}/)![1]
    expect(headingCss).toContain('display: flex')
    expect(headingCss).toContain('align-items: baseline')
    expect(headingCss).toContain('flex-wrap: wrap')
    expect(css).toContain('.statementToolbar .statementSelect')
    expect(css).toContain('width: 140px')
    expect(css).not.toContain('width: 240px')
    expect(css).not.toContain('statementNavigation')
    expect(css).toContain('grid-template-columns: minmax(176px, 220px) minmax(0, 1fr) minmax(164px, 196px)')
  })
})
