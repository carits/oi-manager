import { describe, expect, it } from 'vitest'
import type { TrainingPeerProgress } from '@oi-manager/contracts'
import { trainingProblemStatus } from './trainingProblemStatus'

const cell: NonNullable<TrainingPeerProgress['viewerCells']>[number] = {
  sessionProblemId: 'problem-a', state: 'PARTIAL', score: 30, countedResult: 'Wrong Answer', countedSubmissionId: 1,
  latestResult: 'Wrong Answer', latestStatus: 'FINALIZED', latestSubmissionId: 1, totalSubmissionCount: 1,
  stageSubmissionCount: 1, carriedFromPreviousStage: false,
}

describe('训练列表状态适配', () => {
  it('leaves never-submitted cells empty', () => {
    expect(trainingProblemStatus('OI', { ...cell, totalSubmissionCount: 0 }).label).toBe('')
    expect(trainingProblemStatus('ACM', null).label).toBe('')
  })
  it('displays the authoritative OI last score and IOI best score rather than latest verdict', () => {
    expect(trainingProblemStatus('OI', cell).label).toBe('30 / 100')
    expect(trainingProblemStatus('IOI', { ...cell, score: 80 }).label).toBe('80 / 100')
    expect(trainingProblemStatus('IOI', { ...cell, score: 80, latestStatus: 'RUNNING' }).label).toBe('80 / 100')
  })
  it('keeps ACM accepted after subsequent errors or judging', () => {
    expect(trainingProblemStatus('ACM', { ...cell, state: 'FULL', countedResult: 'Accepted' }).label).toBe('Accepted')
    expect(trainingProblemStatus('ACM', { ...cell, state: 'FULL', latestStatus: 'RUNNING' }).label).toBe('Accepted')
    expect(trainingProblemStatus('ACM', cell).label).toBe('Wrong Answer')
  })
  it('shows submitted and judging before any finalized result without fake zero scores', () => {
    for (const format of ['OI', 'IOI', 'ACM'] as const) {
      expect(trainingProblemStatus(format, { ...cell, score: null, countedSubmissionId: null, latestStatus: 'QUEUED' }).label).toBe('Submitted')
      expect(trainingProblemStatus(format, { ...cell, score: null, countedSubmissionId: null, latestStatus: 'RUNNING' }).label).toBe('Judging')
    }
  })
  it('does not expose unknown verdict enums', () => {
    expect(trainingProblemStatus('ACM', { ...cell, latestResult: 'INTERNAL_X' }).label).toBe('Result Unavailable')
  })
})
