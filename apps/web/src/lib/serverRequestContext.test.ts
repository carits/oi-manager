import { describe, expect, it } from 'vitest'
import {
  authorizationRoleForContext,
  organizationIdFromRequestPath,
  validOrganizationContextId,
} from './serverRequestContext'

describe('server request organization context', () => {
  it('extracts only valid organization ids from organization routes', () => {
    expect(organizationIdFromRequestPath('/org/42/overview?tab=members')).toBe('42')
    expect(organizationIdFromRequestPath('/personal')).toBeUndefined()
    expect(organizationIdFromRequestPath('/org/%0d%0aevil/overview')).toBeUndefined()
    expect(validOrganizationContextId('42')).toBe('42')
    expect(validOrganizationContextId('school_A-1')).toBeUndefined()
    expect(validOrganizationContextId('2147483648')).toBeUndefined()
    expect(validOrganizationContextId('school/A')).toBeUndefined()
  })

  it('uses organization membership role only in organization context', () => {
    const user = { accountRole: 'user', organizationRole: 'teacher', role: 'teacher' }
    expect(authorizationRoleForContext(user, 'organization')).toBe('teacher')
    expect(authorizationRoleForContext(user, 'personal')).toBe('user')
    expect(authorizationRoleForContext(user, 'platform')).toBe('user')
    expect(authorizationRoleForContext(user)).toBe('teacher')
  })
})
