import { matchesEvaluation, submissionEvaluation } from '../../problem/activity-evaluation-snapshot'
import { lockClaimSession, ownsClaim } from './judge-session.service'
import crypto from 'node:crypto'
import yaml from 'js-yaml'
import { resolveSubmissionIoSnapshot } from '../domain/submission-io'
import type { JudgeHomeTaskReference } from '@carits/oi-manager-judge-protocol'
import { executionQueueCandidates, captureExecutionHome, executionHomePredicate, executionHomeJson, executionResultOwned, type JudgeExecutionSession } from './judge-home-execution.service'
import { replicatedJudgeData, replicaFreshAfter } from './judge-data-replica.service'
import {
  JudgeAttemptState,
  JudgeRunStatus,
  JudgeRunType,
  Prisma,
} from '@prisma/client'
import { prisma } from '../../../prisma'
import {
  assertJudgeAttemptTransition,
  assertJudgeRunTransition,
} from '../domain/judge-state'
import { ensureContestRejudgeBarrierTx } from '../../contest/contest-command.service'
import { releaseTestSetReader, resolveSubmissionTestSet } from '../../problem/problem.testset-slot.service'

export interface CreateQueuedSubmissionOptions {
  runType?: JudgeRunType
  requestedBy?: string | null
  afterSubmissionCreated?: (tx: Prisma.TransactionClient, submission: { id: number; userId: number; createdAt: Date }) => Promise<void>
}

export interface ClaimedSubmissionLifecycle {
  activityEvaluation?: Awaited<ReturnType<typeof submissionEvaluation>>
  home?: JudgeHomeTaskReference
  submissionId: number
  problemInternalId: string
  trainingSessionProblemId: number | null
  testSetSlot: 'STABLE' | 'EVOLVING' | null
  testSetFencingToken: number | null
  testSetGraphHash: string | null
  testSetManifestHash: string | null
  testSetReaderId: number | null
  judgeConfigHash: string | null
  judgeConfigSnapshot: string | null
  code: string
  language: string
  inputFilename: string | null
  outputFilename: string | null
  ioAdapterVersion: number
  judgeRunId: number
  judgeAttemptId: number
  fencingToken: string
}

export interface JudgeResultProjection {
  result: string
  timeUsed?: number | null
  wallTimeUsed?: number | null
  memoryUsed?: number | null
  timeoutReason?: string | null
  metricSource?: string | null
  score?: number | null
  cases?: string | null
  subtasks?: string | null
  errorMessage?: string | null
}

interface RejudgeRequest {
  submissionIds: number[]
  requestedBy: string
  contestId?: number | null
  scopeType: string
  scopePayload?: Prisma.InputJsonValue | null
}

const ACTIVE_ATTEMPT_STATES: JudgeAttemptState[] = ['CLAIMED', 'COMPILING', 'RUNNING', 'FINALIZING']

function terminalAttemptState(result: string): JudgeAttemptState {
  if (result === 'accepted') return 'SUCCEEDED'
  if (['system_error', 'judge_failed', 'unknown_error', 'remote_unavailable', 'submit_failed'].includes(result)) {
    return 'INFRA_ERROR'
  }
  return 'USER_ERROR'
}

/**
 * Creates immutable submission intent and its first logical/physical Judge
 * lifecycle in one transaction. Execution state belongs exclusively to
 * JudgeRun/JudgeAttempt.
 */
async function acquireSubmissionData(tx: Prisma.TransactionClient, submission: Parameters<typeof submissionEvaluation>[1] & {
  testSetSlot: 'STABLE' | 'EVOLVING' | null; testSetGraphHash: string | null; testSetFencingToken: number | null; judgeConfigHash: string | null
}, currentActivityData = false) {
  // 管理员全量重测为活动提交另建运行，提交和活动本身仍保留原快照。
  const useCurrent = currentActivityData && ['assignment', 'training_engine'].includes(submission.submitScope)
  const snapshot = useCurrent ? null : await submissionEvaluation(tx, submission)
  const fixed = !useCurrent && ['assignment', 'training_engine', 'contest'].includes(submission.submitScope)
  const binding = snapshot?.digest ? { slot: snapshot, reader: null } : await resolveSubmissionTestSet({
    problemId: Number(submission.problemInternalId),
    ownerType: 'JUDGE_RUN',
    ownerId: crypto.randomUUID(),
    slot: snapshot?.slot ?? submission.testSetSlot ?? undefined,
    useEvolving: ['training', 'training_engine'].includes(submission.submitScope),
    transaction: tx,
  })
  if ((snapshot && !matchesEvaluation(snapshot, binding.slot)) || (fixed && (
    (submission.testSetSlot && submission.testSetSlot !== binding.slot.slot)
    || (submission.testSetGraphHash && submission.testSetGraphHash !== binding.slot.graphHash)
    || (submission.testSetFencingToken != null && submission.testSetFencingToken !== binding.slot.fencingToken)
    || (submission.judgeConfigHash && submission.judgeConfigHash !== binding.slot.judgeConfigHash)
  ))) throw new Error('活动评测版本与绑定的测试数据不一致')
  return binding
}

export async function createQueuedSubmissionWithRun(
  data: Prisma.SubmissionUncheckedCreateInput,
  options: CreateQueuedSubmissionOptions = {},
) {
  return prisma.$transaction(async tx => {
    // Submission is immutable request metadata. Ignore removed execution mirrors
    // defensively so stale callers cannot reintroduce Judge state on Submission.
    const {
      result: _result,
      timeUsed: _timeUsed,
      wallTimeUsed: _wallTimeUsed,
      memoryUsed: _memoryUsed,
      timeoutReason: _timeoutReason,
      metricSource: _metricSource,
      errorMessage: _errorMessage,
      cases: _cases,
      score: _score,
      subtasks: _subtasks,
      judgeId: _judgeId,
      judgeStarted: _judgeStarted,
      ...submissionData
    } = data as Prisma.SubmissionUncheckedCreateInput & Record<string, unknown>
    let submission = await tx.submission.create({
      data: submissionData as Prisma.SubmissionUncheckedCreateInput,
    })
    const acquired = submission.problemInternalId ? await acquireSubmissionData(tx, submission) : null
    if (acquired) {
      submission = await tx.submission.update({
        where: { id: submission.id },
        data: {
          testSetSlot: acquired.slot.slot,
          testSetFencingToken: acquired.slot.fencingToken,
          testSetGraphHash: acquired.slot.graphHash,
          testSetManifestHash: acquired.slot.datasetManifestHash,
          judgeConfigHash: acquired.slot.judgeConfigHash,
          judgeConfigSnapshot: acquired.slot.judgeConfig,
        },
      })
    }
    const run = await tx.judgeRun.create({
      data: {
        submissionId: submission.id,
        runNumber: 1,
        runType: options.runType || 'NORMAL',
        status: 'QUEUED',
        testSetSlot: acquired?.slot.slot || submission.testSetSlot,
        testSetFencingToken: acquired?.slot.fencingToken || submission.testSetFencingToken,
        testSetGraphHash: acquired?.slot.graphHash || submission.testSetGraphHash,
        testSetManifestHash: acquired?.slot.datasetManifestHash || submission.testSetManifestHash,
        testSetReaderId: acquired?.reader?.id || null,
        judgeConfigHash: acquired?.slot.judgeConfigHash || submission.judgeConfigHash,
        judgeConfigSnapshot: acquired?.slot.judgeConfig || submission.judgeConfigSnapshot,
        inputFilename: submission.inputFilename,
        outputFilename: submission.outputFilename,
        ioAdapterVersion: submission.ioAdapterVersion,
        trainingScoreGoalIndex: submission.trainingScoreGoalIndex,
        trainingScoreGoalSnapshot: submission.trainingScoreGoalSnapshot ?? undefined,
        requestedBy: options.requestedBy ?? String(submission.userId),
      },
    })
    const attempt = await tx.judgeAttempt.create({
      data: {
        judgeRunId: run.id,
        attemptNumber: 1,
        state: 'QUEUED',
        fencingToken: crypto.randomUUID(),
      },
    })
    await tx.judgeRun.update({ where: { id: run.id }, data: { currentAttemptId: attempt.id } })
    if (options.afterSubmissionCreated) await options.afterSubmissionCreated(tx, submission)
    return tx.submission.update({ where: { id: submission.id }, data: { currentJudgeRunId: run.id } })
  })
}

/** Claim the next physical attempt without mutating Submission result mirrors. */
export async function claimNextQueuedSubmission(judgeId: string, session?: JudgeExecutionSession): Promise<ClaimedSubmissionLifecycle | null> {
  return prisma.$transaction(async tx => {
    for await (const candidate of executionQueueCandidates<{
      queueId: number
      queueTime: Date
      submissionId: number
      judgeRunId: number
      judgeAttemptId: number
      fencingToken: string
    }>(tx, Prisma.sql`
      SELECT attempt.id AS "queueId", attempt."createdAt" AS "queueTime",
             submission.id AS "submissionId", run.id AS "judgeRunId",
             attempt.id AS "judgeAttemptId", attempt."fencingToken"
      FROM "JudgeAttempt" attempt
      JOIN "JudgeRun" run ON run.id = attempt."judgeRunId"
      JOIN "Submission" submission ON submission.id = run."submissionId"
      WHERE attempt.state = 'QUEUED'
        AND run.status IN ('QUEUED', 'RUNNING')
        AND run."currentAttemptId" = attempt.id
        AND submission."currentJudgeRunId" = run.id
        AND submission."problemInternalId" IS NOT NULL
        AND (submission."submitMethod" IN ('local', 'demo_scenario') OR submission.oj = 'carits')
        ${executionHomePredicate({ problem: Prisma.sql`submission."problemInternalId"`, judgeId, session,
          slot: Prisma.sql`run."testSetSlot"`, manifest: Prisma.sql`run."testSetManifestHash"`, language: Prisma.sql`submission.language` })}
        AND (NOT ${replicatedJudgeData()} OR EXISTS (
          SELECT 1 FROM "ProblemTestSetReplica" replica
          JOIN "JudgeNode" node ON node."judgeId" = replica."judgeId"
          WHERE replica."judgeId" = ${judgeId}
            AND replica."problemId" = submission."problemInternalId"::integer
            AND replica.slot = run."testSetSlot"
            AND replica."manifestHash" = run."testSetManifestHash"
            AND replica.status = 'READY' AND replica."heartbeatAt" >= ${replicaFreshAfter()}
            AND node.enabled AND node.connected AND NOT node.draining
            AND node."lastSeenAt" >= ${replicaFreshAfter()}
            AND ((replica.slot = 'STABLE' AND node."allowStable") OR (replica.slot = 'EVOLVING' AND node."allowEvolving"))
        ))
    `, { time: Prisma.sql`attempt."createdAt"`, id: Prisma.sql`attempt.id`, lock: Prisma.sql`attempt` })) {

    const queued = await tx.judgeRun.findUniqueOrThrow({ where: { id: candidate.judgeRunId }, include: { Submission: true } })
    const home = await captureExecutionHome(tx, {
      problemId: queued.Submission.problemInternalId!, judgeId, session,
      dataset: queued.testSetSlot ? { slot: queued.testSetSlot, manifestHash: queued.testSetManifestHash } : undefined,
      languages: [queued.Submission.language],
      configText: queued.judgeConfigSnapshot ?? queued.Submission.judgeConfigSnapshot,
    })
    if (home === null) continue
    const snapshot = await lockClaimSession(tx, judgeId, session)
    if (!snapshot) return null
    const now = new Date()
    assertJudgeAttemptTransition('QUEUED', 'CLAIMED')
    const claimed = await tx.judgeAttempt.updateMany({
      where: {
        id: candidate.judgeAttemptId,
        judgeRunId: candidate.judgeRunId,
        state: 'QUEUED',
        fencingToken: candidate.fencingToken,
      },
      data: {
        state: 'CLAIMED',
        homeIdentity: executionHomeJson(home), executionDeadlineAt: null,
        judgeId,
        ...snapshot,
        claimedAt: now,
        leaseUntil: new Date(now.getTime() + 5 * 60_000),
      },
    })
    if (claimed.count !== 1) return null

    const run = await tx.judgeRun.findUnique({ where: { id: candidate.judgeRunId }, select: { status: true } })
    if (!run) throw new Error('JudgeRun disappeared while claiming an attempt')
    if (run.status === 'QUEUED') {
      assertJudgeRunTransition('QUEUED', 'RUNNING')
      await tx.judgeRun.update({
        where: { id: candidate.judgeRunId },
        data: { status: 'RUNNING', startedAt: now },
      })
    }

    assertJudgeAttemptTransition('CLAIMED', 'RUNNING')
    await tx.judgeAttempt.update({
      where: { id: candidate.judgeAttemptId },
      data: { state: 'RUNNING', startedAt: now },
    })
    const submission = await tx.submission.findUniqueOrThrow({
      where: { id: candidate.submissionId },
      select: {
        id: true,
        problemInternalId: true,
        trainingSessionProblemId: true,
        submitScope: true, trainingRoundId: true, canonicalContestId: true, assignmentProblemId: true,
        testSetSlot: true,
        testSetFencingToken: true,
        testSetGraphHash: true,
        testSetManifestHash: true,
        judgeConfigHash: true,
        judgeConfigSnapshot: true,
        code: true,
        language: true,
        CurrentJudgeRun: { select: { runType: true, inputFilename: true, outputFilename: true, ioAdapterVersion: true, judgeConfigHash: true, judgeConfigSnapshot: true, testSetReaderId: true, testSetManifestHash: true, testSetSlot: true, testSetGraphHash: true, testSetFencingToken: true } },
      },
    })
    if (!submission.problemInternalId) throw new Error('Queued local submission has no internal problem')
    return {
      home,
      submissionId: submission.id,
      // 持有数据槽读锁的重评必须沿用本次运行取到的版本，不能重新套用旧活动快照。
      activityEvaluation: submission.CurrentJudgeRun?.runType === 'REJUDGE'
        && submission.CurrentJudgeRun.testSetReaderId != null
        && ['assignment', 'training_engine'].includes(submission.submitScope)
        ? null : await submissionEvaluation(tx, submission),
      problemInternalId: submission.problemInternalId,
      trainingSessionProblemId: submission.trainingSessionProblemId,
      testSetSlot: submission.CurrentJudgeRun?.testSetSlot || submission.testSetSlot,
      testSetFencingToken: submission.CurrentJudgeRun?.testSetFencingToken || submission.testSetFencingToken,
      testSetGraphHash: submission.CurrentJudgeRun?.testSetGraphHash || submission.testSetGraphHash,
      testSetManifestHash: submission.CurrentJudgeRun?.testSetManifestHash || submission.testSetManifestHash,
      testSetReaderId: submission.CurrentJudgeRun?.testSetReaderId || null,
      judgeConfigHash: submission.CurrentJudgeRun?.judgeConfigHash || submission.judgeConfigHash || null,
      judgeConfigSnapshot: submission.CurrentJudgeRun?.judgeConfigSnapshot || submission.judgeConfigSnapshot || null,
      code: submission.code,
      language: submission.language,
      inputFilename: submission.CurrentJudgeRun?.inputFilename || null,
      outputFilename: submission.CurrentJudgeRun?.outputFilename || null,
      ioAdapterVersion: submission.CurrentJudgeRun?.ioAdapterVersion ?? 0,
      judgeRunId: candidate.judgeRunId,
      judgeAttemptId: candidate.judgeAttemptId,
      fencingToken: candidate.fencingToken,
    }
    }
    return null
  }, { timeout: 30_000 })
}

/** Finalize exactly the currently owned attempt. JudgeRun is the only local result fact. */
export async function finalizeOwnedJudgeAttempt(input: {
  submissionId: number
  judgeRunId: number
  judgeAttemptId: number
  fencingToken: string
  judgeId: string
  home?: JudgeHomeTaskReference
  session?: JudgeExecutionSession
  projection: JudgeResultProjection
  performance?: {
    resultReceivedAt: Date
    dispatchLatencyMs?: number | null
    compileLatencyMs?: number | null
    runLatencyMs?: number | null
  }
}) {
  const finalized = await prisma.$transaction(async tx => {
    const owned = await tx.judgeAttempt.findFirst({
      where: { id: input.judgeAttemptId, judgeRunId: input.judgeRunId, fencingToken: input.fencingToken, judgeId: input.judgeId, state: 'RUNNING' },
      include: { JudgeRun: { include: { Submission: true } } },
    })
    if (!owned || !await ownsClaim(tx, owned, input.session) || !await executionResultOwned(tx, {
      problemId: owned.JudgeRun.Submission.problemInternalId!, judgeId: input.judgeId,
      storedHome: owned.homeIdentity, executionDeadlineAt: owned.executionDeadlineAt, executionLeaseUntil: owned.leaseUntil, resultHome: input.home, session: input.session,
    })) return null
    assertJudgeAttemptTransition('RUNNING', 'FINALIZING')
    const finalizing = await tx.judgeAttempt.updateMany({
      where: {
        id: input.judgeAttemptId,
        judgeRunId: input.judgeRunId,
        fencingToken: input.fencingToken,
        judgeId: input.judgeId,
        state: 'RUNNING',
        JudgeRun: {
          submissionId: input.submissionId,
          currentAttemptId: input.judgeAttemptId,
          status: 'RUNNING',
          Submission: { currentJudgeRunId: input.judgeRunId },
        },
      },
      data: { state: 'FINALIZING' },
    })
    if (finalizing.count !== 1) return null

    const now = new Date()
    const attempt = await tx.judgeAttempt.findUniqueOrThrow({
      where: { id: input.judgeAttemptId },
      select: { createdAt: true, claimedAt: true },
    })
    const safeMetric = (value?: number | null) => Number.isFinite(value) && Number(value) >= 0
      ? Math.round(Number(value)) : null
    const queueLatencyMs = attempt.claimedAt ? Math.max(0, attempt.claimedAt.getTime() - attempt.createdAt.getTime()) : null
    const persistLatencyMs = input.performance
      ? Math.max(0, now.getTime() - input.performance.resultReceivedAt.getTime()) : null
    const totalLatencyMs = Math.max(0, now.getTime() - attempt.createdAt.getTime())
    const terminalState = terminalAttemptState(input.projection.result)
    assertJudgeAttemptTransition('FINALIZING', terminalState)
    await tx.judgeAttempt.update({
      where: { id: input.judgeAttemptId },
      data: {
        state: terminalState,
        resultReceivedAt: input.performance?.resultReceivedAt ?? null,
        result: input.projection.result,
        score: input.projection.score ?? null,
        cases: input.projection.cases ?? null,
        subtasks: input.projection.subtasks ?? null,
        errorMessage: input.projection.errorMessage ?? null,
        timeUsed: input.projection.timeUsed ?? null,
        wallTimeUsed: input.projection.wallTimeUsed ?? null,
        memoryUsed: input.projection.memoryUsed ?? null,
        timeoutReason: input.projection.timeoutReason ?? null,
        metricSource: input.projection.metricSource ?? null,
        queueLatencyMs,
        dispatchLatencyMs: safeMetric(input.performance?.dispatchLatencyMs),
        compileLatencyMs: safeMetric(input.performance?.compileLatencyMs),
        runLatencyMs: safeMetric(input.performance?.runLatencyMs),
        persistLatencyMs,
        totalLatencyMs,
        leaseUntil: null,
        finalizedAt: now,
      },
    })
    assertJudgeRunTransition('RUNNING', 'FINALIZED')
    await tx.judgeRun.update({
      where: { id: input.judgeRunId },
      data: {
        status: 'FINALIZED',
        result: input.projection.result,
        score: input.projection.score ?? null,
        cases: input.projection.cases ?? null,
        subtasks: input.projection.subtasks ?? null,
        errorMessage: input.projection.errorMessage ?? null,
        timeUsed: input.projection.timeUsed ?? null,
        wallTimeUsed: input.projection.wallTimeUsed ?? null,
        memoryUsed: input.projection.memoryUsed ?? null,
        timeoutReason: input.projection.timeoutReason ?? null,
        metricSource: input.projection.metricSource ?? null,
        finalizedAt: now,
      },
    })
    const submission = await tx.submission.findUniqueOrThrow({
      where: { id: input.submissionId },
      select: {
        id: true,
        userId: true,
        problemId: true,
        submitScope: true,
        trainingSessionProblemId: true,
        canonicalContestId: true,
        canonicalContestProblemId: true,
        trainingSessionId: true,
        assignmentId: true,
        assignmentProblemId: true,
        assignmentRecipientId: true,
      },
    })
    const run = await tx.judgeRun.findUnique({ where: { id: input.judgeRunId }, select: { testSetReaderId: true } })
    return { ...submission, result: input.projection.result, score: input.projection.score ?? null, testSetReaderId: run?.testSetReaderId || null }
  })
  if (finalized?.testSetReaderId) await releaseTestSetReader(finalized.testSetReaderId)
  return finalized
}

async function retryAttemptTransaction(
  tx: Prisma.TransactionClient,
  input: { submissionId: number; judgeAttemptId?: number; judgeId?: string; reason: string; home?: JudgeHomeTaskReference; session?: JudgeExecutionSession },
) {
  const submission = await tx.submission.findUnique({
    where: { id: input.submissionId },
    include: {
      CurrentJudgeRun: {
        include: { CurrentAttempt: true },
      },
    },
  })
  const run = submission?.CurrentJudgeRun
  const attempt = run?.CurrentAttempt
  if (!submission || !run || !attempt) return false
  if (input.judgeAttemptId && attempt.id !== input.judgeAttemptId) return false
  if (input.judgeId && attempt.judgeId !== input.judgeId) return false
  if (!ACTIVE_ATTEMPT_STATES.includes(attempt.state)) return false
  if (input.session && !await ownsClaim(tx, attempt, input.session)) return false
  if (input.session && !await executionResultOwned(tx, {
    problemId: submission.problemInternalId!, judgeId: input.judgeId || '',
    storedHome: attempt.homeIdentity, resultHome: input.home, session: input.session,
  })) return false

  const now = new Date()
  assertJudgeAttemptTransition(attempt.state, 'INFRA_ERROR')
  await tx.judgeAttempt.update({
    where: { id: attempt.id },
    data: {
      state: 'INFRA_ERROR',
      result: 'judge_failed',
      errorMessage: input.reason,
      leaseUntil: null,
      finalizedAt: now,
    },
  })
  const nextAttempt = await tx.judgeAttempt.create({
    data: {
      judgeRunId: run.id,
      attemptNumber: attempt.attemptNumber + 1,
      state: 'QUEUED',
      fencingToken: crypto.randomUUID(),
      retryOfAttemptId: attempt.id,
    },
  })
  await tx.judgeRun.update({
    where: { id: run.id },
    data: { currentAttemptId: nextAttempt.id, errorMessage: null },
  })
  return true
}

/** Infrastructure retry creates a new immutable Attempt; it never reopens one. */
export async function retryOwnedJudgeAttempt(input: {
  submissionId: number
  judgeAttemptId?: number
  judgeId?: string
  home?: JudgeHomeTaskReference
  session?: JudgeExecutionSession
  reason: string
}) {
  return prisma.$transaction(tx => retryAttemptTransaction(tx, input))
}

export async function recoverStaleJudgeAttempts(input: {
  judgeId?: string
  leaseBefore?: Date
  reason: string
}) {
  const attempts = await prisma.judgeAttempt.findMany({
    where: {
      state: { in: ACTIVE_ATTEMPT_STATES },
      ...(input.judgeId ? { judgeId: input.judgeId } : {}),
      ...(input.leaseBefore ? { leaseUntil: { lt: input.leaseBefore } } : {}),
    },
    select: {
      id: true,
      judgeId: true,
      JudgeRun: { select: { submissionId: true, currentAttemptId: true } },
    },
  })
  let recoveredCount = 0
  for (const attempt of attempts) {
    if (attempt.JudgeRun.currentAttemptId !== attempt.id) continue
    const recovered = await retryOwnedJudgeAttempt({
      submissionId: attempt.JudgeRun.submissionId,
      judgeAttemptId: attempt.id,
      judgeId: attempt.judgeId || undefined,
      reason: input.reason,
    })
    if (recovered) recoveredCount++
  }
  return recoveredCount
}

async function queueRejudgeRun(
  tx: Prisma.TransactionClient,
  submissionId: number,
  input: {
    requestedBy: string; rejudgeBatchId?: number | null; contestId?: number | null
    currentActivityData?: boolean
    reservePrivateRun?: (tx: Prisma.TransactionClient, runNumber: number) => Promise<void>
  },
) {
  await tx.$queryRaw`SELECT id FROM "Submission" WHERE id = ${submissionId} FOR UPDATE`
  const submission = await tx.submission.findUnique({
    where: { id: submissionId },
    include: { CurrentJudgeRun: true },
  })
  if (!submission || !submission.problemInternalId) return false
  if (
    submission.submitScope === 'contest'
    && (!input.contestId || submission.canonicalContestId !== input.contestId)
  ) return false
  if (submission.CurrentJudgeRun && ['QUEUED', 'RUNNING'].includes(submission.CurrentJudgeRun.status)) return false
  const privatePractice = submission.workspaceScope === 'personal' && submission.submitScope === 'problem' && !submission.isGlobalVisible
  if (privatePractice && (!input.reservePrivateRun || String(submission.userId) !== input.requestedBy)) return false

  // 重评只继承原评测的 IO；不能从更新后的题库配置推导历史文件名。
  const originalRun = submission.CurrentJudgeRun
  const originalIo = originalRun || submission
  if (originalIo.ioAdapterVersion < 1 && !originalRun?.judgeConfigSnapshot) {
    throw new Error('历史评测缺少输入输出配置快照，不能安全重新评测')
  }
  const preservedIo = resolveSubmissionIoSnapshot(originalIo, yaml.load(originalRun?.judgeConfigSnapshot || '{}'))

  const latest = await tx.judgeRun.aggregate({ where: { submissionId }, _max: { runNumber: true } })
  const acquired = await acquireSubmissionData(tx, submission, input.currentActivityData)
  const run = await tx.judgeRun.create({
    data: {
      submissionId,
      runNumber: (latest._max.runNumber || 0) + 1,
      runType: 'REJUDGE',
      status: 'QUEUED',
      testSetSlot: acquired.slot.slot,
      testSetFencingToken: acquired.slot.fencingToken,
      testSetGraphHash: acquired.slot.graphHash,
      testSetManifestHash: acquired.slot.datasetManifestHash,
      testSetReaderId: acquired.reader?.id ?? null,
      judgeConfigHash: acquired.slot.judgeConfigHash,
      judgeConfigSnapshot: acquired.slot.judgeConfig,
      inputFilename: preservedIo.inputFile,
      outputFilename: preservedIo.outputFile,
      ioAdapterVersion: 1,
      rejudgeBatchId: input.rejudgeBatchId || null,
      requestedBy: input.requestedBy,
    },
  })
  if (privatePractice) await input.reservePrivateRun!(tx, run.runNumber)
  const attempt = await tx.judgeAttempt.create({
    data: {
      judgeRunId: run.id,
      attemptNumber: 1,
      state: 'QUEUED',
      fencingToken: crypto.randomUUID(),
    },
  })
  await tx.judgeRun.update({ where: { id: run.id }, data: { currentAttemptId: attempt.id } })
  await tx.submission.update({
    where: { id: submissionId },
    data: { currentJudgeRunId: run.id },
  })
  return true
}

export async function rejudgeSubmissionWithRun(submissionId: number, requestedBy: string, reservePrivateRun?: (tx: Prisma.TransactionClient, runNumber: number) => Promise<void>) {
  return prisma.$transaction(tx => queueRejudgeRun(tx, submissionId, { requestedBy, reservePrivateRun }))
}

/** 全量重测记录选用当前数据的策略，比赛批次仍保持原有原子性。 */
export async function createRejudgeBatch(input: RejudgeRequest) {
  const allLocal = input.scopeType === 'all_local' && !input.contestId
  const data = {
    contestId: input.contestId || null,
    scopeType: input.scopeType,
    scopePayload: input.scopePayload ?? undefined,
    status: 'QUEUING' as const,
    requestedBy: input.requestedBy,
    matchedCount: input.submissionIds.length,
    startedAt: new Date(),
  }

  async function enqueue(tx: Prisma.TransactionClient, batchId: number, ids: number[]) {
    let count = 0
    for (const submissionId of ids) {
      if (await queueRejudgeRun(tx, submissionId, {
        requestedBy: input.requestedBy,
        rejudgeBatchId: batchId,
        contestId: input.contestId,
        currentActivityData: allLocal,
      })) count++
    }
    return count
  }

  const finish = async (tx: Prisma.TransactionClient, id: number, queuedCount: number) => {
    const skippedCount = input.submissionIds.length - queuedCount
    const batch = await tx.rejudgeBatch.update({
      where: { id },
      data: { status: 'COMPLETED', queuedCount, skippedCount, completedAt: new Date() },
    })
    return { batch, queuedCount, skippedCount }
  }

  // 全库提交数量较大，分段提交，避免持有全库题目锁或超过交互事务超时。
  const pageSize = 24
  if (allLocal && input.submissionIds.length > pageSize) {
    const batch = await prisma.rejudgeBatch.create({ data })
    let queued = 0
    try {
      for (let offset = 0; offset < input.submissionIds.length; offset += pageSize) {
        const ids = input.submissionIds.slice(offset, offset + pageSize)
        queued += await prisma.$transaction(async tx => {
          const count = await enqueue(tx, batch.id, ids)
          await tx.rejudgeBatch.update({
            where: { id: batch.id },
            data: { queuedCount: { increment: count }, skippedCount: { increment: ids.length - count } },
          })
          return count
        }, { timeout: 30_000 })
      }
      return await finish(prisma, batch.id, queued)
    } catch (error) {
      await prisma.rejudgeBatch.updateMany({
        where: { id: batch.id, status: 'QUEUING' },
        data: { status: 'FAILED', errorMessage: '批量重测中断，已入队的记录仍会继续评测', completedAt: new Date() },
      })
      throw error
    }
  }
  return prisma.$transaction(async tx => {
    if (input.contestId && input.submissionIds.length > 0) {
      await ensureContestRejudgeBarrierTx(tx, input.contestId)
    }
    const batch = await tx.rejudgeBatch.create({ data })
    return finish(tx, batch.id, await enqueue(tx, batch.id, input.submissionIds))
  }, { timeout: 30_000 })
}
