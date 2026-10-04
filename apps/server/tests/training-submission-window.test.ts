import { describe, expect, it } from 'vitest'
import { assertTrainingSubmissionWindow } from '../src/modules/training-engine/training-engine.service'

function runningSession(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-10-04T00:10:00.000Z')
  return {
    now,
    session: {
      currentRoundId: 'round-1',
      Rounds: [{
        id: 'round-1',
        lifecycle: 'RUNNING',
        timeLimitSeconds: 900,
        activeElapsedSeconds: 0,
        runningSince: new Date('2026-10-04T00:00:00.000Z'),
      }],
      ...overrides,
    },
  }
}

describe('training submission window', () => {
  it('accepts submissions while the current stage remains open', () => {
    const { session, now } = runningSession()
    expect(() => assertTrainingSubmissionWindow(session, now)).not.toThrow()
  })

  it('rejects immediately when there is no running stage', () => {
    const { session, now } = runningSession({ currentRoundId: null })
    expect(() => assertTrainingSubmissionWindow(session, now)).toThrowError(expect.objectContaining({ code: 'TRAINING_STAGE_NOT_RUNNING' }))
  })

  it('rejects immediately when the current stage duration is reached', () => {
    const { session, now } = runningSession({
      Rounds: [{ id: 'round-1', lifecycle: 'RUNNING', timeLimitSeconds: 600, activeElapsedSeconds: 0, runningSince: new Date('2026-10-04T00:00:00.000Z') }],
    })
    expect(() => assertTrainingSubmissionWindow(session, now)).toThrowError(expect.objectContaining({ code: 'TRAINING_STAGE_TIME_REACHED' }))
  })
})
