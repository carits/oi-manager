import { describe, expect, it } from 'vitest'
import { submissionColumns, submissionTime } from './submissionLayout'
import { activityProblemLabel } from './model'

describe('活动评测表列与显示契约', () => {
  it('covers every permission-controlled column combination without empty columns', () => {
    for (let mask = 0; mask < 32; mask++) {
      const flags = { showProblem: Boolean(mask & 1), showUser: Boolean(mask & 2), showScore: Boolean(mask & 4), showPerformance: Boolean(mask & 8), showCodeLength: Boolean(mask & 16) }
      const columns = submissionColumns(flags)
      expect(columns.length).toBe(4 + Number(flags.showProblem) + Number(flags.showUser) + Number(flags.showScore) + Number(flags.showPerformance) * 2 + Number(flags.showCodeLength))
      expect(columns.map(column => column.key)).toEqual(['id', ...(flags.showProblem ? ['problem'] : []), ...(flags.showUser ? ['user'] : []), 'result', ...(flags.showScore ? ['score'] : []), ...(flags.showPerformance ? ['time', 'memory'] : []), ...(flags.showCodeLength ? ['length'] : []), 'language', 'createdAt'])
      expect(columns.every(column => column.width > 0)).toBe(true)
      if (flags.showUser) expect(columns.find(column => column.key === 'user')?.label).toBe('用户')
    }
  })
  it('uses A Z AA group-local ordinals', () => {
    expect([0, 25, 26].map(activityProblemLabel)).toEqual(['A', 'Z', 'AA'])
  })
  it('uses consistent fixed-length local submission timestamps', () => {
    expect(submissionTime(new Date(2026, 9, 7, 8, 9, 3))).toBe('2026-10-07 08:09:03')
    expect(submissionTime('invalid')).toBe('-')
  })
})
