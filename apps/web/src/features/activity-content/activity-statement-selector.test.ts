import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ActivityProblemReader, type ActivityStatement } from './ActivityProblemReader'

vi.mock('@/components/ui/MarkdownRenderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => createElement('p', null, content),
}))

const official: ActivityStatement = {
  id: 'official', label: '官方中文', format: 'markdown', content: '活动内题面',
}
const alternate: ActivityStatement = {
  id: 'alternate', label: '另一题面', format: 'markdown', content: '另一版本正文',
}
const render = (statements: ActivityStatement[], selectedStatementId?: string, contentState?: string) =>
  renderToStaticMarkup(createElement(ActivityProblemReader, {
    problems: [{ id: 'problem', orderIndex: 0, title: '活动题目' }],
    selectedId: 'problem', onSelect: vi.fn(), title: '活动题目', metadata: [],
    statements, selectedStatementId, onSelectStatement: vi.fn(), contentState,
    resourceUrl: url => new URL(url, 'https://files.example.test').href,
    actions: createElement('button', null, '提交代码'),
  }))

describe('比赛与训练紧凑题面选择', () => {
  it('单版本保留选择入口、题目导航、正文与操作区', () => {
    const html = render([official])
    expect(html).toContain('aria-label="题面版本"')
    expect(html).toContain('<select')
    expect(html).toContain('value="official" selected=""')
    expect(html).toContain('活动内题面')
    expect(html).toContain('aria-label="题目列表"')
    expect(html).toContain('aria-label="题目操作"')
    expect(html).toContain('提交代码')
    expect(html).not.toContain('<nav class="statementNavigation')
  })

  it('选中版本只读取传入的活动正文，失效选择回到首个版本', () => {
    expect(render([official, alternate], 'alternate')).toContain('另一版本正文')
    expect(render([official, alternate], 'alternate')).not.toContain('活动内题面')
    expect(render([official, alternate], 'removed')).toContain('活动内题面')
    expect(render([official, alternate], 'removed')).not.toContain('另一版本正文')
  })

  it('没有可访问题面时不伪造选择或内容', () => {
    const html = render([])
    expect(html).not.toContain('<select')
    expect(html).toContain('暂无内容')
    expect(html).toContain('提交代码')
  })

  it('PDF 继续使用活动文件地址转换，加载反馈不被空正文遮盖', () => {
    const html = render([{ id: 'pdf', label: '官方 PDF', format: 'pdf', fileUrl: '/scoped.pdf' }], 'pdf')
    expect(html).toContain('src="https://files.example.test/scoped.pdf"')
    expect(html).toContain('href="https://files.example.test/scoped.pdf"')
    expect(html).toContain('title="官方 PDF"')
    expect(html).toContain('在新窗口查看 PDF')
    expect(render([official], undefined, '题面正在准备')).toContain('题面正在准备')
    expect(render([official], undefined, '题面正在准备')).not.toContain('活动内题面')
  })

  it('版本不占正文左栏，样式不覆盖外部题目导航与操作轨道', () => {
    const css = readFileSync(new URL('./ActivityContent.module.css', import.meta.url), 'utf8')
    expect(css).not.toContain('statementNavigation')
    expect(css).not.toContain('minmax(120px, 164px)')
    expect(css).toContain('.statementSelector .statementSelect')
    expect(css).toContain('width: 240px')
    expect(css).toContain('max-width: 100%')
    expect(css).toContain('grid-template-columns: minmax(176px, 220px) minmax(0, 1fr) minmax(164px, 196px)')
  })
})
