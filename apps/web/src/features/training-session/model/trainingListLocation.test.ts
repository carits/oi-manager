import { describe, expect, it } from 'vitest'
import { readTrainingListLocation, updateTrainingListLocation } from './trainingListLocation'

describe('training list location', () => {
  it('reads valid 5-state filter, search and team filters (and maps legacy IDLE to NO_ACTIVE_STAGE)', () => {
    expect(readTrainingListLocation(new URLSearchParams('status=PENDING&q=graph&page=3&teamId=team-a'))).toEqual({
      status: 'PENDING',
      keyword: 'graph',
      page: 3,
      teamId: 'team-a',
    })
    expect(readTrainingListLocation(new URLSearchParams('status=IDLE'))).toMatchObject({ status: 'NO_ACTIVE_STAGE' })
  })

  it.each(['0', '-1', 'NaN', '100001'])('normalizes invalid page %s', page => {
    expect(readTrainingListLocation(new URLSearchParams({ page, status: 'unknown' }))).toMatchObject({ page: 1, status: 'ALL' })
  })

  it('keeps prefixed training location separate from another tab', () => {
    const next = updateTrainingListLocation(new URLSearchParams('tab=activities&page=2&status=all'), { page: 4, status: 'NO_ACTIVE_STAGE' }, 'training.')
    expect(next.get('tab')).toBe('activities')
    expect(next.get('page')).toBe('2')
    expect(readTrainingListLocation(next, 'training.')).toMatchObject({ page: 4, status: 'NO_ACTIVE_STAGE' })
  })

  it('removes default filters without changing unrelated params', () => {
    const next = updateTrainingListLocation(new URLSearchParams('status=draft&q=a&page=4&teamId=b&tab=list'), { status: 'ALL', keyword: '', teamId: '' })
    expect(next.get('tab')).toBe('list')
    expect(next.has('status')).toBe(false)
    expect(next.has('q')).toBe(false)
    expect(next.has('teamId')).toBe(false)
    expect(next.has('page')).toBe(false)
  })
})
