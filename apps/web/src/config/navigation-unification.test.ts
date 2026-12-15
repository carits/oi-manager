import { describe, expect, it } from 'vitest'
import { getActiveNavItem, getNavConfig } from './navigation'
import { organizationModulesForRole } from '@oi-manager/contracts'

describe('navigation hierarchy', () => {
  it.each(['teacher', 'school_principal'])('keeps student management prominent with one school-management parent for %s', role => {
    const items = getNavConfig(role, 'organization').items
    expect(items.filter(item => item.href.startsWith('management'))).toEqual([
      expect.objectContaining({ label: '学生', href: 'management?tab=students' }),
      expect.objectContaining({ label: '学校管理', href: 'management?tab=applications' }),
    ])
    expect(getActiveNavItem('/org/a/management', items)?.label).toBe('学生')
    expect(getActiveNavItem('/org/a/management?tab=students', items)?.label).toBe('学生')
    for (const tab of ['teachers', 'applications', 'invitations', 'settings', 'guardian', 'branding', 'wallet']) {
      expect(getActiveNavItem(`/org/a/management?tab=${tab}`, items)?.label).toBe('学校管理')
    }
  })
  it('does not show management navigation to students or an unresolved role', () => {
    expect(getNavConfig('student', 'organization').items.some(item => item.href.startsWith('management'))).toBe(false)
    expect(getNavConfig('', 'organization').items).toEqual([])
  })
  it.each([['super_admin', '/admin'], ['platform_admin', '/platform-admin']])('keeps %s knowledge navigation in its current workspace', (role, prefix) => {
    expect(getNavConfig(role, 'platform').items.every(item => item.href === prefix || item.href.startsWith(`${prefix}/`))).toBe(true)
    expect(getNavConfig(role, 'platform').items.find(item => item.label === '知识广场')?.href).toBe(`${prefix}/knowledge`)
  })
  it('uses the most-specific destination instead of highlighting the entire workspace', () => {
    const items = getNavConfig('user', 'personal').items
    expect(getActiveNavItem('/personal/problems/42?tab=statement', items)?.label).toBe('题库')
    expect(getActiveNavItem('/personal/unknown', items)).toBeUndefined()
  })
  it.each(['student', 'teacher', 'school_principal', 'organization_admin'])('%s 的组织导航模块与工作区目录一致', role => {
    const items = getNavConfig(role, 'organization').items
    expect(new Set(items.map(item => item.href.split('?')[0]))).toEqual(new Set(organizationModulesForRole(role)))
  })
})
