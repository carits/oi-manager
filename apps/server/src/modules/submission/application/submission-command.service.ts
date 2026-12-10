import { canUseProblem, canUseProblemAsync, findAccessibleProblem } from '../../problem/problem.access'
import { prisma } from '../../../prisma'
import yaml from 'js-yaml'
import { logger } from '../../../lib/logger'
import {
  IdempotencyConflictError,
  requestFingerprint,
  runIdempotent,
} from '../../../lib/idempotency'
import { reservePrivatePracticeCredits } from './private-practice-budget'
import { EvaluationBudgetError } from '../../problem/problem.evaluation-budget.service'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../../problem/problem-data-readiness.service'
import {
  createQueuedSubmissionWithRun,
  rejudgeSubmissionWithRun,
} from '../../judge/application/judge-run.service'
import { normalizeSubmissionIo, requireStandardSubmissionIo, SubmissionIoError } from '../../judge/domain/submission-io'
import { assertJudgeLanguage } from '../../judge/application/judge-language.service'

export interface SubmissionCommandContext {
  userId: number
  organizationRole?: 'student' | 'teacher' | 'school_principal' | 'organization_admin' | null
  workspaceScope: string
  organizationId?: number | null
  isGlobalAdmin: boolean
  authUser: any
}

export class SubmissionCommandError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'SubmissionCommandError'
  }
}

export interface LocalSubmissionInput {
  problemInternalId?: unknown
  language?: unknown
  code?: unknown
  submitMethod?: unknown
  inputFilename?: unknown
  outputFilename?: unknown
  idempotencyKey?: string | null
}

export async function submitLocalCode(context: SubmissionCommandContext, input: LocalSubmissionInput) {
  const identity = input.problemInternalId
  const internalId = Number(identity)
  const language = typeof input.language === 'string' ? input.language : ''
  const code = typeof input.code === 'string' ? input.code : ''
  if (typeof identity !== 'string' || !/^[1-9]\d*$/.test(identity) || !Number.isSafeInteger(internalId) || internalId > 2147483647 || !language || !code.trim()) {
    throw new SubmissionCommandError(400, 'INVALID_SUBMISSION', '缺少必要参数')
  }
  if (context.organizationRole === 'student' && context.workspaceScope !== 'personal') {
    throw new SubmissionCommandError(403, 'TEACHER_ONLY', '校园学生请从作业或比赛提交')
  }

  const problem = await findAccessibleProblem(context.authUser, internalId, 'use')
  if (!problem) throw new SubmissionCommandError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  // Submission is a read/authorize operation.  It must never create or
  // materialize a test-set slot as a side effect of a student's click.  Slot
  // creation belongs to the explicit problem-data import/configuration flow;
  // the shared status gate is the only source of truth here.
  const stable = await prisma.problemTestSetSlot.findUnique({
    where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } },
  })
  const dataGate = evaluateProblemDataSubmission(await getProblemDataStatus(context.authUser, problem.id, 'practice'))
  if (!dataGate.ok) {
    throw new SubmissionCommandError(
      dataGate.transient ? 409 : 422,
      dataGate.transient ? 'TEST_SET_UPDATE_PENDING' : 'LOCAL_JUDGE_NOT_CONFIGURED',
      dataGate.transient ? '评测数据正在安全更新，请稍后再提交' : dataGate.message,
    )
  }
  if (!stable) throw new SubmissionCommandError(409, 'TEST_SET_STABLE_REQUIRED', '题目尚无可用的 Stable 测试数据')
  const languageGate = await assertJudgeLanguage(problem.id, problem.allowedLanguages, language, 'STABLE', stable.judgeConfig)
  if (!languageGate.ok) throw new SubmissionCommandError(422, languageGate.code, languageGate.message)

  let submissionIo
  try {
    const config = yaml.load(stable.judgeConfig || problem.judgeConfig || '{}') as any
    submissionIo = normalizeSubmissionIo({
      inputFilename: input.inputFilename,
      outputFilename: input.outputFilename,
      problemType: config?.type,
    })
  } catch (error) {
    if (error instanceof SubmissionIoError) {
      throw new SubmissionCommandError(422, error.code, error.message)
    }
    throw error
  }

  const fingerprint = requestFingerprint({ problemInternalId: problem.id, workspaceScope: context.workspaceScope, organizationId: context.organizationId ?? null, language, code, submitMethod: 'local', ...submissionIo })
  let submissionResult
  try {
    submissionResult = await runIdempotent(
      `problem-submit:${context.userId}`,
      input.idempotencyKey || null,
      fingerprint,
      async () => {
        requireStandardSubmissionIo(submissionIo)
        return createQueuedSubmissionWithRun({
        userId: context.userId,
        workspaceScope: context.workspaceScope,
        organizationId: context.organizationId || null,
        oj: problem.platform,
        problemId: problem.problemId,
        problemInternalId: String(problem.id),
        language,
        code,
        codeLength: Buffer.byteLength(code, 'utf8'),
        submitMethod: 'local',
        submitScope: 'problem',
        isGlobalVisible: problem.libraryScope !== 'personal',
        testSetSlot: 'STABLE',
        testSetFencingToken: stable.fencingToken,
        testSetGraphHash: stable.graphHash,
        judgeConfigHash: stable.judgeConfigHash,
        ...submissionIo,
        }, {
          requestedBy: String(context.userId),
          afterSubmissionCreated: async (tx, created) => {
            const current = await tx.problem.findUnique({ where: { id: internalId } })
            if (!current || !await canUseProblemAsync(context.authUser, current, tx) || current.transferWriteFence) {
              throw new SubmissionCommandError(409, 'PROBLEM_NO_LONGER_AVAILABLE', '题目已变更，请重新打开题目')
            }
            const queued = await tx.submission.findUniqueOrThrow({ where: { id: created.id }, select: { testSetFencingToken: true, testSetGraphHash: true } })
            if (queued.testSetFencingToken !== stable.fencingToken || queued.testSetGraphHash !== stable.graphHash) {
              throw new SubmissionCommandError(409, 'TEST_SET_CHANGED', '评测版本已更新，请重新提交')
            }
            if (current.libraryScope === 'personal') await reservePrivatePracticeCredits(tx, created, current)
          },
        })
      },
    )
  } catch (error) {
    if (error instanceof EvaluationBudgetError) throw new SubmissionCommandError(error.statusCode, error.code, error.message)
    if (error instanceof SubmissionIoError) {
      throw new SubmissionCommandError(422, error.code, error.message)
    }
    if (error instanceof IdempotencyConflictError) {
      throw new SubmissionCommandError(409, 'IDEMPOTENCY_CONFLICT', error.message)
    }
    throw error
  }

  const submission = submissionResult.value
  if (problem.platform === 'carits' && !submission.ojRemoteId) {
    await prisma.submission.update({ where: { id: submission.id }, data: { ojRemoteId: String(submission.id) } })
  }
  logger.info('local_submission_queued', {
    action: 'submit',
    metadata: { submissionId: submission.id, userId: context.userId, sourcePlatform: problem.platform, problemId: problem.problemId },
  })
  return { submissionId: submission.id, replayed: submissionResult.replayed }
}

export async function rejudgeLocalCode(context: SubmissionCommandContext, submissionId: number) {
  if (!Number.isInteger(submissionId) || submissionId <= 0) {
    throw new SubmissionCommandError(400, 'INVALID_SUBMISSION_ID', '缺少 submissionId')
  }
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { userId: true, isGlobalVisible: true, workspaceScope: true, organizationId: true, submitMethod: true, problemInternalId: true, submitScope: true },
  })
  if (
    !submission
    || submission.workspaceScope !== context.workspaceScope
    || (context.workspaceScope === 'campus' && submission.organizationId !== context.organizationId)
    || (!context.isGlobalAdmin && submission.userId !== context.userId)
  ) {
    throw new SubmissionCommandError(404, 'SUBMISSION_NOT_FOUND', '提交记录不存在')
  }
  if (!submission.problemInternalId) return { success: false, message: '提交缺少题目内部 ID' }
  if (submission.submitScope === 'contest') {
    throw new SubmissionCommandError(409, 'CONTEST_REJUDGE_REQUIRES_MANAGER', '比赛提交必须由比赛管理员统一重新评测')
  }
  const privatePractice = submission.workspaceScope === 'personal' && submission.submitScope === 'problem' && !submission.isGlobalVisible
  if (privatePractice && submission.userId !== context.userId) throw new SubmissionCommandError(404, 'SUBMISSION_NOT_FOUND', '提交记录不存在')
  let queued
  try {
    queued = await rejudgeSubmissionWithRun(submissionId, String(context.userId), privatePractice ? async (tx, runNumber) => {
      const problem = await tx.problem.findUnique({ where: { id: Number(submission.problemInternalId) } })
      if (!problem || problem.libraryScope !== 'personal' || !canUseProblem(context.authUser, problem)) {
        throw new SubmissionCommandError(404, 'SUBMISSION_NOT_FOUND', '提交记录不存在')
      }
      await reservePrivatePracticeCredits(tx, { id: submissionId, userId: context.userId }, problem, runNumber)
    } : undefined)
  } catch (error) {
    if (error instanceof EvaluationBudgetError) throw new SubmissionCommandError(error.statusCode, error.code, error.message)
    throw error
  }
  if (!queued) return { success: false, message: '提交正在排队或评测中，未重复加入队列' }
  logger.info('rejudge_queued', { action: 'rejudge', metadata: { submissionId } })
  return { success: true, message: '已加入评测队列' }
}
