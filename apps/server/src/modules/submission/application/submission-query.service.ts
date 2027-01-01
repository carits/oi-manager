import { traceFilter, attemptFields, attemptTrace } from '../../judge/application/judge-trace.policy'
import { prisma } from '../../../prisma'
import yaml from 'js-yaml'
import { resolveJudgePresentationConfig } from '../../../lib/judge-mode'
import {
  canAccessContest,
  canManageContest,
  requireContestStarted,
} from '../../contest/contest.helpers'
import {
  getContestRuntimeStatus,
  shouldHideContestProblemSource,
} from '../../contest/contest.visibility'
import {
  CURRENT_JUDGE_RUN_SELECT,
  currentJudgeResultWhere,
  projectSubmissionJudgeResult,
} from '../../judge/application/judge-read-projection'
import { resolveSubmissionIoSnapshot, submissionIoDto } from '../../judge/domain/submission-io'
import { findContestForSubmission } from '../../contest/contest-query.facade'
import { organizationRoleFromRoleKeys } from '../../authorization/capabilities'
import {
  canAccessSession,
  canManageSession,
  loadSession,
} from '../../training-engine/training-engine.service'
import { requireAssignmentReadScope } from '../../assignment/assignment.policy'

export interface SubmissionQueryContext {
  userId: number
  organizationRole?: 'student' | 'teacher' | 'school_principal' | 'organization_admin' | null
  workspaceScope: string
  organizationId?: number | null
  isGlobalAdmin: boolean
  isPersonal: boolean
}
export class SubmissionQueryError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message)
    this.name = 'SubmissionQueryError'
  }
}
export interface SubmissionListInput {
  username?: string
  oj?: string
  problemId?: string
  result?: string
  language?: string
  page?: string
  pageSize?: string
  traceNode?: string
  traceIp?: string
  traceSubmission?: string
}

function notFound() {
  return new SubmissionQueryError(404, 'SUBMISSION_NOT_FOUND', '提交记录不存在')
}

export async function listSubmissions(context: SubmissionQueryContext, input: SubmissionListInput, adminTrace = false) {
  const page = Math.max(Number.parseInt(input.page || '1', 10) || 1, 1)
  const pageSize = Math.min(Math.max(Number.parseInt(input.pageSize || '20', 10) || 20, 1), 100)
  const where: any = context.isGlobalAdmin
    ? {}
    : {
        isGlobalVisible: true,
        workspaceScope: context.workspaceScope,
        organizationId: context.workspaceScope === 'campus' ? context.organizationId || -1 : null,
      }

  // Internal Judge-backed workflows (for example solution/editorial verification)
  // deliberately reuse Submission/JudgeRun for execution, but are not user
  // submissions. Keep them out of the ordinary submission ledger for every
  // role, including global administrators; their owning domain exposes a
  // dedicated, audited review surface instead.
  where.submitScope = { not: 'solution_verification' }
  // 私人练习由本人在个人空间读取；管理角色同样遵循这一边界。
  const privatePractice = { workspaceScope: 'personal', submitScope: 'problem', isGlobalVisible: false }
  if (context.isPersonal && !context.isGlobalAdmin) {
    delete where.isGlobalVisible
    where.OR = [{ isGlobalVisible: true }, { ...privatePractice, userId: context.userId }]
  }
  if (context.isGlobalAdmin) {
    where.OR = [{ NOT: privatePractice }, ...(context.isPersonal ? [{ userId: context.userId }] : [])]
  }

  if (!context.isGlobalAdmin && (context.isPersonal || context.organizationRole === 'student')) {
    where.userId = context.userId
  } else if (!context.isGlobalAdmin && (context.organizationRole === 'teacher' || context.organizationRole === 'school_principal' || context.organizationRole === 'organization_admin')) {
    if (!context.organizationId) {
      return { submissions: [], page, totalPages: 0, total: 0, scope: context.workspaceScope }
    }
    const members = await prisma.organizationMembership.findMany({
      where: { organizationId: context.organizationId, status: 'active' },
      select: { userId: true },
    })
    where.userId = { in: members.map(member => member.userId) }
  }

  const tracing = adminTrace && context.isGlobalAdmin
  const node = tracing && typeof input.traceNode === 'string' ? input.traceNode.trim() : ''
  const ip = tracing && typeof input.traceIp === 'string' ? input.traceIp.trim() : ''
  const matching = traceFilter(node, ip)
  if (tracing) where.OR = [{ NOT: privatePractice }]
  if (tracing && input.traceSubmission) {
    const id = Number(input.traceSubmission)
    where.id = Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : -1
  }
  if (node || ip) where.JudgeRuns = { some: { Attempts: { some: matching } } }
  if (input.username) where.User = { username: { contains: input.username } }
  if (input.oj) where.oj = input.oj
  if (input.problemId) where.problemId = { contains: input.problemId }
  if (input.result) where.AND = [...(where.AND || []), currentJudgeResultWhere(input.result)]
  if (input.language) where.language = input.language

  const [total, submissions] = await prisma.$transaction([
    prisma.submission.count({ where }),
    prisma.submission.findMany({
      where,
      include: {
        User: {
          select: {
            username: true,
            OrganizationMembership: {
              where: { status: 'active' },
              select: {
                organizationId: true,
                RoleAssignments: { select: { roleKey: true } },
              },
            },
          },
        },
        CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ])

  const machines = new Map<number, ReturnType<typeof attemptTrace> & { runNumber: number }>()
  if (tracing && submissions.length) {
    const attempts = await prisma.judgeAttempt.findMany({
      where: {
        ...matching,
        JudgeRun: { submissionId: { in: submissions.map(s => s.id) } },
        ...(node || ip ? {} : { CurrentForRun: { CurrentForSubmission: { isNot: null } } }),
      },
      select: { ...attemptFields, JudgeRun: { select: { submissionId: true, runNumber: true } } },
      orderBy: [{ claimedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    })
    for (const attempt of attempts) {
      const id = attempt.JudgeRun.submissionId
      const previous = machines.get(id)
      if (!previous || attempt.JudgeRun.runNumber > previous.runNumber) {
        machines.set(id, { ...attemptTrace(attempt), runNumber: attempt.JudgeRun.runNumber })
      }
    }
  }
  const internalIds = [...new Set(submissions.map(item => item.problemInternalId).filter((id): id is string => Boolean(id)).map(Number))]
  const problemVisibility = new Map<number, string>()
  if (internalIds.length) {
    const problems = await prisma.problem.findMany({
      where: { id: { in: internalIds } },
      select: { id: true, visibility: true },
    })
    for (const problem of problems) problemVisibility.set(problem.id, problem.visibility)
  }

  const lookup = new Map<string, number>()
  const byPlatform = new Map<string, Set<string>>()
  for (const submission of submissions) {
    if (submission.problemInternalId) continue
    const ids = byPlatform.get(submission.oj) || new Set<string>()
    ids.add(submission.problemId)
    byPlatform.set(submission.oj, ids)
  }
  for (const [platform, ids] of byPlatform) {
    const problems = await prisma.problem.findMany({
      where: { libraryScope: 'platform', platform, problemId: { in: [...ids] } },
      select: { id: true, problemId: true, visibility: true },
    })
    for (const problem of problems) {
      lookup.set(`${platform}:${problem.problemId}`, problem.id)
      problemVisibility.set(problem.id, problem.visibility)
    }
  }

  return {
    submissions: submissions.map(rawSubmission => {
      const submission = projectSubmissionJudgeResult(rawSubmission)
      const problemInternalId = submission.problemInternalId ? Number(submission.problemInternalId) : lookup.get('' + submission.oj + ':' + submission.problemId) || null
      const membership = submission.User.OrganizationMembership.find(item => item.organizationId === submission.organizationId)
      const organizationRole = membership
        ? organizationRoleFromRoleKeys(membership.RoleAssignments.map(item => item.roleKey))
        : null
      return {
        id: submission.id,
        ...(tracing ? { machine: machines.get(submission.id) ?? null } : {}),
        userId: submission.userId,
        userType: context.isPersonal
          ? 'user'
          : organizationRole === 'student'
            ? 'student'
            : organizationRole === 'teacher' || organizationRole === 'school_principal' || organizationRole === 'organization_admin'
              ? 'teacher'
              : 'user',
        username: submission.User.username,
        oj: submission.oj,
        problemId: submission.problemId,
        problemInternalId,
        problemVisibility: problemInternalId ? problemVisibility.get(problemInternalId) || null : null,
        result: submission.result,
        score: submission.score,
        timeUsed: submission.timeUsed,
        memoryUsed: submission.memoryUsed,
        codeLength: submission.codeLength,
        language: submission.language,
        ojRemoteId: submission.ojRemoteId,
        submittedAt: submission.createdAt.toISOString(),
        submitScope: submission.submitScope,
      }
    }),
    page,
    totalPages: Math.ceil(total / pageSize),
    total,
    scope: context.isGlobalAdmin ? 'all' : context.workspaceScope,
  }
}
export type SubmissionActivityRef =
  | { kind: 'contest'; id: number }
  | { kind: 'training'; id: number }
  | { kind: 'assignment'; id: number }

async function requireVisibleSubmission(
  context: SubmissionQueryContext,
  submissionId: number,
  expectedActivity?: SubmissionActivityRef,
) {
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0) throw notFound()
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      User: { select: { username: true, avatar: true } },
      OjAccount: { select: { username: true } },
      CanonicalContest: { select: { id: true } },
      CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT },
    },
  })
  if (!submission) throw notFound()
  if (submission.workspaceScope === 'personal' && submission.submitScope === 'problem' && !submission.isGlobalVisible
    && (submission.userId !== context.userId || !context.isPersonal)) throw notFound()

  let training: {
    id: number
    teamId: number | null
    organizationId: number | null
    createdBy: string | number
    format: string
    type: string
    status: string
    startTime: Date
    endTime: Date
    problemIdVisible: boolean
    scope: string
  } | null = null
  let hasContestManagerAccess = false
  const expectedContestId = expectedActivity?.kind === 'contest' ? expectedActivity.id : undefined
  const activityPublicId = expectedContestId ?? submission.CanonicalContest?.id ?? null
  if (expectedActivity?.kind === 'training' && submission.canonicalContestId) throw notFound()
  if (activityPublicId !== null) {
    const activity = await findContestForSubmission(activityPublicId)
    if (!activity) throw notFound()
    if (expectedContestId !== undefined && submission.canonicalContestId !== activity.canonical.id) {
      throw notFound()
    }
    training = activity.contest

    // Private contest history is authorized by the explicit contest participant record.
    // A former organization or team member does not regain directory access, but may still
    // read the exact contest submission the participant was authorized to create.
    hasContestManagerAccess = context.isGlobalAdmin || await canManageContest(context.userId, training)

    if (!hasContestManagerAccess) {
      if (!await canAccessContest(context.userId, training)) {
        throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看该提交记录')
      }
      const notStarted = await requireContestStarted({ ...training, createdBy: String(training.createdBy) }, context.userId)
      if (notStarted) {
        throw new SubmissionQueryError(403, 'TRAINING_NOT_STARTED', notStarted)
      }
      if (submission.userId !== context.userId) {
        throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看他人评测记录')
      }
    }
  }
  let trainingSession: Awaited<ReturnType<typeof loadSession>> | null = null
  let hasTrainingManagerAccess = false
  if (submission.trainingSessionId) {
    if (expectedActivity?.kind === 'contest') throw notFound()
    if (expectedActivity?.kind === 'training' && expectedActivity.id !== submission.trainingSessionId) throw notFound()
    trainingSession = await loadSession(submission.trainingSessionId)
    if (!trainingSession) throw notFound()
    hasTrainingManagerAccess = context.isGlobalAdmin || await canManageSession(context.userId, trainingSession)
    if (!hasTrainingManagerAccess) {
      if (!await canAccessSession(context.userId, trainingSession)) {
        throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看该训练评测记录')
      }
      if (submission.userId !== context.userId) {
        throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看他人评测记录')
      }
    }
  } else if (expectedActivity?.kind === 'training') {
    throw notFound()
  }
  let hasAssignmentManagerAccess = false
  const expectedAssignmentId = expectedActivity?.kind === 'assignment' ? expectedActivity.id : undefined
  if (expectedAssignmentId !== undefined) {
    const assignmentAccess = await requireAssignmentReadScope(context.userId, expectedAssignmentId)
    if (submission.assignmentId !== expectedAssignmentId) throw notFound()
    hasAssignmentManagerAccess = assignmentAccess.manager
    if (!hasAssignmentManagerAccess && submission.userId !== context.userId) {
      throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看他人评测记录')
    }
  }
  if (activityPublicId === null && !submission.trainingSessionId && expectedAssignmentId === undefined && !context.isGlobalAdmin) {
    if (
      submission.workspaceScope !== context.workspaceScope
      || (context.workspaceScope === 'campus' && submission.organizationId !== context.organizationId)
    ) throw notFound()
    if (context.isPersonal) {
      if (submission.userId !== context.userId) throw notFound()
    } else if (context.organizationRole === 'student' && submission.userId !== context.userId) {
      throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看该提交记录')
    } else if (context.organizationRole === 'teacher' || context.organizationRole === 'school_principal' || context.organizationRole === 'organization_admin') {
      if (!context.organizationId) throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看该提交记录')
      const membership = await prisma.organizationMembership.findFirst({
        where: { organizationId: context.organizationId, userId: submission.userId, status: 'active' },
        select: { id: true },
      })
      if (!membership) throw new SubmissionQueryError(403, 'SUBMISSION_FORBIDDEN', '无权查看该提交记录')
    }
  }
  return {
    submission,
    training,
    trainingSession,
    hasContestManagerAccess,
    hasTrainingManagerAccess,
    hasAssignmentManagerAccess,
  }
}

function parseJson(value: string | null) {
  if (!value) return null
  try { return JSON.parse(value) } catch { return null }
}

export async function getSubmissionDetail(
  context: SubmissionQueryContext,
  submissionId: number,
  expectedActivity?: SubmissionActivityRef,
) {
  const access = await requireVisibleSubmission(context, submissionId, expectedActivity)
  const submission = projectSubmissionJudgeResult(access.submission)
  let problemTitle: string | null = null
  let problemJudgeConfig: string | null = null
  let problemAlias: string | null = null
  let problemOrderIndex: number | null = null
  let trainingProblemId: number | null = submission.canonicalContestProblemId || null
  let contestFormat: string | null = null
  let sourcePlatform: string | null = submission.oj || null
  let sourceProblemId: string | null = submission.problemId || null

  if (submission.problemInternalId) {
    const problem = await prisma.problem.findUnique({
      where: { id: Number(submission.problemInternalId) },
      select: { title: true, platform: true, problemId: true, libraryScope: true, organizationId: true, judgeConfig: true },
    })
    if (
      problem?.libraryScope === 'school'
      && !context.isGlobalAdmin
      && (context.organizationRole === 'teacher' || context.organizationRole === 'school_principal' || context.organizationRole === 'organization_admin')
      && problem.organizationId !== context.organizationId
    ) throw notFound()
    problemTitle = problem?.title || null
    problemJudgeConfig = problem?.judgeConfig || null
    sourcePlatform = problem?.platform || sourcePlatform
    sourceProblemId = problem?.problemId || sourceProblemId
  }

  if (submission.assignmentProblemId) {
    const assignmentProblem = await prisma.assignmentProblem.findUnique({
      where: { id: submission.assignmentProblemId },
      select: {
        assignmentId: true,
        orderIndex: true,
        judgeConfigSnapshot: true,
        settings: true,
        Problem: { select: { platform: true, problemId: true, title: true } },
      },
    })
    if (assignmentProblem && (!submission.assignmentId || assignmentProblem.assignmentId === submission.assignmentId)) {
      const settings = assignmentProblem.settings && typeof assignmentProblem.settings === 'object' && !Array.isArray(assignmentProblem.settings)
        ? assignmentProblem.settings as Record<string, unknown>
        : null
      problemTitle = typeof settings?.titleSnapshot === 'string' ? settings.titleSnapshot : assignmentProblem.Problem.title
      problemOrderIndex = assignmentProblem.orderIndex
      problemJudgeConfig = assignmentProblem.judgeConfigSnapshot || problemJudgeConfig
      sourcePlatform = assignmentProblem.Problem.platform || sourcePlatform
      sourceProblemId = assignmentProblem.Problem.problemId || sourceProblemId
    }
  }

  if (submission.canonicalContestId && access.training) {
    contestFormat = access.training.format || null
    const contestProblem = await prisma.contestProblem.findFirst({
      where: {
        contestId: submission.canonicalContestId,
        OR: [
          ...(submission.canonicalContestProblemId ? [{ id: submission.canonicalContestProblemId }] : []),
          { problemId: submission.problemId },
          { CanonicalProblem: { problemId: submission.problemId } },
        ],
      },
      select: {
        id: true,
        alias: true,
        orderIndex: true,
        title: true,
        ojName: true,
        problemId: true,
        CanonicalProblem: {
          select: { judgeConfig: true, title: true, platform: true, problemId: true },
        },
      },
    })
    if (contestProblem) {
      trainingProblemId = contestProblem.id
      problemAlias = contestProblem.alias
      problemOrderIndex = contestProblem.orderIndex
      problemJudgeConfig = contestProblem.CanonicalProblem?.judgeConfig || problemJudgeConfig
      problemTitle = contestProblem.title || contestProblem.CanonicalProblem?.title || problemTitle
      sourcePlatform = contestProblem.ojName || contestProblem.CanonicalProblem?.platform || sourcePlatform
      sourceProblemId = contestProblem.problemId || contestProblem.CanonicalProblem?.problemId || sourceProblemId
    }
  }

  let trainingSessionHideOi = false
  if (submission.trainingSessionProblemId && access.trainingSession) {
    const sessionProblem = await prisma.trainingSessionProblem.findFirst({
      where: {
        id: submission.trainingSessionProblemId,
        sessionId: access.trainingSession.id,
      },
      select: {
        id: true,
        alias: true,
        titleSnapshot: true,
        Problem: {
          select: {
            platform: true,
            problemId: true,
            judgeConfig: true,
          },
        },
        Assignments: {
          where: submission.trainingRoundId
            ? { roundId: submission.trainingRoundId }
            : undefined,
          orderBy: { orderIndex: 'asc' },
          select: {
            alias: true,
            orderIndex: true,
            Group: {
              select: {
                id: true,
                format: true,
                Members: {
                  where: { status: 'confirmed', Participant: { userId: submission.userId } },
                  select: { id: true },
                  take: 1,
                },
              },
            },
          },
        },
      },
    })
    if (!sessionProblem) throw notFound()
    const assignment = sessionProblem.Assignments.find(item => item.Group.Members.length > 0) || sessionProblem.Assignments[0]
    trainingProblemId = sessionProblem.id
    problemAlias = assignment?.alias || sessionProblem.alias || null
    problemOrderIndex = assignment?.orderIndex ?? null
    problemTitle = sessionProblem.titleSnapshot
    problemJudgeConfig = sessionProblem.Problem.judgeConfig || problemJudgeConfig
    sourcePlatform = sessionProblem.Problem.platform
    sourceProblemId = sessionProblem.Problem.problemId
    contestFormat = assignment?.Group.format || null
    const submissionRound = submission.trainingRoundId
      ? access.trainingSession.Rounds.find(round => round.id === submission.trainingRoundId)
      : null
    trainingSessionHideOi = Boolean(
      !access.hasTrainingManagerAccess
      && assignment?.Group.format === 'OI'
      && submissionRound
      && submissionRound.lifecycle !== 'ENDED',
    )
  }

  const judgePresentation = resolveJudgePresentationConfig(problemJudgeConfig)
  let judgeConfig: any = {}
  try { judgeConfig = yaml.load(problemJudgeConfig || '{}') || {} } catch {}
  const resolvedIo = resolveSubmissionIoSnapshot(submission, judgeConfig)
  const hideOiDetail = Boolean(
    (
      access.training
      && access.training.format === 'oi'
      && getContestRuntimeStatus(access.training) !== 'finished'
      && !access.hasContestManagerAccess
    )
    || trainingSessionHideOi,
  )
  const hideProblemIdentity = access.training
    ? shouldHideContestProblemSource(access.training, access.hasContestManagerAccess)
    : false
  const isActivitySubmission = Boolean(access.training || access.trainingSession || submission.assignmentId)
  const hasActivityManagerAccess = access.hasContestManagerAccess || access.hasTrainingManagerAccess || access.hasAssignmentManagerAccess
  const canViewCode = !isActivitySubmission
    || submission.userId === context.userId
    || hasActivityManagerAccess
  const hideRemoteId = Boolean(isActivitySubmission && !hasActivityManagerAccess)

  return {
    id: submission.id,
    userId: submission.userId,
    username: submission.User.username,
    submitterName: submission.User.username,
    submitterAvatar: submission.User.avatar,
    oj: hideProblemIdentity ? undefined : submission.oj,
    problemId: problemAlias || submission.problemId,
    problemTitle: hideProblemIdentity ? null : problemTitle,
    problemSourceHidden: hideProblemIdentity,
    sourcePlatform: hideProblemIdentity ? undefined : sourcePlatform,
    sourceProblemId: hideProblemIdentity ? undefined : sourceProblemId,
    hidden: hideOiDetail,
    displayResult: hideOiDetail ? 'pending' : submission.result,
    result: hideOiDetail ? null : submission.result,
    timeUsed: hideOiDetail ? null : submission.timeUsed,
    memoryUsed: hideOiDetail ? null : submission.memoryUsed,
    wallTimeUsed: hideOiDetail ? null : submission.wallTimeUsed,
    timeoutReason: hideOiDetail ? null : submission.timeoutReason,
    metricSource: hideOiDetail ? null : submission.metricSource,
    score: hideOiDetail ? null : submission.score,
    cases: hideOiDetail ? null : parseJson(submission.cases),
    subtasks: hideOiDetail ? null : parseJson(submission.subtasks),
    codeLength: submission.codeLength,
    language: submission.language,
    code: canViewCode ? submission.code : null,
    canViewCode,
    submitMethod: submission.submitMethod,
    ojRemoteId: hideRemoteId ? null : submission.ojRemoteId,
    hideRemoteId,
    ojAccountUsername: hideRemoteId ? null : submission.OjAccount?.username,
    submittedAt: submission.createdAt.toISOString(),
    errorMessage: hideOiDetail ? null : submission.errorMessage,
    judgeMode: judgePresentation.mode,
    judgeConfig: problemJudgeConfig ? { mode: judgePresentation.mode } : undefined,
    activity: access.training
      ? { kind: 'contest' as const, id: access.training.id }
      : access.trainingSession
        ? { kind: 'training' as const, id: access.trainingSession.id }
        : null,
    trainingId: access.training?.id ?? submission.trainingSessionId,
    trainingProblemId,
    problemAlias,
    problemOrderIndex,
    contestFormat,
    io: submissionIoDto(resolvedIo.inputFile, resolvedIo.outputFile),
  }
}
