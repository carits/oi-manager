import { describe, expect, it } from 'vitest'
import { formatProblemDifficulty, ProblemDifficultyLevels } from '@oi-manager/contracts'
import { difficultyActionLabel, difficultyMethodLabel, difficultyStatusLabel } from './problemDifficultyPresentation'

describe('平台难度呈现', () => {
  it('统一使用十五档难度，旧三档与未知值仅作为待评定', () => {
    expect(ProblemDifficultyLevels.map(item => item.code)).toEqual(Array.from({ length: 15 }, (_, i) => 'D' + i))
    expect(formatProblemDifficulty('D7')).toBe('D7 · 提高')
    for (const value of [null, undefined, '', '简单', '中等', '困难', 'D15', 'D07', 'FUTURE_INTERNAL_VALUE']) expect(formatProblemDifficulty(value)).toBe('待评定')
  })
  it('状态、操作与方式不透传内部枚举', () => {
    expect(difficultyStatusLabel('CONFIRMED')).toBe('已确认')
    expect(difficultyActionLabel('CALIBRATE')).toBe('校准难度')
    expect(difficultyMethodLabel('MANUAL')).toBe('人工评定')
    for (const mapper of [difficultyStatusLabel, difficultyActionLabel, difficultyMethodLabel]) expect(mapper('FUTURE_INTERNAL_VALUE')).not.toContain('FUTURE_INTERNAL_VALUE')
  })
})
