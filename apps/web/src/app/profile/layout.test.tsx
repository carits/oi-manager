import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import ProfileLayout from './layout'

vi.mock('@/components/RoleLayout', () => ({ RoleLayout: () => null }))

describe('个人档案账号访问边界', () => {
  it('普通账号及平台管理员均有页面入口，不依赖组织岗位', () => {
    const layout = ProfileLayout({ children: createElement('p', null, '档案') })
    expect(layout.props.allowedRoles).toEqual(expect.arrayContaining(['user', 'platform_admin', 'super_admin']))
    expect(layout.props.requiredContext).toBeUndefined()
    expect(layout.props.organizationId).toBeUndefined()
  })
})
