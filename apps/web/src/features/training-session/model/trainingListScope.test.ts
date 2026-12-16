import { describe, expect, it } from 'vitest'
import { buildTrainingListQuery, resolveTrainingListTeamId } from './trainingListScope'

describe('training list scope', () => {
  it('keeps personal team scope explicit', () => {
    expect(buildTrainingListQuery({ selectedTeamId: 'team-a', state: 'RUNNING', page: 1, pageSize: 20 })).toEqual({
      teamId: 'team-a',
      state: 'RUNNING',
      page: '1',
      pageSize: '20',
    })
  })

  it('uses organization scope and a separate team filter', () => {
    expect(buildTrainingListQuery({ organizationId: 'org-a', selectedTeamId: 'team-a', state: 'NO_ACTIVE_STAGE', page: 2, pageSize: 20, keyword: '  基础训练  ' })).toEqual({
      organizationId: 'org-a',
      filterTeamId: 'team-a',
      state: 'NO_ACTIVE_STAGE',
      page: '2',
      pageSize: '20',
      keyword: '基础训练',
    })
  })

  it('does not reinterpret unknown team ids', () => {
    const query = buildTrainingListQuery({ selectedTeamId: 'unknown-team', state: 'PAUSED', page: 1, pageSize: 20 })
    expect(query.teamId).toBe('unknown-team')
    expect(resolveTrainingListTeamId('fixed-team', 'query-team')).toBe('fixed-team')
  })
})
