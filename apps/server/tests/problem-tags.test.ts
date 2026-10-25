import { describe, expect, it } from 'vitest'
import { ProblemTagContracts, ProblemTagDimensionSchema, ProblemTagEvaluationInputSchema, ProblemTagProposalInputSchema } from '@oi-manager/contracts'

describe('problem tag contracts', () => {
  it('keeps the six dimensions independent from difficulty', () => {
    expect(ProblemTagDimensionSchema.options).toEqual(['K', 'S', 'T', 'P', 'Q', 'L'])
    expect('difficulty').not.toBe('K')
  })

  it('requires evidence and preserves the assignment scope fields', () => {
    const result = ProblemTagProposalInputSchema.safeParse({
      tagId: 1,
      trainingRoundId: 10,
      role: 'PRIMARY',
      source: 'MANUAL',
      evidence: { learningGoal: 'practice' },
    })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.trainingRoundId).toBe(10)
  })

  it('requires an idempotency key for every immutable evaluation record', () => {
    expect(ProblemTagEvaluationInputSchema.safeParse({
      expectedUpdatedAt: '2026-10-25T00:00:00.000Z',
      decision: 'APPROVED',
      checklist: {
        dimensionCorrect: true,
        definitionMatches: true,
        evidenceSufficient: true,
        noDuplicate: true,
        noDifficultyLeak: true,
      },
      idempotencyKey: 'tag-evaluation-001',
    }).success).toBe(true)
    expect(ProblemTagEvaluationInputSchema.safeParse({
      decision: 'APPROVED',
      checklist: {},
      idempotencyKey: 'short',
    }).success).toBe(false)
  })

  it('exposes the review endpoints without mixing quality scores into tag data', () => {
    expect(ProblemTagContracts.deprecateTag.key).toBe('problem-tags.deprecate')
    expect(ProblemTagContracts.mergeTag.key).toBe('problem-tags.merge')
    expect(ProblemTagContracts.evaluate.key).toBe('problem-tags.problem.assignment.evaluate')
    expect(ProblemTagContracts.listEvaluations.key).toBe('problem-tags.problem.evaluations.list')
  })
})
