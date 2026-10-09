import { describe, expect, it } from 'vitest'
import { UserApplicationError, userIdFromRoute } from '../src/modules/user/application/user.service'

describe('numeric user resource routes', () => {
  it('accepts only canonical positive database IDs', () => {
    expect(userIdFromRoute('1')).toBe(1)
    expect(userIdFromRoute('2147483647')).toBe(2147483647)
  })

  it.each(['0', '-1', '01', '1.5', '2147483648', '9007199254740992'])
  ('rejects invalid numeric ID %s', raw => {
    expect(() => userIdFromRoute(raw)).toThrowError(UserApplicationError)
    try { userIdFromRoute(raw) } catch (error) {
      expect((error as UserApplicationError).statusCode).toBe(400)
    }
  })

  it.each(['user-1', 'a15f7c23-2e43-4af0-8c54-329631c8458c'])
  ('returns 410 for retired string ID %s', raw => {
    try {
      userIdFromRoute(raw)
      throw new Error('expected retired link to fail')
    } catch (error) {
      expect(error).toBeInstanceOf(UserApplicationError)
      expect((error as UserApplicationError).statusCode).toBe(410)
    }
  })
})
