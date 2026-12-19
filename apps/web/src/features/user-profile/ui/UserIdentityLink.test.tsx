import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { UserIdentityLink } from './UserIdentityLink'

const navigation = vi.hoisted(() => ({ pathname: '/org/42/problems' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
}))

describe('UserIdentityLink', () => {
  it('组织空间未传 userType 时默认生成带 organizationId 的 /profile/user/:id 链接', () => {
    navigation.pathname = '/org/42/problems'
    const html = renderToStaticMarkup(<UserIdentityLink id={18} name="张老师" username="teacher1" showUsername />)
    expect(html).toContain('href="/profile/user/18?organizationId=42"')
    expect(html).toContain('张老师')
    expect(html).toContain('(teacher1)')
  })

  it('在组织空间尊重 student/teacher 及管理员角色映射并保留对应组织编号', () => {
    navigation.pathname = '/org/42/training-sessions/9'
    expect(renderToStaticMarkup(<UserIdentityLink id="25" userType="student" name="李明" />)).toContain('href="/profile/student/25?organizationId=42"')
    expect(renderToStaticMarkup(<UserIdentityLink id={7} userType="school_principal" name="校长" />)).toContain('href="/profile/teacher/7?organizationId=42"')
    navigation.pathname = '/org/99/contests/3'
    expect(renderToStaticMarkup(<UserIdentityLink id="25" name="李明（二中）" />)).toContain('href="/profile/user/25?organizationId=99"')
  })

  it('在个人与主平台空间统一跳往无组织参数的 /profile/user/:id', () => {
    navigation.pathname = '/personal/problems'
    const html = renderToStaticMarkup(<UserIdentityLink id={25} userType="student" name="李明" username="liming" />)
    expect(html).toContain('href="/profile/user/25"')
    expect(html).not.toContain('organizationId=')
    expect(html).toContain('liming')
    navigation.pathname = '/platform-admin/problems'
    expect(renderToStaticMarkup(<UserIdentityLink id={25} name="李明" username="liming" />)).toContain('href="/profile/user/25"')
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
