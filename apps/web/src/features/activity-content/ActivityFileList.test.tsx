import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ActivityProblemFiles } from './ActivityFileList'

describe('当前题目配套文件', () => {
  it('无文件时完全隐藏，文件显示真实业务名称和说明而非内部标识', () => {
    expect(renderToStaticMarkup(<ActivityProblemFiles files={[]} onDownload={vi.fn()} />)).toBe('')
    const html = renderToStaticMarkup(<ActivityProblemFiles files={[
      { id: 'contest:123', fileName: '配套样例.zip', fileSize: 1536, description: '额外样例' },
      { id: 456, fileName: '说明.txt', fileSize: 12 },
    ]} onDownload={vi.fn()} />)
    expect(html).toContain('配套文件')
    expect(html).toContain('配套样例.zip')
    expect(html).toContain('1.5 KB')
    expect(html).toContain('额外样例')
    expect(html).not.toContain('contest:123')
    expect(html).not.toContain('456')
  })
  it('物理文件缺失时保留元数据但不提供无效下载按钮', () => {
    const html = renderToStaticMarkup(<ActivityProblemFiles files={[
      { id: 'missing:1', fileName: '历史资料.zip', fileSize: 42, available: false },
    ]} onDownload={vi.fn()} />)
    expect(html).toContain('历史资料.zip')
    expect(html).toContain('文件暂不可用')
    expect(html).not.toContain('下载 历史资料.zip')
  })
  it('文件名自然换行，保留三栏和手机正文后的操作区', () => {
    const css = readFileSync(new URL('./ActivityFiles.module.css', import.meta.url), 'utf8')
    expect(css).toContain('minmax(0, 1fr)')
    expect(css).toContain('overflow-wrap: anywhere')
    expect(css).not.toContain('text-overflow: ellipsis')
    const layout = readFileSync(new URL('./ActivityContent.module.css', import.meta.url), 'utf8')
    expect(layout).toContain('@media (max-width: 640px)')
    expect(layout).toContain('margin-top: var(--space-3)')
  })
})
