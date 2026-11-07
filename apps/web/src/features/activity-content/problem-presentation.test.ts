import { describe, expect, it } from 'vitest'
import { formatActivityScore } from './model/problem-score'
import { normalizeVerdict, verdictLabel, verdictTone } from './model/problem-verdict'

describe('activity problem presentation', () => {
  it('uses short OJ verdict labels and stable tones', () => {
    expect(normalizeVerdict('Wrong Answer')).toBe('WA')
    expect(verdictLabel('accepted')).toBe('AC')
    expect(verdictLabel('time_limit_exceeded')).toBe('TLE')
    expect(verdictTone('judging')).toBe('pending')
    expect(verdictTone('runtime error')).toBe('error')
  })

  it('does not turn an absent score into zero', () => {
    expect(formatActivityScore(null, 100)).toBe('—')
    expect(formatActivityScore(undefined, 100)).toBe('—')
    expect(formatActivityScore(0, 100)).toBe('0 / 100')
    expect(formatActivityScore(65, 100)).toBe('65 / 100')
  })
})

