import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { UserIdentityLink } from './UserIdentityLink'

const navigation = vi.hoisted(() => ({ pathname: '/org/42/problems' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
}))

describe('UserIdentityLink', () => {
  it('未传 userType 时默认生成 /profile/user/:id 链接', () => {
    navigation.pathname = '/org/42/problems'
    const html = renderToStaticMarkup(<UserIdentityLink id={18} name="张老师" username="teacher1" showUsername />)
    expect(html).toContain('href="/profile/user/18"')
    expect(html).toContain('张老师')
    expect(html).toContain('(teacher1)')
  })

  it('在组织空间尊重 student/teacher 及管理员角色映射', () => {
    navigation.pathname = '/org/42/training-sessions/9'
    expect(renderToStaticMarkup(<UserIdentityLink id="25" userType="student" name="李明" />)).toContain('href="/profile/student/25"')
    expect(renderToStaticMarkup(<UserIdentityLink id={7} userType="school_principal" name="校长" />)).toContain('href="/profile/teacher/7"')
  })

  it('在个人空间统一跳往 /profile/user/:id 并优先展示用户名', () => {
    navigation.pathname = '/personal/problems'
    const html = renderToStaticMarkup(<UserIdentityLink id={25} userType="student" name="李明" username="liming" />)
    expect(html).toContain('href="/profile/user/25"')
    expect(html).toContain('liming')
  })

  it('支持在新标签页打开以避免打断弹窗上下文', () => {
    navigation.pathname = '/org/42/training-sessions/9'
    const html = renderToStaticMarkup(<UserIdentityLink id={25} userType="student" name="李明" openInNewTab />)
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('缺少有效正整数 id 时优雅降级为纯文本', () => {
    navigation.pathname = '/org/42/problems'
    expect(renderToStaticMarkup(<UserIdentityLink id={null} name="系统" />)).not.toContain('<a ')
    expect(renderToStaticMarkup(<UserIdentityLink id={0} name="匿名" />)).not.toContain('<a ')
    expect(renderToStaticMarkup(<UserIdentityLink id="abc" name="无效" />)).not.toContain('<a ')
  })
})
