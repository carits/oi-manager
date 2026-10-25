import { describe, expect, it } from 'vitest'
import { ProblemDifficultyLevels } from '@oi-manager/contracts'
import { difficultyDefinitionSnapshot } from '../src/modules/problem/problem-difficulty.service'

describe('标准版本完整定义快照', () => {
  it('保留十五档名称、定义与边界，不只存源码地址', () => {
    expect(difficultyDefinitionSnapshot(JSON.parse(JSON.stringify(ProblemDifficultyLevels)))).toEqual(ProblemDifficultyLevels)
    expect(() => difficultyDefinitionSnapshot({ definitionSource: 'changing-file.ts' })).toThrow()
  })
  it('缺少等级、重复代码或丢失边界拒绝读取，不静默采用新定义', () => {
    expect(() => difficultyDefinitionSnapshot(ProblemDifficultyLevels.slice(1))).toThrow()
    expect(() => difficultyDefinitionSnapshot(ProblemDifficultyLevels.map(() => ProblemDifficultyLevels[0]))).toThrow()
    expect(() => difficultyDefinitionSnapshot(ProblemDifficultyLevels.map(item => ({ ...item, boundary: '' })))).toThrow()
  })
})
