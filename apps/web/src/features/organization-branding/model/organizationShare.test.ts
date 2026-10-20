import { describe, expect, it } from 'vitest'
import { organizationShareUrl } from './organizationShare'

describe('点击分享时使用当前来源生成学校入口', () => {
  it.each([
    ['http://120.48.150.34', 'http://120.48.150.34/zysy'],
    ['http://127.0.0.1:3200', 'http://127.0.0.1:3200/zysy'],
    ['https://carits.space', 'https://carits.space/zysy'],
    ['https://new.example.com', 'https://new.example.com/zysy'],
  ])('%s 不使用固定域名或服务器 IP', (origin, expected) => {
    expect(organizationShareUrl(origin, 'zysy')).toBe(expected)
  })
  it('切换域名后再次生成，不复用上一次完整地址', () => {
    expect(organizationShareUrl('https://old.example.com', 'zysy')).toBe('https://old.example.com/zysy')
    expect(organizationShareUrl('https://new.example.com', 'zysy')).toBe('https://new.example.com/zysy')
  })
  it('保存新学校地址后使用新标识，不产生旧地址别名', () => {
    expect(organizationShareUrl('https://carits.space', 'new-school')).toBe('https://carits.space/new-school')
  })
  it.each(['//other.example.com', '/zysy', 'a/b', 'https://other.example.com', 'ab', 'a'.repeat(49)])('拒绝异常学校地址：%s', slug => {
    expect(() => organizationShareUrl('https://carits.space', slug)).toThrow()
  })
  it.each(['javascript:alert(1)', 'data:text/plain,a', 'ftp://example.com', 'https://user:pass@example.com', ''])('拒绝非网页来源：%s', origin => {
    expect(() => organizationShareUrl(origin, 'zysy')).toThrow()
  })
})
