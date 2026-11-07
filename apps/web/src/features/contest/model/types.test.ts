import { describe, expect, it } from 'vitest'
import { isContestFinished } from './types'

describe('contest runtime status', () => {
  it('treats the overview status as authoritative when runtimeStatus is omitted', () => {
    expect(isContestFinished({ status: 'finished' })).toBe(true)
  })

  it('supports the optional runtime status used by older clients', () => {
    expect(isContestFinished({ status: 'published', runtimeStatus: 'finished' })).toBe(true)
    expect(isContestFinished({ status: 'ongoing', runtimeStatus: 'ongoing' })).toBe(false)
  })
})
