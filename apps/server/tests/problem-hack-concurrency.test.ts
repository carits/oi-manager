import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { finalizeHackResult, type HackJudgeResultPayload } from '../src/modules/problem/problem.hack.service'
import { maybeAutoSelectCandidate, reconcileSelectedCandidateWriters } from '../src/modules/problem/problem.candidate-selector.service'
import { acquireTestSetReader, ensureInitialTestSetSlots, processTestSetWriters, releaseTestSetReader } from '../src/modules/problem/problem.testset-slot.service'
import { loadTestGraphWorkspace, replaceTestGraph } from '../src/modules/problem/problem.test-graph.service'
import { persistOwnedSubmissionResult } from '../src/ws/judge'
import {
  claimNextQueuedSubmission,
  createQueuedSubmissionWithRun,
} from '../src/modules/judge/application/judge-run.service'
import { createTestUser } from './helpers/testUser'
import { processContributionRewardDeliveries } from '../src/modules/contribution/application/contribution-reward.service'
import { purchaseEvaluationCredits } from '../src/modules/carits/application/resource-purchase.service'
import { getPersonalCaritsAccount } from '../src/modules/carits/application/carits.service'
import { reserveEvaluationCredits, settleEvaluationCredits } from '../src/modules/problem/problem.evaluation-budget.service'
import { parseSubtaskIds } from '../src/modules/problem/problem.oi-candidate-policy'
import { isolatedTestTarget } from './helpers/test-database-safety'

const root = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
const createdDirectories: string[] = []
const hackOwner = { judgeId: 'hack-fixture-judge' }
let fixtureId = 2_200_000
const nextFixtureId = () => ++fixtureId

async function fixture(mode: 'acm' | 'oi' = 'acm') {
  const owner = await createTestUser({ accountRole: 'platform_admin' })
  const contributor = await createTestUser()
  const problemId = nextFixtureId()
  const directory = path.join(root, String(problemId))
  createdDirectories.push(directory)
  await fs.promises.mkdir(directory, { recursive: true })
  const input = Buffer.from('1 2\n')
  const output = Buffer.from('3\n')
  await Promise.all([
    fs.promises.writeFile(path.join(directory, '1.in'), input),
    fs.promises.writeFile(path.join(directory, '1.out'), output),
  ])
  const judgeConfig = JSON.stringify(mode === 'acm' ? {
    mode: 'acm', type: 'default', time: '1000ms', memory: '256MB',
    cases: [{ input: '1.in', output: '1.out' }],
  } : {
    mode: 'oi', type: 'default', time: '1000ms', memory: '256MB',
    subtasks: [{ id: 1, score: 100, if: [], groups: [
      { id: 'official-1', key: 'official-1', name: 'Official', kind: 'official', score: 100, type: 'sum', cases: [{ input: '1.in', output: '1.out', score: 100 }] },
      { id: 'hack-gate', key: 'hack-gate', name: 'Hack Gate', kind: 'hack_gate', score: 0, type: 'min', cases: [] },
    ] }],
  })
  await prisma.problem.create({ data: {
    id: problemId,
    platform: 'carits',
    problemId: `HACK-CONCURRENCY-${crypto.randomUUID()}`,
    title: 'Concurrent Hack fixture',
    ownerType: 'platform_admin',
    ownerId: owner.user.id,
    libraryScope: 'platform',
    libraryKey: 'platform',
    visibility: 'public',
    status: 'published',
    judgeConfig,
    dataContributionEnabled: true,
  } })
  const inputFileId = nextFixtureId(), outputFileId = nextFixtureId()
  await prisma.testdataFile.createMany({ data: [
    {
      id: inputFileId, problemId, filename: '1.in', size: input.length,
      md5: crypto.createHash('md5').update(input).digest('hex'),
      sha256: crypto.createHash('sha256').update(input).digest('hex'),
    },
    {
      id: outputFileId, problemId, filename: '1.out', size: output.length,
      md5: crypto.createHash('md5').update(output).digest('hex'),
      sha256: crypto.createHash('sha256').update(output).digest('hex'),
    },
  ] })
  const testcaseId = nextFixtureId()
  await prisma.problemTestcase.create({ data: {
    id: testcaseId, problemId, inputFileId, outputFileId, source: 'official', orderIndex: 0,
    inputSha256: crypto.createHash('sha256').update(input).digest('hex'),
    outputSha256: crypto.createHash('sha256').update(output).digest('hex'),
  } })
  const slots = await ensureInitialTestSetSlots(problemId, String(owner.user.id))
  const stable = slots.find(item => item.slot === 'STABLE')!
  const evolving = slots.find(item => item.slot === 'EVOLVING')!
  const problem = await prisma.problem.findUniqueOrThrow({ where: { id: problemId } })
  await prisma.problemHackConfig.create({ data: {
    id: crypto.randomUUID(),
    problemId,
    enabled: true,
    mode,
    standardSource: 'int main(){}',
    validatorSource: 'int main(){}',
    classifierSource: mode === 'oi' ? 'int main(){}' : '',
    updatedBy: String(owner.user.id),
  } })
  return { owner, contributor, problem, stable, evolving, directory, testcaseId }
}

async function createAttempt(fixture: Awaited<ReturnType<typeof fixture>>) {
  const evolving = await prisma.problemTestSetSlot.findUniqueOrThrow({
    where: { problemId_slot: { problemId: fixture.problem.id, slot: 'EVOLVING' } },
  })
  return prisma.problemHackAttempt.create({ data: {
    id: nextFixtureId(),
    problemId: fixture.problem.id,
    userId: fixture.contributor.user.id,
    status: 'judging',
    judgeId: hackOwner.judgeId,
    fencingToken: crypto.randomUUID(),
    leaseExpiresAt: new Date(Date.now() + 60_000),
    executionDeadlineAt: new Date(Date.now() + 5 * 60_000),
    inputMode: 'data',
    inputData: 'candidate\n',
    hackSource: 'int main(){}',
    hackLanguage: 'cpp17',
    hackConfigRevision: 1,
    judgeConfigHash: evolving.judgeConfigHash,
    testGraphRevision: fixture.problem.testGraphRevision,
    baseSlot: 'EVOLVING',
    baseGraphHash: evolving.graphHash,
    baseFencingToken: evolving.fencingToken,
  } })
}

function acceptedPayload(attempt: { id: number; fencingToken: string | null }, inputData: string): HackJudgeResultPayload {
  return {
    hackAttemptId: attempt.id,
    fencingToken: attempt.fencingToken!,
    outcome: 'accepted',
    baselineResult: 'Accepted',
    candidateResult: 'Wrong Answer',
    message: 'Accepted → Wrong Answer',
    inputData,
    outputData: '0\n',
  }
}

afterEach(async () => {
  for (const directory of createdDirectories.splice(0)) {
    if (path.dirname(directory) !== root || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('反例夹具清理路径越界')
    const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(directory)])
    if (realDirectory !== path.join(realRoot, path.basename(directory)) || (await fs.promises.lstat(directory)).isSymbolicLink()) throw new Error('反例夹具不可经符号链接清理')
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
})

describe('concurrent Hack promotion', () => {
  it('accepts exactly one of 100 duplicate cross-process-style submission results', async () => {
    const context = await fixture()
    const submission = await createQueuedSubmissionWithRun({
      userId: context.owner.user.id,
      oj: 'carits',
      problemId: context.problem.problemId,
      problemInternalId: String(context.problem.id),
      language: 'cpp',
      code: 'int main(){}',
      codeLength: 12,
      result: 'queuing',
      submitMethod: 'local',
      submitScope: 'problem',
      testSetSlot: 'STABLE',
      judgeConfigHash: context.stable.judgeConfigHash,
    })
    const claimed = await claimNextQueuedSubmission('judge-owner')
    expect(claimed?.submissionId).toBe(submission.id)
    const payload = {
      submissionId: submission.id,
      judgeRunId: claimed!.judgeRunId,
      judgeAttemptId: claimed!.judgeAttemptId,
      fencingToken: claimed!.fencingToken,
      result: 'Accepted',
      time: 5,
      wallTime: 7,
      memory: 1024,
      score: 100,
      cases: [],
      phaseMetrics: { dispatchMs: 3, compileMs: 12, runMs: 27, judgeTotalMs: 39 },
    }

    const results = await Promise.all(Array.from({ length: 100 }, () =>
      persistOwnedSubmissionResult(payload, 'judge-owner'),
    ))
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await persistOwnedSubmissionResult({ ...payload, result: 'Wrong Answer', score: 0 }, 'stale-judge')).toBe(false)
    const finalizedSubmission = await prisma.submission.findUniqueOrThrow({
      where: { id: submission.id },
      include: { CurrentJudgeRun: true },
    })
    expect(finalizedSubmission.CurrentJudgeRun).toMatchObject({ status: 'FINALIZED', result: 'accepted', score: 100 })
    expect(await prisma.judgeAttempt.findUniqueOrThrow({ where: { id: claimed!.judgeAttemptId } })).toMatchObject({
      dispatchLatencyMs: 3,
      compileLatencyMs: 12,
      runLatencyMs: 27,
    })
  }, 60_000)

  it('claims one duplicate Hack finalization and ignores the other 99', async () => {
    const context = await fixture()
    const attempt = await createAttempt(context)
    const payload = acceptedPayload(attempt, '73 19\n')

    await finalizeHackResult({ ...payload, fencingToken: crypto.randomUUID() }, hackOwner)
    await finalizeHackResult(payload, { judgeId: 'stale-hack-judge' })
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).toMatchObject({ status: 'judging' })
    expect(await prisma.testcaseCandidate.count({ where: { hackAttemptId: attempt.id } })).toBe(0)

    await Promise.all(Array.from({ length: 100 }, () => finalizeHackResult(payload, hackOwner)))

    expect(await prisma.problemTestSetSlot.count({ where: { problemId: context.problem.id } })).toBe(2)
    expect(await prisma.problemTestSetSlotCase.count({ where: { problemId: context.problem.id, slot: 'EVOLVING', source: 'hack' } })).toBe(1)
    expect(await prisma.testcaseCandidate.findUniqueOrThrow({ where: { hackAttemptId: attempt.id } })).toMatchObject({
      status: 'PROMOTED', promotedGraphHash: expect.any(String),
    })
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).toMatchObject({
      status: 'accepted', canonicalStatus: 'promoted',
    })
    const contribution = await prisma.contributionEvent.findFirstOrThrow({ where: { sourceType: 'testcase_candidate' }, include: { RewardDelivery: true } })
    expect(contribution).toMatchObject({ actorUserId: context.contributor.user.id, type: 'hack_promoted', score: 150, status: 'accepted' })
    expect(contribution.RewardDelivery).toMatchObject({ userCarits: 30n, organizationCarits: 0n, status: 'pending' })

    const previousRewardMode = process.env.CONTRIBUTION_REWARD_MODE
    try {
      process.env.CONTRIBUTION_REWARD_MODE = 'enabled'
      expect(await processContributionRewardDeliveries()).toMatchObject({ posted: 1 })
      expect((await getPersonalCaritsAccount(context.contributor.user.id)).availableBalance).toBe('30')
      await purchaseEvaluationCredits({ userId: context.contributor.user.id, packageCode: 'EVAL_5K', idempotencyKey: crypto.randomUUID() })
      const nextTaskId = crypto.randomUUID()
      const nextCandidateBudget = await reserveEvaluationCredits({ userId: context.contributor.user.id, manager: false, taskType: 'candidate', taskId: nextTaskId, credits: 12_000 })
      expect(nextCandidateBudget).toMatchObject({ freeReserved: 10_000, paidReserved: 2_000, platformReserved: 12_000 })
      await settleEvaluationCredits({ taskType: 'candidate', taskId: nextTaskId, reserved: 12_000, actual: 1 })
    } finally {
      if (previousRewardMode === undefined) delete process.env.CONTRIBUTION_REWARD_MODE
      else process.env.CONTRIBUTION_REWARD_MODE = previousRewardMode
    }
  }, 60_000)

  it('promotes one of ten simultaneous results and leaves every stale Candidate auditable', async () => {
    const context = await fixture()
    await prisma.problemCandidatePolicy.create({ data: {
      id: nextFixtureId(), problemId: String(context.problem.id),
      selectorMode: 'observe', updatedBy: String(context.owner.user.id),
    } })
    // 同题仅允许一个运行中的 Hack，先通过正式串行终态构造候选池，再并发运行独立选择器。
    const attempts = []
    for (let index = 0; index < 10; index += 1) {
      const attempt = await createAttempt(context)
      attempts.push(attempt)
      await finalizeHackResult(acceptedPayload(attempt, `${index + 10} ${index + 20}\n`), hackOwner)
    }
    expect(await prisma.wrongCorpusRevision.count({ where: { problemId: String(context.problem.id), status: 'active' } })).toBe(0)
    const candidates = await prisma.testcaseCandidate.findMany({ where: { problemId: context.problem.id }, orderBy: { createdAt: 'asc' } })
    expect(candidates).toHaveLength(10)
    await prisma.problemCandidatePolicy.update({ where: { problemId: String(context.problem.id) }, data: { selectorMode: 'auto' } })
    // 读者屏障使十个选择器都真实排队，确定性覆盖异步写入的成功与 fencing 失败分支。
    const held = await acquireTestSetReader({
      problemId: context.problem.id, slot: 'EVOLVING', ownerType: 'JUDGE_RUN', ownerId: crypto.randomUUID(),
    })
    const selections = await Promise.allSettled(candidates.map(candidate => maybeAutoSelectCandidate(candidate.id)))
    expect(selections.filter(item => item.status === 'rejected')).toEqual([])
    expect(await prisma.testcaseCandidate.count({ where: { problemId: context.problem.id, status: 'SELECTED' } })).toBe(10)
    await releaseTestSetReader(held.reader.id)
    // 单次扫描不是排空承诺；按正式后台的写入→候选对账顺序推进，最多允许每个队列成员一轮。
    let activeWriters = 0
    for (let sweep = 0; sweep <= candidates.length; sweep += 1) {
      await processTestSetWriters({ problemId: context.problem.id, slot: 'EVOLVING' })
      await reconcileSelectedCandidateWriters()
      activeWriters = await prisma.problemTestSetWriter.count({ where: {
        problemId: context.problem.id, slot: 'EVOLVING', status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] },
      } })
      if (activeWriters === 0) break
    }
    const writers = await prisma.problemTestSetWriter.findMany({ where: {
      problemId: context.problem.id, slot: 'EVOLVING', sourceId: { in: candidates.map(item => item.id) },
    }, select: { status: true, errorCode: true } })
    expect(activeWriters, JSON.stringify(writers)).toBe(0)
    expect(writers.filter(item => item.status === 'SUCCEEDED')).toHaveLength(1)
    expect(writers.filter(item => item.status === 'FAILED' && item.errorCode === 'TEST_SET_SLOT_FENCE_CONFLICT')).toHaveLength(9)
    const runs = await prisma.canonicalSelectionRun.findMany({ where: { problemId: String(context.problem.id) } })
    expect(runs.filter(item => item.status === 'promoted')).toHaveLength(1)
    expect(runs.filter(item => item.status === 'cancelled' && item.errorCode === 'EVOLVING_FENCE_CONFLICT')).toHaveLength(9)
    expect(await reconcileSelectedCandidateWriters()).toMatchObject({ checked: 0, completed: 0 })
    expect(await prisma.contributionEvent.count({ where: { sourceType: 'testcase_candidate' } })).toBe(1)
    expect(await prisma.contributionRewardDelivery.count()).toBe(1)

    const rows = await prisma.problemHackAttempt.findMany({ where: { problemId: context.problem.id } })
    expect(rows.filter(row => row.status === 'accepted' && row.canonicalStatus === 'promoted')).toHaveLength(1)
    expect(rows.filter(row => row.status === 'accepted' && row.canonicalStatus === 'pending')).toHaveLength(9)
    const losingCandidates = await prisma.testcaseCandidate.findMany({ where: { problemId: context.problem.id, status: { not: 'PROMOTED' } } })
    expect(losingCandidates).toHaveLength(9)
    expect(losingCandidates.map(item => ({ status: item.status, stage: item.evaluationStage })))
      .toEqual(Array.from({ length: 9 }, () => ({ status: 'ADMITTED', stage: 'awaiting_evaluator' })))
    expect(losingCandidates.map(item => parseSubtaskIds(item.affectedSubtaskIds)))
      .toEqual(Array.from({ length: 9 }, () => []))
    expect(losingCandidates.some(item => ['SELECTED', 'PROMOTING'].includes(item.status))).toBe(false)
    expect(await prisma.candidateEvaluationRun.count({ where: { candidateId: { in: losingCandidates.map(item => item.id) } } })).toBe(0)
    expect(await prisma.problemTestSetSlot.count({ where: { problemId: context.problem.id } })).toBe(2)
    expect(await prisma.problemTestSetSlotCase.count({ where: { problemId: context.problem.id, slot: 'EVOLVING', source: 'hack' } })).toBe(1)

  }, 60_000)

  it('turns a later duplicate into redundant without another Evolving replacement', async () => {
    const context = await fixture()
    const firstAttempt = await createAttempt(context)
    await finalizeHackResult(acceptedPayload(firstAttempt, '40 2\n'), hackOwner)
    const duplicateAttempt = await createAttempt(context)
    await finalizeHackResult(acceptedPayload(duplicateAttempt, '40 2\n'), hackOwner)

    const redundant = await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: duplicateAttempt.id } })
    expect(redundant).toMatchObject({ status: 'rejected', canonicalStatus: 'redundant', failureStage: 'input' })
    expect(await prisma.testcaseCandidate.findUniqueOrThrow({ where: { hackAttemptId: duplicateAttempt.id } })).toMatchObject({ status: 'REDUNDANT' })
    expect(await prisma.problemTestSetSlot.count({ where: { problemId: context.problem.id } })).toBe(2)
    expect(await prisma.problemTestSetSlotCase.count({ where: { problemId: context.problem.id, slot: 'EVOLVING', source: 'hack' } })).toBe(1)
  }, 60_000)

  it('keeps an OI technical Hack in the Candidate pool while a Test Graph save atomically replaces Evolving', async () => {
    const context = await fixture('oi')
    const attempt = await createAttempt(context)
    const workspace = await loadTestGraphWorkspace(context.problem.id)
    expect(workspace?.migrated).toBe(true)
    const draft = {
      expectedFencingToken: workspace!.fencingToken,
      updatedBy: String(context.owner.user.id),
      subtasks: workspace!.subtasks.map(subtask => ({
        ...subtask,
        groups: subtask.groups.map(group => ({
          ...group,
          name: group.kind === 'official' ? `${group.name} edited` : group.name,
        })),
      })),
    }
    const payload = {
      ...acceptedPayload(attempt, '81 27\n'),
      baselineScore: 100,
      candidateScore: 0,
      affectedSubtaskIds: [1],
    }

    const [graphResult] = await Promise.all([
      replaceTestGraph(context.problem.id, draft),
      finalizeHackResult(payload, hackOwner),
    ])

    const evolving = await prisma.problemTestSetSlot.findUniqueOrThrow({
      where: { problemId_slot: { problemId: context.problem.id, slot: 'EVOLVING' } },
    })
    expect(await prisma.problemTestSetSlot.count({ where: { problemId: context.problem.id } })).toBe(2)
    const finalAttempt = await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
    expect(graphResult.ok).toBe(true)
    expect(evolving.source).toBe('admin_edit')
    expect(finalAttempt).toMatchObject({ status: 'accepted', canonicalStatus: 'pending' })
    expect(await prisma.testcaseCandidate.findUniqueOrThrow({ where: { hackAttemptId: attempt.id } })).toMatchObject({ evaluationStage: 'awaiting_corpus' })
    expect(await prisma.problemTestcase.count({ where: { problemId: context.problem.id, source: 'hack' } })).toBe(0)
    const files = await fs.promises.readdir(context.directory)
    expect(files.filter(name => name.endsWith('.pending'))).toHaveLength(0)
  }, 60_000)

  it('keeps a LIMITED corpus Candidate observable without classifying it as redundant', async () => {
    const context = await fixture('oi')
    const attempt = await createAttempt(context)
    await finalizeHackResult({
      ...acceptedPayload(attempt, '19 23\n'),
      baselineScore: 100,
      candidateScore: 0,
      affectedSubtaskIds: [1],
    }, hackOwner)
    const corpusId = nextFixtureId()
    const sampleId = crypto.randomUUID()
    const clusterId = crypto.randomUUID()
    await prisma.wrongCorpusRevision.create({ data: {
      id: corpusId,
      problemId: String(context.problem.id),
      revisionNumber: 1,
      status: 'active',
      sampleCount: 1,
      clusterCount: 1,
      evaluationCount: 1,
      holdoutCount: 0,
      createdBy: String(context.owner.user.id),
      activatedAt: new Date(),
    } })
    await prisma.wrongSolutionSample.create({ data: {
      id: sampleId,
      problemId: String(context.problem.id),
      source: 'manual',
      language: 'cpp17',
      sourceSha256: crypto.randomUUID(),
      executionFingerprint: crypto.randomUUID(),
      status: 'active',
      subtaskIds: '[1]',
      behaviorHash: crypto.randomUUID(),
      createdBy: String(context.owner.user.id),
    } })
    await prisma.wrongBehaviorCluster.create({ data: {
      id: clusterId,
      problemId: String(context.problem.id),
      corpusRevisionId: String(corpusId),
      representativeSampleId: sampleId,
      behaviorHash: crypto.randomUUID(),
      subtaskIds: '[1]',
      status: 'active',
    } })
    const candidate = await prisma.testcaseCandidate.findUniqueOrThrow({ where: { hackAttemptId: attempt.id } })
    await prisma.testcaseCandidate.update({ where: { id: candidate.id }, data: {
      status: 'ELIGIBLE',
      evaluationStage: 'observed_limited',
      corpusRevisionId: String(corpusId),
      selectionOutcome: { evaluation: { clusters: [{ clusterId, weight: 1, killedCaseKeys: ['candidate'] }] } },
    } })

    await prisma.problemCandidatePolicy.upsert({
      where: { problemId: String(context.problem.id) },
      update: { selectorMode: 'observe' },
      create: { id: nextFixtureId(), problemId: String(context.problem.id), selectorMode: 'observe', updatedBy: String(context.owner.user.id) },
    })
    const result = await maybeAutoSelectCandidate(candidate.id)

    expect(result.reason).toBe('observe_mode')
    expect(await prisma.testcaseCandidate.findUniqueOrThrow({ where: { id: candidate.id } })).toMatchObject({ status: 'ELIGIBLE', evaluationStage: 'observed_limited' })
    expect(await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).toMatchObject({ status: 'accepted', canonicalStatus: 'pending' })
    expect(await prisma.canonicalSelectionRun.count({ where: { problemId: String(context.problem.id) } })).toBe(0)
    expect(await prisma.problemTestSetSlot.count({ where: { problemId: context.problem.id } })).toBe(2)
  }, 60_000)
})
