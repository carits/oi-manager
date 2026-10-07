import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProblemPrimaryIdentity } from './ProblemPrimaryIdentity'
const render = (platform: string, editable = true) => renderToStaticMarkup(
  <ProblemPrimaryIdentity current={{ platform, problemId: '1000' }} value={{ platform, problemId: '1000' }}
    editing editable={editable} disabled={false} stable={false} published={false}
    onEditing={vi.fn()} onChange={vi.fn()} />,
)
describe('平台题号编辑边界', () => {
  it('Carits 即使收到错误可编辑权限也不显示改号入口', () => {
    const html = render('carits')
    expect(html).toContain('Carits 题号从 1000 起自动递增分配')
    expect(html).not.toContain('修改草稿主身份')
    expect(html).not.toContain('aria-label="主题号"')
    expect(html).not.toContain('aria-label="主 OJ"')
  })
  it('外部草稿保持身份编辑，但不提供手工改入 Carits 的选项', () => {
    const html = render('luogu')
    expect(html).toContain('取消主身份修改')
    expect(html).toContain('aria-label="主题号"')
    expect(html).not.toContain('value="carits"')
  })
  it('不可编辑外部题仍不能出现输入框', () => {
    expect(render('luogu', false)).not.toContain('aria-label="主题号"')
  })
})
