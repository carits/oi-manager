import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.hoisted(() => vi.fn())
vi.mock('../src/prisma', () => ({ prisma: { contest: { findUnique } } }))

import { parseContestId, resolveContestRouteIdentity, sortContestListForDisplay } from '../src/modules/contest/contest.helpers'

describe('numeric Contest identity', () => {
  beforeEach(() => {
    findUnique.mockReset()
  })

  it('resolves only positive Int keys without querying retired string IDs', async () => {
    for (const oldId of ['c30de958-b78d-445c-8bf2-dd1551bce413', '0', '-1', '2147483648', '001']) {
      expect(await resolveContestRouteIdentity(oldId)).toBeNull()
    }
    expect(findUnique).not.toHaveBeenCalled()
    findUnique.mockResolvedValue({ id: 128 })
    expect(await resolveContestRouteIdentity('128')).toEqual({ id: 128 })
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 128 }, select: { id: true } })
    expect(parseContestId('128')).toBe(128)
    expect(() => parseContestId('2147483648')).toThrow()
  })

  it('sorts numeric IDs numerically when other display fields tie', () => {
    const rows = [10, 9].map(id => ({ id, title: '同名比赛', status: 'ongoing', startTime: '2026-10-09T00:00:00Z' }))
    expect(sortContestListForDisplay(rows).map(row => row.id)).toEqual([10, 9])
  })
})
