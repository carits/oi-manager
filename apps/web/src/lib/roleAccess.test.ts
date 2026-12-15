import { describe, expect, it } from 'vitest'
import { getRoleHome, roleHasAccess } from './roleAccess'

describe('role access', () => {
  it('does not let platform admins satisfy a super-admin requirement', () => {
    expect(roleHasAccess('platform_admin', 'super_admin')).toBe(false)
  })

  it('只允许布局明确列出的角色，超级管理员与平台管理员互不继承', () => {
    expect(roleHasAccess('super_admin', 'platform_admin')).toBe(false)
    expect(roleHasAccess('super_admin', ['super_admin'])).toBe(true)
    expect(roleHasAccess('platform_admin', ['platform_admin'])).toBe(true)
    expect(roleHasAccess('school_principal', 'teacher')).toBe(false)
    expect(roleHasAccess('school_principal', ['teacher', 'school_principal'])).toBe(true)
    expect(roleHasAccess('organization_admin', ['teacher', 'organization_admin'])).toBe(true)
    expect(roleHasAccess(undefined, ['user'])).toBe(false)
    expect(roleHasAccess('student', 'teacher')).toBe(false)
  })

  it('uses canonical role home paths', () => {
    expect(getRoleHome('super_admin')).toBe('/admin')
    expect(getRoleHome('platform_admin')).toBe('/platform-admin')
    expect(getRoleHome('school_principal')).toBe('/identity')
    expect(getRoleHome('student')).toBe('/identity')
    expect(getRoleHome('organization_admin')).toBe('/identity')
  })
})
