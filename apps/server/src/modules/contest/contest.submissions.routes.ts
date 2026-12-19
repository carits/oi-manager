/**
 * Contest Submission Routes
 * 训练提交和评测记录路由
 */

import { Router } from 'express'
import { ContestContracts, SubmissionContracts } from '@oi-manager/contracts'
import yaml from 'js-yaml'
import { authenticate, getAccountRole, getResourceScope, isAdmin, isPersonalContext } from '../../middleware/auth'
import { logger } from '../../lib/logger'
import { paginatedResponse } from '../../lib/pagination'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData } from '../../lib/api-contract'
import type { AuthRequest } from '../../middleware/auth'
import {
  canAccessContest,
  canManageContest,
  parseContestId,
  requireContestStarted,
} from './contest.helpers'
import {
  IdempotencyConflictError,
  readIdempotencyKey,
  requestFingerprint,
  runIdempotent,
} from '../../lib/idempotency'
import { createQueuedContestSubmission } from './contest.submission.service'
import { ContestRejudgeBarrierError } from './contest-command.service'
import { getContestRuntimeStatus, shouldHideContestProblemSource } from './contest.visibility'
import { createRejudgeBatch } from '../judge/application/judge-run.service'
import { normalizeSubmissionIo, resolveNewContestSubmissionIo, SubmissionIoError } from '../judge/domain/submission-io'
import { getContestSubmissionIo, ContestSubmissionIoUnavailableError } from './contest-submission-io'
import {
  getSubmissionDetail,
  SubmissionQueryError,
  type SubmissionQueryContext,
} from '../submission/application/submission-query.service'
import { findContestForProblemAccess } from './application/contest-problem-query.service'
import {
  buildRejudgeTarget,
  listRejudgeCandidates,
  listContestSubmissionUsers,
  loadContestProblemForSubmission,
  previewRejudgeTarget,
  queryContestSubmissions,
} from './application/contest-submission-query.service'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../problem/problem-data-readiness.service'
import { assertJudgeLanguage } from '../judge/application/judge-language.service'

export const contestSubmissionsRouter = Router()

/**
 * POST /api/contests/:id/submit
 * 提交代码
 */
contestSubmissionsRouter.post('/contests/:id/submit', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const userId = req.user!.userId
    const { contestProblemId, language, code, submitMethod, inputFilename, outputFilename } = req.body

    if (!contestProblemId || !language || !code) {
      return res.status(400).json({ success: false, message: '缺少必要参数' })
    }

    // Legacy robot/myAccount payloads remain accepted, but always run locally.
    const method = 'local'
    const idempotencyKey = readIdempotencyKey(req)
    const contest = await findContestForProblemAccess(id, true)
    if (!contest) {
      return res.status(404).json({ success: false, message: '训练不存在' })
    }

    if (!await canAccessContest(userId, contest)) {
      return res.status(403).json({ success: false, message: '无权限' })
    }

    // Check contest is ongoing
    const now = new Date()
    if (now < contest.startTime || now > contest.endTime) {
      return res.status(400).json({ success: false, message: '训练未在进行中' })
    }

    // Verify problem belongs to this contest
    const contestProblem = await loadContestProblemForSubmission(id, contestProblemId)
    if (!contestProblem) {
      return res.status(404).json({ success: false, message: '题目不存在' })
    }

    const platform = contestProblem.Problem.platform
    const judgeConfig = contestProblem.judgeConfig || contestProblem.Problem.judgeConfig
    // Contest submissions consume the same data-readiness decision as
    // practice and training, but with the concrete contest identity.  This
    // prevents a stale page or a legacy file count from bypassing the
    // captured test-set/Reader checks.
    const dataGate = evaluateProblemDataSubmission(await getProblemDataStatus(req.user!, contestProblem.Problem.id, { usage: 'contest', activityId: contest.id }))
    if (!dataGate.ok) {
      const waiting = dataGate.transient
      return res.status(409).json({
        success: false,
        code: waiting ? 'CONTEST_DATA_UNAVAILABLE' : 'CONTEST_DATA_NOT_READY',
        message: dataGate.message || '该题的比赛评测数据尚未准备完成，请联系比赛管理员',
        data: { problemId: contestProblem.Problem.id, reasonCodes: dataGate.reasonCodes },
      })
    }

    // A contest consumes the slot captured when it was fixed.  Language
    // capability must use that same slot; checking STABLE unconditionally
    // would reject a valid contest pinned to an EVOLVING dataset.
    const languageGate = await assertJudgeLanguage(
      contestProblem.Problem.id,
      contestProblem.allowedLanguages ?? contestProblem.Problem.allowedLanguages,
      language,
      contestProblem.testSetSlot === 'EVOLVING' ? 'EVOLVING' : 'STABLE',
      judgeConfig,
    )
    if (!languageGate.ok) return res.status(422).json({ success: false, code: languageGate.code, message: languageGate.message })

    let submissionIo
    try {
      const config = yaml.load(judgeConfig || '{}') as any
      submissionIo = normalizeSubmissionIo({ inputFilename, outputFilename, problemType: config?.type })
    } catch (error) {
      if (error instanceof SubmissionIoError) {
        return res.status(422).json({ success: false, code: error.code, message: error.message })
      }
      throw error
    }
    const fingerprint = requestFingerprint({ contestProblemId, language, code, submitMethod: method, ...submissionIo })

    let submissionResult
    try {
      submissionResult = await runIdempotent(
        `contest-submit:${userId}:${id}`,
        idempotencyKey,
        fingerprint,
        async () => {
          const configured = await getContestSubmissionIo(contest.format, Number(contestProblem.id))
          const config = yaml.load(judgeConfig || '{}') as any
          const io = resolveNewContestSubmissionIo(contest.format, configured || { inputFilename: null, outputFilename: null }, { inputFilename, outputFilename }, config?.type)
          return createQueuedContestSubmission({ userId, contest, contestProblem, language, code, submitMethod: method, ...io })
        },
      )
    } catch (error) {
      if (error instanceof SubmissionIoError || error instanceof ContestSubmissionIoUnavailableError) {
        return res.status(error instanceof SubmissionIoError ? 422 : error.statusCode).json({ success: false, code: error.code, message: error.message })
      }
      if (error instanceof IdempotencyConflictError) {
        return res.status(409).json({
          success: false,
          code: 'IDEMPOTENCY_CONFLICT',
          message: error.message,
        })
      }
      throw error
    }
    const submission = submissionResult.value
    if (submissionResult.replayed) {
      return res.json({
        success: true,
        data: { submissionId: submission.id, replayed: true },
        message: '已返回同一次提交的结果',
      })
    }

    const problemId = contestProblem.Problem.problemId

    logger.info('local_contest_submission_queued', {
      action: 'contest_submit',
      metadata: { submissionId: submission.id, contestId: contest.canonicalContestId, sourcePlatform: platform, problemId },
    })
    res.json({ success: true, data: { submissionId: submission.id }, message: '已加入本地评测队列' })
}, '提交失败'))

/**
 * GET /api/contests/:id/submissions
 * 获取训练评测记录
 */
contestSubmissionsRouter.get('/contests/:id/submissions', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const userId = req.user!.userId
    const query = parseContractQuery(ContestContracts.submissions, req.query)
    const {
      userId: filterUserId,
      problemId: filterProblemId,
      username: filterUsername,
      result: filterResult,
      language: filterLanguage,
      page: pageNum,
      pageSize: pageSizeNum,
    } = query
    const skip = (pageNum - 1) * pageSizeNum

    const contest = await findContestForProblemAccess(id)
    if (!contest) {
      return res.status(404).json({ success: false, message: '训练不存在' })
    }

    if (!await canAccessContest(userId, contest)) {
      return res.status(403).json({ success: false, message: '无权限' })
    }

    const notStarted = await requireContestStarted(contest, userId)
    if (notStarted) {
      return res.status(403).json({ success: false, message: notStarted })
    }

    const isAdminUser = await canManageContest(userId, contest)
    // OI 赛制：赛中非管理员隐藏评测结果，同时忽略按评测结果筛选，防止反推真实评测结果
    const computedStatus = getContestRuntimeStatus(contest)
    const hideOiResults = contest.format === 'oi' && computedStatus !== 'finished' && !isAdminUser
    const queried = await queryContestSubmissions({
      contest,
      requesterId: userId,
      isAdmin: isAdminUser,
      filters: {
        userId: filterUserId ? Number(filterUserId) : undefined, problemId: filterProblemId || undefined, username: filterUsername,
        result: hideOiResults ? undefined : filterResult, language: filterLanguage,
      },
      pagination: { skip, pageSize: pageSizeNum },
    })
    if (queried.empty) {
      return res.json({ success: true, data: { submissions: [], page: pageNum, totalPages: 0, total: 0 } })
    }
    const { submissions, total, contestProblems, users, memberships } = queried
    // New submissions store Problem.problemId while a small amount of legacy data
    // stores Problem.id. Resolve both to the stable ContestProblem row.
    const contestProblemByProblemId = new Map<string, typeof contestProblems[number]>()
    for (const contestProblem of contestProblems) {
      if (contestProblem.Problem?.problemId) contestProblemByProblemId.set(contestProblem.Problem.problemId, contestProblem)
      if (contestProblem.problemId) contestProblemByProblemId.set(String(contestProblem.problemId), contestProblem)
    }

    const avatarMap = new Map(users.map(user => [user.id, user.avatar]))
    const usernameMap = new Map<number, string>(users.map(u => [u.id, u.username] as [number, string]))
    const nameMap = new Map<number, string>(memberships.map((membership) => [
      membership.userId,
      (membership.memberRole === 'teacher' || membership.memberRole === 'school_principal' || membership.memberRole === 'organization_admin'
        ? membership.TeacherProfile?.name
        : membership.StudentProfile?.name) || usernameMap.get(membership.userId) || '未知'
    ] as [number, string]))

    const hideProblemIdentity = shouldHideContestProblemSource(contest, isAdminUser)
    // Contest/contest remote IDs are operational identifiers. Only managers may see them.
    const hideRemoteSubmissionId = !isAdminUser

    const paginated = paginatedResponse(
      submissions.map(s => {
        const contestProblem = contestProblemByProblemId.get(s.problemId)
        return ({
        id: s.id,
        userId: s.userId,
        userName: nameMap.get(s.userId) || '未知',
        username: usernameMap.get(s.userId) || '未知',
        avatar: avatarMap.get(s.userId) || null,
        problemSourceHidden: hideProblemIdentity,
        problemAlias: contestProblem?.alias || s.problemId,
        problemOrderIndex: contestProblem?.orderIndex ?? 0,
        contestProblemId: s.canonicalContestProblemId || contestProblem?.id || null,
        ...(hideProblemIdentity ? {} : { oj: s.oj }),
        language: s.language,
        result: hideOiResults ? 'submitted' : s.result,
        score: hideOiResults ? null : s.score,
        timeUsed: hideOiResults ? null : s.timeUsed,
        memoryUsed: hideOiResults ? null : s.memoryUsed,
        codeLength: s.codeLength,
        ojRemoteId: hideRemoteSubmissionId ? null : s.ojRemoteId,
        createdAt: s.createdAt.toISOString(),
      })}),
      total,
      pageNum,
      pageSizeNum
    )

    return sendContractData(res, ContestContracts.submissions, {
      submissions: paginated.data,
      page: paginated.page,
      totalPages: paginated.totalPages,
      total: paginated.total,
    })
}, '查询失败'))

/**
 * GET /api/contests/:id/submissions/:submissionId
 * 获取提交详情（返回格式与题库提交详情一致）
 */
contestSubmissionsRouter.get('/contests/:id/submissions/:submissionId', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const submissionId = Number(req.params.submissionId)
    const user = req.user!
    const context: SubmissionQueryContext = {
      userId: user.userId,
      organizationRole: user.organizationRole || null,
      workspaceScope: getResourceScope(user),
      organizationId: user.organizationId || null,
      isGlobalAdmin: isAdmin(getAccountRole(user)!),
      isPersonal: isPersonalContext(user),
    }

    try {
      const detail = await getSubmissionDetail(context, submissionId, { kind: 'contest', id })
      return sendContractData(res, SubmissionContracts.detail, detail)
    } catch (error) {
      if (error instanceof SubmissionQueryError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
        })
      }
      throw error
    }
}, '查询失败'))

/**
 * GET /api/contests/:id/submission-users
 */
contestSubmissionsRouter.get('/contests/:id/submission-users', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const contest = await findContestForProblemAccess(id)
    if (!contest || !await canManageContest(req.user!.userId, contest)) return res.status(403).json({ success: false, message: '无权限' })
    const users = await listContestSubmissionUsers(id)
    return sendContractData(res, ContestContracts.submissionUsers, { users: users.map(user => ({ ...user, displayName: user.username })) })
}, '查询用户失败'))

/**
 * GET /api/contests/:id/rejudge/preview
 */
contestSubmissionsRouter.get('/contests/:id/rejudge/preview', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const contest = await findContestForProblemAccess(id)
    if (!contest || !await canManageContest(req.user!.userId, contest)) return res.status(403).json({ success: false, message: '无权限' })
    const query = parseContractQuery(ContestContracts.rejudgePreview, req.query)
    const scopeType = query.scopeType
    const where = await buildRejudgeTarget({
      contest,
      scopeType,
      contestProblemId: query.contestProblemId ? Number(query.contestProblemId) : undefined,
      userId: query.userId ? Number(query.userId) : undefined,
    })
    if (!where) return res.status(404).json({ success: false, message: '题目不属于当前比赛' })
    const { matchedCount, inProgressCount } = await previewRejudgeTarget(where)
    return sendContractData(res, ContestContracts.rejudgePreview, { matchedCount, inProgressCount })
}, '预览失败'))

/**
 * POST /api/contests/:id/rejudge
 * 重新评测指定训练的所有本地评测提交。
 */
contestSubmissionsRouter.post('/contests/:id/rejudge', authenticate, asyncHandler(async (req: AuthRequest, res) => {
    const id = parseContestId(req.params.id)
    const userId = req.user!.userId

    const contest = await findContestForProblemAccess(id)
    if (!contest) {
      return res.status(404).json({ success: false, message: '训练不存在' })
    }

    if (!await canManageContest(userId, contest)) {
      return res.status(403).json({ success: false, message: '仅比赛管理员可执行重新评测' })
    }

    const { scope } = parseContractBody(ContestContracts.rejudge, req.body)
    const scopeType = scope.type
    const baseWhere = await buildRejudgeTarget({
      contest,
      scopeType,
      contestProblemId: scope.type === 'all' ? undefined : Number(scope.contestProblemId),
      userId: scope.type === 'user_problem' ? Number(scope.userId) : undefined,
    })
    if (!baseWhere) return res.status(404).json({ success: false, message: '题目不属于当前比赛' })
    // Snapshot the target IDs before mutating them. Running the count and update
    // in Promise.all lets the count observe rows just changed to queuing by this
    // same request, producing impossible summaries such as reset=3, skipped=3.
    const candidates = await listRejudgeCandidates(baseWhere)
    let batchResult
    try {
      batchResult = await createRejudgeBatch({
        submissionIds: candidates.map(item => item.id),
        requestedBy: String(userId),
        contestId: contest.canonicalContestId,
        scopeType,
        scopePayload: scope,
      })
    } catch (error) {
      if (error instanceof ContestRejudgeBarrierError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
        })
      }
      throw error
    }
    const count = batchResult.queuedCount
    const skippedCount = batchResult.skippedCount

    logger.info('contest_rejudge', {
      action: 'contest_rejudge',
      metadata: { contestId: contest.canonicalContestId, batchId: batchResult.batch.id, scope: scopeType, resetCount: count, skippedCount },
    })

    return sendContractData(res, ContestContracts.rejudge, {
      batchId: batchResult.batch.id,
      scope: scopeType,
      resetCount: count,
      skippedCount,
      message: '已重置 ' + count + ' 条提交，' + skippedCount + ' 条正在评测中的提交已跳过',
    })
}, '重新评测失败'))
