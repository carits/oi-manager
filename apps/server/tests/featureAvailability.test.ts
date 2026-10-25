import { describe, expect, it } from 'vitest'
import { hasOrganizationContext, hasOrganizationWalletAccess, isPlatformAdministrator } from '../src/modules/featureAvailability'

describe('Carits与贡献功能状态', () => {
  it('组织上下文必须匹配当前成员关系', () => {
    const user = { workspaceMode: 'work', organizationId: 101, organizationMembershipId: 201 } as any
    expect(hasOrganizationContext(user, 101)).toBe(true)
    expect(hasOrganizationContext(user, 102)).toBe(false)
    expect(hasOrganizationContext({ ...user, organizationMembershipId: undefined }, 101)).toBe(false)
  })

  it('平台入口仅接受平台级管理员', () => {
    expect(isPlatformAdministrator({ accountRole: 'platform_admin' } as any)).toBe(true)
    expect(isPlatformAdministrator({ accountRole: 'super_admin' } as any)).toBe(true)
    expect(isPlatformAdministrator({ organizationRole: 'school_principal' } as any)).toBe(false)
  })

  it('组织钱包只允许当前组织的教师和负责人', () => {
    const context = { workspaceMode: 'work', organizationId: 101, organizationMembershipId: 201 }
    expect(hasOrganizationWalletAccess({ ...context, organizationRole: 'teacher' } as any, 101)).toBe(true)
    expect(hasOrganizationWalletAccess({ ...context, organizationRole: 'school_principal' } as any, 101)).toBe(true)
    expect(hasOrganizationWalletAccess({ ...context, organizationRole: 'student' } as any, 101)).toBe(false)
    expect(hasOrganizationWalletAccess({ ...context, organizationRole: 'teacher' } as any, 102)).toBe(false)
  })
})
