import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProblemPrimaryIdentity } from './ProblemPrimaryIdentity'
const render = (platform: string) => renderToStaticMarkup(
  <ProblemPrimaryIdentity current={{ platform, problemId: '1000' }} />,
)
describe('平台题号编辑边界', () => {
  it('Carits 题号自动分配且没有改号入口', () => {
    const html = render('carits')
    expect(html).toContain('Carits 题号从 1000 起自动递增分配')
    expect(html).not.toContain('修改草稿主身份')
    expect(html).not.toContain('aria-label="主题号"')
    expect(html).not.toContain('aria-label="主 OJ"')
  })
  it('外部题仅显示原平台和原题号', () => {
    const html = render('luogu')
    expect(html).toContain('来源平台和原题号不可修改。')
    expect(html).not.toContain('aria-label="主 OJ"')
    expect(html).not.toContain('value="carits"')
  })
  it('不可编辑外部题仍不能出现输入框', () => {
    expect(render('luogu')).not.toContain('aria-label="主题号"')
  })
})
