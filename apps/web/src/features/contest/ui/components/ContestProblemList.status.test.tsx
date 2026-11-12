import { describe, expect, it } from 'vitest'
import { contestProblemVerdict } from './ContestProblemList'
import type { ContestInfo, ProblemListEntry } from '../../model/types'

const contest = (overrides: Partial<ContestInfo> = {}): ContestInfo => ({
  id: 1,
  teamId: null,
  title: 'Contest',
  description: null,
  type: 'contest',
  format: 'ioi',
  startTime: '',
  endTime: '',
  status: 'finished',
  createdBy: 'teacher',
  problemIdVisible: true,
  solutionVisible: true,
  includeAdminInRanking: false,
  problemCount: 1,
  isAdmin: false,
  ...overrides,
})

const problem = (overrides: Partial<ProblemListEntry> = {}): ProblemListEntry => ({
  id: 'problem-1',
  alias: 'A',
  title: 'Problem',
  orderIndex: 0,
  points: 100,
  platform: 'carits',
  platformProblemId: '1',
  problemTableId: 'problem-1',
  platformLabel: 'Carits',
  problemUrl: null,
  hasSubmitted: true,
  bestScore: 100,
  bestResult: 'accepted',
  latestResult: 'accepted',
  ...overrides,
})

describe('contest problem status', () => {
  it('keeps the final judge result visible after an IOI ends', () => {
    expect(contestProblemVerdict(problem(), contest())).toBe('accepted')
  })

  it('uses Submitted while a non-admin IOI is still running', () => {
    expect(contestProblemVerdict(problem({ latestResult: 'accepted' }), contest({ status: 'ongoing' }))).toBe('SUBMITTED')
  })

  it('uses the latest judge result for the final status', () => {
    expect(contestProblemVerdict(problem({ bestResult: 'accepted', latestResult: 'wrong_answer' }), contest())).toBe('wrong_answer')
  })
})
