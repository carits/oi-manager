import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProblemDifficultyContracts } from '@oi-manager/contracts'
import { evaluateProblemDifficulty, readDifficultyHistory, readDifficultyStandard, readProblemDifficulty, type DifficultyEvaluation } from './problemDifficultyApi'
const { query, mutate } = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn() }))
vi.mock('@/lib/apiClient', () => ({ default: { queryContract: query, mutateContract: mutate } }))

describe('难度契约访问', () => {
  beforeEach(() => vi.clearAllMocks())
  it('状态、标准与历史分别经声明的契约读取', () => {
    readDifficultyStandard(); readProblemDifficulty('12'); readDifficultyHistory('12')
    expect(query).toHaveBeenCalledWith(ProblemDifficultyContracts.standard, '/api/problem-difficulty/standard')
    expect(query).toHaveBeenCalledWith(ProblemDifficultyContracts.read, '/api/problems/12/difficulty')
    expect(query).toHaveBeenCalledWith(ProblemDifficultyContracts.history, '/api/problems/12/difficulty/evaluations')
  })
  it('提交保留打开时双重基准与幂等键，不绕开运行时契约', () => {
    const body: DifficultyEvaluation = { action: 'CALIBRATE', level: 'D7', expectedRevision: 2, expectedBasisHash: 'a'.repeat(64), reason: '独立人工评定', method: 'MANUAL', idempotencyKey: 'difficulty-test-key', evidence: { knowledge: '图论', modeling: '最短路建模', implementation: '实现堆优化', representativeSolution: '采用最短路求解', complexity: '对数线性复杂度', simplerAlternativeChecked: true } }
    expect(ProblemDifficultyContracts.evaluate.body.safeParse(body).success).toBe(true)
    evaluateProblemDifficulty('12', body)
    expect(mutate).toHaveBeenCalledWith(ProblemDifficultyContracts.evaluate, '/api/problems/12/difficulty/evaluations', body)
    expect(ProblemDifficultyContracts.evaluate.body.safeParse({ ...body, expectedBasisHash: undefined }).success).toBe(false)
    expect(ProblemDifficultyContracts.evaluate.body.safeParse({ ...body, method: 'AI' }).success).toBe(false)
  })
})
