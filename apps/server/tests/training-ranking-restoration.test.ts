import { describe, expect, it } from 'vitest'
import { calculateTrainingProblemCell, calculateTrainingRankingMetrics } from '../src/modules/training-engine/training-engine.service'

describe('training ranking restoration', () => {
  const scoredSubmissions = [
    { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 600, createdAt: new Date('2026-10-04T00:10:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Accepted', score: 80 } },
    { id: 2, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 1200, createdAt: new Date('2026-10-04T00:20:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 30 } },
    { id: 3, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 1800, createdAt: new Date('2026-10-04T00:30:00.000Z'), CurrentJudgeRun: { status: 'RUNNING', result: 'judging', score: null } },
  ]

  it('uses the latest finalized score for OI and restores it with the effective set', () => {
    const metrics = (effectiveProblemIds: string[]) => calculateTrainingRankingMetrics({ format: 'OI', effectiveProblemIds, submissions: scoredSubmissions, userId: 'user-1' })
    expect(metrics(['problem-a'])).toMatchObject({ score: 30, attempts: 2, completed: 0, total: 1 })
    expect(metrics([])).toMatchObject({ score: 0, attempts: 0, total: 0 })
    expect(metrics(['problem-a'])).toMatchObject({ score: 30, attempts: 2, total: 1 })
  })

  it('keeps the best finalized score for IOI after a lower result', () => {
    const metrics = calculateTrainingRankingMetrics({
      format: 'IOI',
      effectiveProblemIds: ['problem-a'],
      submissions: scoredSubmissions,
      userId: 'user-1',
    })
    expect(metrics).toMatchObject({ score: 80, attempts: 2, completed: 0, total: 1 })
  })

  it('separates an inherited IOI score from the latest stage submission state', () => {
    const cell = calculateTrainingProblemCell({
      format: 'IOI',
      stageId: 'round-2',
      problemId: 'problem-a',
      userId: 'user-1',
      submissions: [
        { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 600, createdAt: new Date('2026-10-04T00:10:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Accepted', score: 100 } },
        { id: 2, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-2', trainingElapsedSeconds: 1200, createdAt: new Date('2026-10-04T00:20:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 0 } },
      ],
    })
    expect(cell).toMatchObject({
      state: 'FULL',
      score: 100,
      countedSubmissionId: 1,
      latestSubmissionId: 2,
      latestResult: 'Wrong Answer',
      stageSubmissionCount: 1,
      carriedFromPreviousStage: true,
    })
  })

  it('distinguishes no submission, judging, partial and full cells with explicit states', () => {
    const base = { format: 'OI', stageId: 'round-1', problemId: 'problem-a', userId: 'user-1' }
    expect(calculateTrainingProblemCell({ ...base, submissions: [] }).state).toBe('NO_SUBMISSION')
    expect(calculateTrainingProblemCell({ ...base, submissions: [
      { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 1, createdAt: new Date(), CurrentJudgeRun: { status: 'RUNNING', result: null, score: null } },
    ] }).state).toBe('JUDGING')
    expect(calculateTrainingProblemCell({ ...base, submissions: [
      { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 1, createdAt: new Date(), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 60 } },
    ] }).state).toBe('PARTIAL')
    expect(calculateTrainingProblemCell({ ...base, submissions: [
      { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 1, createdAt: new Date(), CurrentJudgeRun: { status: 'FINALIZED', result: 'Accepted', score: 100 } },
    ] }).state).toBe('FULL')
  })

  it('keeps ACM counted submission frozen at the first accepted result', () => {
    const cell = calculateTrainingProblemCell({
      format: 'ACM',
      stageId: 'round-1',
      problemId: 'problem-a',
      userId: 'user-1',
      submissions: [
        { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 600, createdAt: new Date('2026-10-04T00:10:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 0 } },
        { id: 2, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 1200, createdAt: new Date('2026-10-04T00:20:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Accepted', score: 100 } },
        { id: 3, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingRoundId: 'round-1', trainingElapsedSeconds: 1800, createdAt: new Date('2026-10-04T00:30:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 0 } },
      ],
    })
    expect(cell).toMatchObject({
      state: 'FULL',
      countedSubmissionId: 2,
      latestSubmissionId: 3,
      countedResult: 'Accepted',
      latestResult: 'Wrong Answer',
    })
  })

  it('uses cumulative active training time for ACM and restores the result with the effective set', () => {
    const submissions = [
      { id: 1, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 600, createdAt: new Date('2026-10-04T00:10:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 0 } },
      { id: 2, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 1200, createdAt: new Date('2026-10-04T00:20:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Wrong Answer', score: 0 } },
      { id: 3, userId: 'user-1', trainingSessionProblemId: 'problem-a', trainingElapsedSeconds: 2400, createdAt: new Date('2026-10-04T00:40:00.000Z'), CurrentJudgeRun: { status: 'FINALIZED', result: 'Accepted', score: 100 } },
    ]
    const metrics = (effectiveProblemIds: string[]) => calculateTrainingRankingMetrics({ format: 'ACM', effectiveProblemIds, submissions, userId: 'user-1' })
    expect(metrics(['problem-a'])).toMatchObject({ completed: 1, attempts: 3, penaltyMinutes: 80, total: 1 })
    expect(metrics([])).toMatchObject({ completed: 0, attempts: 0, penaltyMinutes: 0, total: 0 })
    expect(metrics(['problem-a'])).toMatchObject({ completed: 1, attempts: 3, penaltyMinutes: 80, total: 1 })
  })
})
