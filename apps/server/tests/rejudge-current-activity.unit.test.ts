import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRejudgeBatch, claimNextQueuedSubmission, rejudgeSubmissionWithRun } from '../src/modules/judge/application/judge-run.service'

const { db, evaluation, resolveSlot } = vi.hoisted(() => {
  const db = {
    $transaction: vi.fn(), $queryRaw: vi.fn(),
    rejudgeBatch: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    submission: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    judgeRun: { create: vi.fn(), aggregate: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    judgeAttempt: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  }
  return { db, evaluation: vi.fn(), resolveSlot: vi.fn() }
})

vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/modules/contest/contest-command.service', () => ({ ensureContestRejudgeBarrierTx: vi.fn() }))
vi.mock('../src/modules/problem/activity-evaluation-snapshot', () => ({
  submissionEvaluation: evaluation, matchesEvaluation: vi.fn(() => false),
}))
vi.mock('../src/modules/problem/problem.testset-slot.service', () => ({
  resolveSubmissionTestSet: resolveSlot, releaseTestSetReader: vi.fn(),
}))
vi.mock('../src/modules/judge/application/judge-session.service', () => ({
  lockClaimSession: vi.fn(async () => ({})), ownsClaim: vi.fn(),
}))
vi.mock('../src/modules/judge/application/judge-data-replica.service', () => ({
  replicatedJudgeData: () => false, replicaFreshAfter: () => new Date(),
}))
vi.mock('../src/modules/judge/application/judge-home-execution.service', () => ({
  executionHomePredicate: vi.fn(), captureExecutionHome: vi.fn(), executionHomeJson: vi.fn(),
  executionResultOwned: vi.fn(),
  async *executionQueueCandidates() {
    yield { submissionId: 51, judgeRunId: 91, judgeAttemptId: 93, fencingToken: 'lease' }
  },
}))

const original = {
  id: 51, userId: 7, problemInternalId: '18', workspaceScope: 'campus', submitScope: 'assignment',
  testSetSlot: 'STABLE', testSetGraphHash: 'old', testSetFencingToken: 1, judgeConfigHash: 'old',
  CurrentJudgeRun: { status: 'FINALIZED', ioAdapterVersion: 1, inputFilename: 'old.in', outputFilename: 'old.out', judgeConfigSnapshot: '{}' },
}
const slot = { slot: 'STABLE', graphHash: 'new', fencingToken: 2, datasetManifestHash: 'new-data', judgeConfigHash: 'new-config', judgeConfig: 'mode: acm' }
const request = { submissionIds: [51], requestedBy: 'operator', scopeType: 'all_local' }

beforeEach(() => {
  vi.resetAllMocks()
  db.$transaction.mockImplementation(fn => fn(db))
  db.submission.findUnique.mockResolvedValue(original)
  db.rejudgeBatch.create.mockResolvedValue({ id: 17 })
  db.rejudgeBatch.update.mockResolvedValue({ id: 17 })
  db.judgeRun.aggregate.mockResolvedValue({ _max: { runNumber: 1 } })
  db.judgeRun.create.mockResolvedValue({ id: 91 })
  db.judgeAttempt.create.mockResolvedValue({ id: 93 })
  evaluation.mockResolvedValue({ digest: 'archived', slot: 'STABLE', graphHash: 'old' })
  resolveSlot.mockResolvedValue({ slot, reader: { id: 9 } })
})

describe('后台全量重测', () => {
  it.each([['assignment', 'STABLE'], ['training_engine', 'EVOLVING']])('按 %s 当前版本入队和派发', async (submitScope, testSetSlot) => {
    const row = { ...original, submitScope, testSetSlot }
    db.submission.findUnique.mockResolvedValue(row)
    resolveSlot.mockResolvedValue({ slot: { ...slot, slot: testSetSlot }, reader: { id: 9 } })
    expect(await createRejudgeBatch(request)).toMatchObject({ queuedCount: 1, skippedCount: 0 })
    expect(resolveSlot).toHaveBeenCalledWith(expect.objectContaining({ slot: testSetSlot, transaction: db }))
    const data = db.judgeRun.create.mock.calls[0][0].data
    expect(data).toMatchObject({
      runType: 'REJUDGE', runNumber: 2, testSetSlot, testSetReaderId: 9, testSetFencingToken: 2,
      testSetGraphHash: 'new', testSetManifestHash: 'new-data', judgeConfigHash: 'new-config',
      judgeConfigSnapshot: 'mode: acm', inputFilename: 'old.in', outputFilename: 'old.out',
    })
    expect(db.submission.update).toHaveBeenCalledWith({ where: { id: 51 }, data: { currentJudgeRunId: 91 } })
    db.judgeRun.findUniqueOrThrow.mockResolvedValue({ ...data, Submission: row })
    db.judgeRun.findUnique.mockResolvedValue({ status: 'QUEUED' })
    db.judgeAttempt.updateMany.mockResolvedValue({ count: 1 })
    db.submission.findUniqueOrThrow.mockResolvedValue({ ...row, CurrentJudgeRun: data })
    const task = await claimNextQueuedSubmission('judge-a')
    expect(task).toMatchObject({ activityEvaluation: null, testSetFencingToken: 2, testSetGraphHash: 'new', judgeConfigHash: 'new-config' })
    expect(evaluation).not.toHaveBeenCalled()
  })

  it('不开放个人重评的活动版本校验，也不影响比赛和私人练习', async () => {
    evaluation.mockResolvedValue(null)
    await expect(rejudgeSubmissionWithRun(51, '7')).rejects.toThrow('活动评测版本与绑定的测试数据不一致')
    for (const row of [
      { ...original, submitScope: 'contest', canonicalContestId: 7 },
      { ...original, workspaceScope: 'personal', submitScope: 'problem', isGlobalVisible: false },
      { ...original, CurrentJudgeRun: { ...original.CurrentJudgeRun, status: 'RUNNING' } },
    ]) {
      db.submission.findUnique.mockResolvedValueOnce(row)
      expect(await createRejudgeBatch(request)).toMatchObject({ queuedCount: 0, skippedCount: 1 })
    }
    expect(db.judgeRun.create).not.toHaveBeenCalled()
  })

  it('大批量按段提交，只建立一个批次并累计跳过数', async () => {
    db.submission.findUnique.mockResolvedValue(null)
    const result = await createRejudgeBatch({ ...request, submissionIds: Array.from({ length: 50 }, (_, i) => i + 1) })
    expect(db.$transaction).toHaveBeenCalledTimes(3)
    expect(db.rejudgeBatch.create).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ queuedCount: 0, skippedCount: 50 })
  })
})
