import { isAssignmentRequirementSatisfied } from '@oi-manager/contracts'
import { publicDifficultyDto } from '../problem/problem-difficulty-policy'
import crypto from 'node:crypto'
import { AssignmentSolutionReleasePolicy, Prisma, type AssignmentStatus } from '@prisma/client'
import { prisma } from '../../prisma'
import {
  hasOrganizationCapability,
  hasTeamCapability,
  organizationCapabilityScope,
  resolveOrganizationAuthorizationsForUser,
} from '../authorization/capabilities'
import { createQueuedSubmissionWithRun } from '../judge/application/judge-run.service'
import { requireStandardSubmissionIo, SubmissionIoError } from '../judge/domain/submission-io'
import { calculateAssignmentGrade, judgeMaxScoreFromSnapshot, mapJudgeScore } from './assignment-grading'
import { canManageAssignmentResource, isAssignmentVisibleToRecipient, requireAssignmentReadScope, requireAssignmentManagementScope } from './assignment.policy'
import { CURRENT_JUDGE_RUN_SELECT, projectSubmissionJudgeResult } from '../judge/application/judge-read-projection'
import { AssignmentError } from './assignment.error'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../problem/problem-data-readiness.service'
import type { JwtPayload } from '@oi-manager/shared'
import {
  ASSIGNMENT_STATUSES,
  COMPLETION_POLICIES,
  PROBLEM_CATEGORIES,
  assignmentPracticeCreateInput,
  boundedInteger,
  boundedText,
  clientRevision,
  enumValue,
  optionalDate,
  validateProblemRows,
} from './assignment.input'

export { AssignmentError } from './assignment.error'

import { resolveAssignmentLanguages } from './assignment-language.service'
import { ASSIGNMENT_INCLUDE, assignmentCreatorIdentity, assignmentRecipientIdentity, summarizeAssignmentProgress, type AssignmentShape } from './assignment-read-model'
import { getAssignmentProgress } from './assignment-progress.service'
export { getAssignmentProgress } from './assignment-progress.service'

type ValidationIssue = { path: string; code: string; message: string; problemId?: number; problemIndex?: number }

const ASSIGNMENT_PROBLEM_EDITABLE_STATUSES = new Set<AssignmentStatus>(['SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED'])

type AssignmentStatementSnapshot = {
  id: string
  format: string
  language: string | null
  content: string | null
  fileUrl: string | null
}

function readAssignmentProblemSnapshot(settings: Prisma.JsonValue | null, fallbackTitle: string) {
  const record = settings && typeof settings === 'object' && !Array.isArray(settings)
    ? settings as Prisma.JsonObject
    : {}
  const statements = Array.isArray(record.statementsSnapshot)
    ? record.statementsSnapshot.flatMap(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return []
      const statement = value as Prisma.JsonObject
      if (typeof statement.id !== 'string' || typeof statement.format !== 'string') return []
      return [{
        id: statement.id,
        format: statement.format,
        language: typeof statement.language === 'string' ? statement.language : null,
        content: typeof statement.content === 'string' ? statement.content : null,
        fileUrl: typeof statement.fileUrl === 'string' ? statement.fileUrl : null,
      }]
    })
    : []
  return {
    titleSnapshot: typeof record.titleSnapshot === 'string' ? record.titleSnapshot : fallbackTitle,
    statementsSnapshot: statements,
  }
}

function assignmentProblemSnapshotSettings(
  existing: Prisma.JsonValue | null,
  title: string,
  statements: AssignmentStatementSnapshot[],
): Prisma.InputJsonValue {
  const record = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing as Prisma.JsonObject : {}
  return { ...record, titleSnapshot: title, statementsSnapshot: statements, statementCapturedAt: new Date().toISOString() } as Prisma.InputJsonValue
}

function serializeAssignment(item: AssignmentShape, recipients: 'all' | 'none' | number = 'all') {
  const now = new Date()
  const visibleRecipients = recipients === 'all' ? item.Recipients : recipients === 'none' ? [] : item.Recipients.filter(recipient => recipient.userId === recipients)
  const problemsEditable = ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(item.status)
  const { archivedAt: _archivedAt, ...publicItem } = item
  return {
    ...publicItem,
    creator: assignmentCreatorIdentity(item.CreatorMembership),
    _count: undefined,
    Problems: item.Problems.map(({ judgeConfigSnapshot: _judgeConfigSnapshot, settings, ...problem }) => {
      // 管理端始终看到题库来源；学生在“作业结束后显示”模式下，截止或作业提前结束后看到。
      const assignmentEnded = now >= item.dueAt || item.closedAt != null || ['CLOSED', 'REVIEWING', 'RELEASED', 'CANCELLED'].includes(item.status)
      const showSource = recipients === 'all' || item.problemIdVisible || assignmentEnded
      const publicProblem = publicDifficultyDto(problem.Problem)
      return {
        ...problem,
        ...readAssignmentProblemSnapshot(settings, problem.Problem.title),
        sourceVisible: showSource,
        Problem: showSource ? publicProblem : { ...publicProblem, platform: '', problemId: '' },
      }
    }),
    Recipients: visibleRecipients.map(({ Membership: _membership, ...recipient }) => ({
      ...recipient, User: assignmentRecipientIdentity({ ...recipient, Membership: _membership }, item.organizationId),
    })),
    editable: item.status !== 'CANCELLED',
    problemsEditable,
    problemCount: item._count?.Problems ?? item.Problems.length,
    recipientCount: item._count?.Recipients ?? item.Recipients.filter(recipient => recipient.status !== 'REMOVED').length,
  }
}


async function loadPersonalAssignmentProgress(userId: number, assignmentIds: number[]) {
  if (!assignmentIds.length) return new Map<number, { status: string; completedRequired: number; requiredCount: number; completionPercent: number; isComplete: boolean; activeCorrectionCount: number }>()
  const recipients = await prisma.assignmentRecipient.findMany({
    where: { assignmentId: { in: assignmentIds }, userId, status: { not: 'REMOVED' } },
    select: { id: true, assignmentId: true, status: true },
  })
  if (!recipients.length) return new Map()
  const recipientByAssignment = new Map(recipients.map(item => [item.assignmentId, item]))
  const [requiredProblems, progress, activeCorrections] = await Promise.all([
    prisma.assignmentProblem.findMany({
      where: { assignmentId: { in: recipients.map(item => item.assignmentId) }, category: 'REQUIRED', removedAt: null },
      select: { id: true, assignmentId: true },
    }),
    prisma.assignmentProblemProgress.findMany({
      where: { recipientId: { in: recipients.map(item => item.id) } },
      select: { recipientId: true, assignmentProblemId: true, learningStatus: true },
    }),
    Promise.resolve([] as Array<{ assignmentId: number; recipientId: number }>),
  ])
  const requiredByAssignment = new Map<number, Set<number>>()
  for (const problem of requiredProblems) {
    const set = requiredByAssignment.get(problem.assignmentId) || new Set<number>()
    set.add(problem.id)
    requiredByAssignment.set(problem.assignmentId, set)
  }
  const progressByRecipient = new Map<number, Map<number, string>>()
  for (const item of progress) {
    const map = progressByRecipient.get(item.recipientId) || new Map<number, string>()
    map.set(item.assignmentProblemId, item.learningStatus)
    progressByRecipient.set(item.recipientId, map)
  }
  const result = new Map<number, { status: string; completedRequired: number; requiredCount: number; completionPercent: number; isComplete: boolean; activeCorrectionCount: number }>()
  for (const [assignmentId, recipient] of recipientByAssignment) {
    const required = requiredByAssignment.get(assignmentId) || new Set<number>()
    const progressMap = progressByRecipient.get(recipient.id) || new Map<number, string>()
    const completedRequired = [...required].filter(problemId => isAssignmentRequirementSatisfied(progressMap.get(problemId))).length
    const requiredCount = required.size
    const activeCorrectionCount = activeCorrections.filter(item => item.recipientId === recipient.id).length
    const isComplete = requiredCount > 0 && completedRequired === requiredCount && activeCorrectionCount === 0
    result.set(assignmentId, { status: recipient.status, completedRequired, requiredCount, completionPercent: requiredCount ? Math.round(completedRequired / requiredCount * 100) : 0, isComplete, activeCorrectionCount })
  }
  return result
}

async function globalAccount(userId: number) {
  return prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true, username: true } })
}

async function assignmentDataStatus(userId: number, problemId: number, organizationId: number, assignmentId?: number) {
  // Assignments are only an activity consumer.  The problem data service is
  // the source of truth for readiness, slot selection and operation state;
  // this adapter only reconstructs the authenticated actor and context that
  // the assignment service already has.
  const account = await globalAccount(userId)
  if (!account || account.status !== 'active') return null
  const context = assignmentId
    ? { usage: 'assignment' as const, activityId: assignmentId }
    : 'practice' as const
  return getProblemDataStatus({
    userId,
    username: account.username,
    accountRole: account.role as JwtPayload['accountRole'],
    organizationId,
  }, problemId, context)
}

async function actorMembership(userId: number, organizationId: number) {
  return prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    include: { Organization: { include: { School: { select: { directoryStatus: true } } } } },
  })
}

async function assertCreatePermission(userId: number, organizationId: number, teamId: number | null) {
  const membership = await actorMembership(userId, organizationId)
  if (!membership || !await hasOrganizationCapability(userId, organizationId, 'assignment.create', { requireMembership: true })) {
    throw new AssignmentError(403, 'ASSIGNMENT_FORBIDDEN', '需要当前学校的教师或负责人身份')
  }
  if (membership.Organization.status !== 'active' || membership.Organization.School?.directoryStatus === 'legacy') {
    throw new AssignmentError(404, 'ORGANIZATION_NOT_AVAILABLE', '该组织不可用')
  }
  if (teamId) {
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } })
    if (!team || team.organizationId !== organizationId) throw new AssignmentError(422, 'ASSIGNMENT_SCOPE_INVALID', '团队不属于当前学校')
    if (!await hasTeamCapability(userId, teamId, 'assignment.create')) throw new AssignmentError(403, 'ASSIGNMENT_FORBIDDEN', '需要团队管理员权限')
  }
  return membership
}

async function canManageAssignment(userId: number, assignment: Pick<AssignmentShape, 'organizationId' | 'teamId' | 'createdByMembershipId' | 'CreatorMembership'>) {
  return canManageAssignmentResource(userId, {
    organizationId: assignment.organizationId,
    teamId: assignment.teamId,
    creatorUserId: assignment.CreatorMembership.userId,
  })
}

async function loadAssignment(id: number) {
  return prisma.assignment.findUnique({ where: { id }, include: ASSIGNMENT_INCLUDE })
}

async function ensureAssignmentProblemSnapshots(assignmentId: number) {
  const rows = await prisma.assignmentProblem.findMany({
    where: { assignmentId, removedAt: null },
    select: {
      id: true, settings: true,
      Problem: { select: { title: true, ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true, language: true, content: true, fileUrl: true } } } },
    },
  })
  for (const row of rows) {
    const current = readAssignmentProblemSnapshot(row.settings, row.Problem.title)
    if (current.statementsSnapshot.length) continue
    const statements = row.Problem.ProblemStatement.map(statement => ({ id: String(statement.id), format: statement.format, language: statement.language, content: statement.content, fileUrl: statement.fileUrl }))
    if (!statements.length) continue
    await prisma.assignmentProblem.update({ where: { id: row.id }, data: { settings: assignmentProblemSnapshotSettings(row.settings, row.Problem.title, statements) } })
  }
}

export async function assertAssignmentOrganizationContext(id: number, organizationId: number) {
  const assignment = await prisma.assignment.findUnique({ where: { id }, select: { organizationId: true } })
  if (!assignment || assignment.organizationId !== organizationId) {
    throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
  }
}

async function assertManage(userId: number, id: number) {
  await requireAssignmentManagementScope(userId, id)
  const assignment = await loadAssignment(id)
  if (!assignment) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
  return assignment
}

export { isAssignmentVisibleToRecipient } from './assignment.policy'

async function assertAccess(userId: number, id: number) {
  const { assignment: permission, manager } = await requireAssignmentReadScope(userId, id)
  const assignment = await prisma.assignment.findUnique({
    where: { id },
    include: {
      ...ASSIGNMENT_INCLUDE,
      Recipients: { ...ASSIGNMENT_INCLUDE.Recipients,
        ...(manager ? { take: 40 } : { where: { userId, status: { not: 'REMOVED' } } }),
        orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }],
      },
      _count: { select: { Recipients: { where: { status: { not: 'REMOVED' } } } } },
    },
  })
  if (!assignment) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
  return assignment
}

async function appendEvent(tx: Prisma.TransactionClient, assignmentId: number, type: string, actorUserId: number | string | null, payload?: Prisma.InputJsonValue) {
  const row = await tx.assignment.update({ where: { id: assignmentId }, data: { eventSeq: { increment: 1 } }, select: { eventSeq: true } })
  return tx.assignmentEvent.create({ data: { assignmentId, seq: row.eventSeq, type, actorUserId: actorUserId == null ? null : String(actorUserId), payload } })
}

async function recomputeRecipientCompletion(tx: Prisma.TransactionClient, assignmentId: number, recipientId: number) {
  const recipient = await tx.assignmentRecipient.findFirst({
    where: { id: recipientId, assignmentId },
    select: { id: true, status: true },
  })
  if (!recipient || ['REMOVED', 'EXEMPT'].includes(recipient.status)) return
  const [requiredProblems, progress] = await Promise.all([
    tx.assignmentProblem.findMany({ where: { assignmentId, category: 'REQUIRED', removedAt: null }, select: { id: true } }),
    tx.assignmentProblemProgress.findMany({
      where: { assignmentId, recipientId },
      select: { assignmentProblemId: true, learningStatus: true, attemptCount: true },
    }),
  ])
  const progressByProblem = new Map(progress.map(item => [item.assignmentProblemId, item]))
  const completed = requiredProblems.length > 0 && requiredProblems.every(problem => {
    const item = progressByProblem.get(problem.id)
    return isAssignmentRequirementSatisfied(item?.learningStatus)
  })
  if (completed && recipient.status !== 'COMPLETED') {
    await tx.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
  } else if (!completed && recipient.status === 'COMPLETED') {
    const hasAttempt = progress.some(item => item.attemptCount > 0)
    await tx.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: hasAttempt ? 'ACTIVE' : 'ASSIGNED', completedAt: null } })
  }
}

const PRACTICE_OPEN_ENDED = new Date('9999-12-31T23:59:59.999Z')

async function createPracticeAssignment(userId: number, body: any) {
  const parsed = assignmentPracticeCreateInput(body)
  const recipientMembershipIds: number[] = parsed.recipientMembershipIds as number[]
  const normalizedProblems: any[] = parsed.normalizedProblems as any[]
  const organizationId = Number(body?.organizationId || 0)
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) throw new AssignmentError(422, 'ASSIGNMENT_SCOPE_REQUIRED', '必须选择学校')
  const membership = await assertCreatePermission(userId, organizationId, parsed.teamId)
  if (parsed.requestKey) {
    const existing = await prisma.assignment.findUnique({ where: { requestKey: parsed.requestKey }, include: ASSIGNMENT_INCLUDE })
    if (existing) return serializeAssignment(existing)
  }
  if (!recipientMembershipIds.length || !normalizedProblems.length) {
    throw new AssignmentError(422, 'ASSIGNMENT_PUBLISH_INCOMPLETE', '发布前必须选择学生和至少一道题')
  }
  const memberships = recipientMembershipIds.length
    ? await prisma.organizationMembership.findMany({ where: { id: { in: recipientMembershipIds }, organizationId, status: 'active', memberRole: 'student' }, select: { id: true, userId: true } })
    : []
  if (memberships.length !== recipientMembershipIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '名单包含不属于当前学校的有效学生')
  const problemIds = normalizedProblems.map((item: any) => item.problemId)
  const [account, orgGrants] = await Promise.all([
    globalAccount(userId),
    problemIds.length
      ? prisma.platformProblemAccessGrant.findMany({ where: { organizationId, problemId: { in: problemIds } }, select: { problemId: true } })
      : Promise.resolve([]),
  ])
  const grantedPlatformProblemIds = new Set(orgGrants.map(item => item.problemId))
  const isAdmin = account?.role === 'super_admin' || account?.role === 'platform_admin'
  const sources = await prisma.problem.findMany({
    where: { id: { in: problemIds }, status: { not: 'archived' } },
    include: { TestSetSlots: { where: { slot: 'STABLE' } }, ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true, language: true, content: true, fileUrl: true } } },
  })
  const sourceById = new Map(sources.map(item => [item.id, item]))
  const normalized: any[] = []
  for (const [index, row] of normalizedProblems.entries()) {
    const problem = sourceById.get(row.problemId)
    const platformUsable = Boolean(
      problem && problem.libraryScope === 'platform' && problem.status === 'published'
      && (problem.visibility === 'public' || grantedPlatformProblemIds.has(problem.id)),
    )
    const schoolUsable = Boolean(
      problem && problem.libraryScope === 'school' && problem.organizationId === organizationId
      && (problem.status === 'published' || problem.ownerId === userId),
    )
    if (!problem || (!isAdmin && !platformUsable && !schoolUsable)) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_UNAVAILABLE', `第 ${index + 1} 道题不可用`)
    }
    const stable = problem.TestSetSlots[0]
    if (!stable) throw new AssignmentError(422, 'ASSIGNMENT_TEST_DATA_UNAVAILABLE', `第 ${index + 1} 道题尚未配置正式测试数据`)
    const dataGate = evaluateProblemDataSubmission(await assignmentDataStatus(userId, problem.id, organizationId))
    if (!dataGate.ok) {
      throw new AssignmentError(
        422,
        'ASSIGNMENT_PROBLEM_NOT_READY',
        `第 ${index + 1} 道题暂不可用于发布：${dataGate.message}`,
        { problemId: problem.id, reasonCode: dataGate.reasonCodes[0] || 'UNKNOWN' },
      )
    }
    const judgeMaxScore = judgeMaxScoreFromSnapshot(stable.judgeConfig, stable.mode)
    const statements = problem.ProblemStatement.map(statement => ({ id: String(statement.id), format: statement.format, language: statement.language, content: statement.content, fileUrl: statement.fileUrl }))
    normalized.push({
      assignmentId: 0, problemId: problem.id, alias: row.alias, orderIndex: index, category: row.required ? 'REQUIRED' as const : 'OPTIONAL' as const,
      required: row.required, maxScore: judgeMaxScore, judgeMaxScore, targetScore: row.goalType === 'AC' ? judgeMaxScore : Math.min(row.targetScore, judgeMaxScore), weight: 100,
      completionPolicy: row.goalType === 'AC' ? (stable.mode === 'acm' ? 'AC' as const : 'TARGET_SCORE' as const) : 'TARGET_SCORE' as const,
      judgeConfigSnapshot: stable.judgeConfig, judgeConfigHash: stable.judgeConfigHash, stableFencingToken: stable.fencingToken, stableGraphHash: stable.graphHash, stableManifestHash: stable.datasetManifestHash,
      settings: assignmentProblemSnapshotSettings(null, problem.title, statements),
    })
  }
  const now = new Date()
  const deadline = parsed.deadlineAt
  const assignment = await prisma.$transaction(async tx => {
    const status = 'OPEN' as const
    const created = await tx.assignment.create({ data: {
      organizationId, teamId: parsed.teamId, title: parsed.title, description: parsed.description, learningObjectives: null,
      workflowVersion: 'PRACTICE_V1', deadlineAt: deadline, requestKey: parsed.requestKey,
      status, rosterMode: 'SNAPSHOT', gradingPolicy: 'BEST', gradingVersion: 3, baseScoreMax: 100,
      optionalScoringPolicy: 'NONE', optionalBestCount: null, optionalBonusMax: 0, challengeScoringPolicy: 'NONE', challengeBonusMax: 0,
      latePolicy: 'ALLOW_NO_PENALTY', correctionPolicy: 'NONE', solutionReleasePolicy: parsed.solutionReleasePolicy as AssignmentSolutionReleasePolicy, problemIdVisible: parsed.problemIdVisible, includeAdminInRanking: parsed.includeAdminInRanking, latePenaltyPercent: null,
      publishAt: now, openAt: now, dueAt: deadline || PRACTICE_OPEN_ENDED, closeAt: PRACTICE_OPEN_ENDED, correctionDueAt: null,
      createdByMembershipId: membership.id, statusRevision: 0, eventSeq: 1, publishedAt: now,
    } })
    if (normalized.length) await tx.assignmentProblem.createMany({ data: normalized.map(row => ({ ...row, assignmentId: created.id })) })
    if (memberships.length) await tx.assignmentRecipient.createMany({ data: memberships.map(item => ({ assignmentId: created.id, userId: item.userId, membershipId: item.id, source: 'explicit', dueAtEffective: deadline || PRACTICE_OPEN_ENDED, closeAtEffective: PRACTICE_OPEN_ENDED })) })
    await tx.assignmentEvent.create({ data: { assignmentId: created.id, seq: 1, type: 'assignment.published', actorUserId: String(userId), payload: { workflowVersion: 'PRACTICE_V1', requestKey: parsed.requestKey, recipientCount: memberships.length, problemCount: normalized.length } } })
    return tx.assignment.findUniqueOrThrow({ where: { id: created.id }, include: ASSIGNMENT_INCLUDE })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment(assignment)
}

export async function createAssignment(userId: number, body: any) {
  return createPracticeAssignment(userId, body)
}

export async function listAssignments(userId: number, query: any) {
  const page = Math.max(1, Number(query?.page) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize) || 20))
  const organizationId = query?.organizationId ? Number(query.organizationId) : undefined
  const teamId = query?.teamId ? Number(query.teamId) : undefined
  const rawStatus = query?.status ? String(query.status).toUpperCase() : undefined
  if (rawStatus && !ASSIGNMENT_STATUSES.has(rawStatus)) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_STATUS', '作业状态筛选不受支持')
  const status = rawStatus as AssignmentStatus | undefined
  const statusGroup = query?.statusGroup ? String(query.statusGroup).toLowerCase() : undefined
  if (statusGroup && !['active', 'upcoming', 'finished', 'all'].includes(statusGroup)) {
    throw new AssignmentError(422, 'INVALID_ASSIGNMENT_STATUS_GROUP', '作业状态分组不受支持')
  }
  if (status && statusGroup && statusGroup !== 'all') {
    throw new AssignmentError(422, 'ASSIGNMENT_STATUS_FILTER_CONFLICT', '不能同时指定作业状态和状态分组')
  }
  const [organizationAuthorizations, managedTeams, account] = await Promise.all([
    resolveOrganizationAuthorizationsForUser(userId),
    prisma.teamMember.findMany({
      where: { userId, status: 'active', role: { in: ['owner', 'admin'] } },
      select: { teamId: true },
    }),
    globalAccount(userId),
  ])
  const broadlyManagedOrgIds = organizationAuthorizations
    .filter(item => organizationCapabilityScope(item, 'assignment.manage') === 'all')
    .map(item => item.organizationId)
  const creatorScopedOrgIds = organizationAuthorizations
    .filter(item => organizationCapabilityScope(item, 'assignment.manage') === 'own')
    .map(item => item.organizationId)
  const managedTeamIds = managedTeams.map(item => item.teamId)
  const now = new Date()
  const baseWhere: Prisma.AssignmentWhereInput = {
    ...(organizationId ? { organizationId } : {}), ...(teamId ? { teamId } : {}),
    ...(account?.role === 'super_admin' ? {} : {
      OR: [
        { organizationId: { in: broadlyManagedOrgIds } },
        { organizationId: { in: creatorScopedOrgIds }, CreatorMembership: { userId } },
        { teamId: { in: managedTeamIds } },
        {
          Recipients: { some: { userId, status: { not: 'REMOVED' } } },
          status: { not: 'CANCELLED' },
          OR: [{ publishAt: null }, { publishAt: { lte: now } }],
        },
      ],
    }),
  }
  // Keep recipient scope inside the normal authorization boundary, even for team managers.
  const personal = query?.personal === '1'
  const recipient: Prisma.AssignmentRecipientWhereInput = { userId, status: { not: 'REMOVED' } }
  const scope: Prisma.AssignmentWhereInput = personal
    ? { AND: [baseWhere, { Recipients: { some: recipient }, status: { not: 'CANCELLED' }, OR: [{ publishAt: null }, { publishAt: { lte: now } }] }] }
    : baseWhere
  const required: Prisma.AssignmentProblemWhereInput = { category: 'REQUIRED', removedAt: null }
  // Match loadPersonalAssignmentProgress, including zero required problems and missing progress.
  const unfinished: Prisma.AssignmentWhereInput = {
    OR: [
      { Problems: { none: required } },
      { Problems: { some: {
        ...required,
        Progress: { none: { Recipient: recipient, learningStatus: { in: ['COMPLETED', 'EXEMPT'] } } },
      } } },
    ],
  }
  const groupedStatuses: AssignmentStatus[] | undefined = statusGroup === 'active'
    ? ['OPEN', 'OVERDUE']
    : statusGroup === 'upcoming'
      ? ['SCHEDULED']
      : statusGroup === 'finished'
        ? ['CLOSED', 'REVIEWING', 'RELEASED', 'CANCELLED']
        : undefined
  const where: Prisma.AssignmentWhereInput = {
    AND: [
      scope,
      ...(personal && statusGroup === 'active' ? [unfinished] : []),
      ...(status ? [{ status }] : groupedStatuses ? [{ status: { in: groupedStatuses } }] : []),
    ],
  }
  const [total, rows, statusGroups, pending] = await Promise.all([
    prisma.assignment.count({ where }),
    prisma.assignment.findMany({ where, include: { ...ASSIGNMENT_INCLUDE, Problems: { ...ASSIGNMENT_INCLUDE.Problems, where: { id: -1 } }, Recipients: { ...ASSIGNMENT_INCLUDE.Recipients, where: { id: -1 } }, _count: { select: { Problems: { where: { removedAt: null } }, Recipients: { where: { status: { not: 'REMOVED' } } } } } }, orderBy: [{ openAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.assignment.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    personal && statusGroup !== 'active'
      ? prisma.assignment.count({ where: { AND: [scope, { status: { in: ['OPEN', 'OVERDUE'] } }, unfinished] } })
      : undefined,
  ])
  const personalProgress = await loadPersonalAssignmentProgress(userId, rows.map(row => row.id))
  return {
    items: rows.map(row => {
      const item = serializeAssignment(row, 'none')
      const progress = personalProgress.get(row.id)
      return progress ? { ...item, personalProgress: progress } : item
    }),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    ...(personal ? { pendingCount: pending ?? total } : {}),
    statusCounts: Object.fromEntries(statusGroups.map(item => [item.status, item._count._all])),
  }
}

export async function getAssignment(userId: number, assignmentId: number) {
  let assignment = await assertAccess(userId, assignmentId)
  if (assignment.Problems.some(problem => readAssignmentProblemSnapshot(problem.settings, problem.Problem.title).statementsSnapshot.length === 0)) {
    await ensureAssignmentProblemSnapshots(assignmentId)
    assignment = await assertAccess(userId, assignmentId)
  }
  return serializeAssignment(assignment, await canManageAssignment(userId, assignment) ? 'all' : userId)
}

export async function getAssignmentWorkspace(userId: number, assignmentId: number) {
  let assignment = await assertAccess(userId, assignmentId)
  if (assignment.Problems.some(problem => readAssignmentProblemSnapshot(problem.settings, problem.Problem.title).statementsSnapshot.length === 0)) {
    await ensureAssignmentProblemSnapshots(assignmentId)
    assignment = await assertAccess(userId, assignmentId)
  }
  const manager = await canManageAssignment(userId, assignment)
  const recipient = manager ? null : assignment.Recipients.find(item => item.userId === userId && item.status !== 'REMOVED')
  const recipientIds = manager ? assignment.Recipients.map(item => item.id) : recipient ? [recipient.id] : []
  const [progress, feedback] = await Promise.all([
    prisma.assignmentProblemProgress.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { updatedAt: 'desc' } }),
    prisma.assignmentFeedback.findMany({ where: { assignmentId, recipientId: { in: recipientIds }, ...(manager ? {} : { visibility: 'recipient' }) }, orderBy: { createdAt: 'desc' } }),
  ])
  const corrections: never[] = []
  const gradeSnapshots: never[] = []
  const adjustments: never[] = []
  const normalizedProgress = progress.map(item => ({ ...item, correctionStatus: 'NONE' as const, manualCompletedAt: null, manualCompletedByUserId: null, manualCompletionReason: null }))
  const managerProgress = manager
    ? summarizeAssignmentProgress(assignment, normalizedProgress, adjustments)
    : null
  return { canManage: manager, assignment: serializeAssignment(assignment, manager ? 'all' : userId), progress: normalizedProgress, managerProgress, corrections, feedback, gradeSnapshots,
    ...(manager ? { recipientPagination: { page: 1, pageSize: 40, total: assignment._count.Recipients, totalPages: Math.ceil(assignment._count.Recipients / 40) } } : {}),
  }
}


export async function getAssignmentSolutions(userId: number, assignmentId: number) {
  const assignment = await assertAccess(userId, assignmentId)
  const manager = await canManageAssignment(userId, assignment)
  const now = new Date()
  const visible = manager || (() => {
    switch (assignment.solutionReleasePolicy) {
      case 'ALWAYS': return true
      case 'AFTER_DUE': return now >= assignment.dueAt
      case 'AFTER_CLOSE': return now >= assignment.closeAt
      case 'AFTER_RELEASE': return Boolean(assignment.releasedAt && assignment.releasedAt <= now) || assignment.status === 'RELEASED'
      default: return false
    }
  })()
  if (!visible) return { visible: false, solutions: [] }

  const rows = await prisma.assignmentProblem.findMany({
    where: { assignmentId, removedAt: null },
    orderBy: { orderIndex: 'asc' },
    include: {
      Problem: {
        select: {
          id: true, title: true, solutionType: true, solutionMarkdown: true, solutionPdfUrl: true,
          ProblemStatement: { where: { type: 'solution', isVisible: true }, orderBy: { createdAt: 'asc' }, take: 1,
            select: { id: true, format: true, content: true, fileUrl: true } },
        },
      },
    },
  })
  return {
    visible: true,
    solutions: rows.flatMap(row => {
      const problem = row.Problem
      const statement = problem.ProblemStatement[0]
      const content = problem.solutionMarkdown || statement?.content || null
      const fileUrl = problem.solutionPdfUrl || statement?.fileUrl || null
      if (!content && !fileUrl) return []
      const format = problem.solutionType === 'pdf' || statement?.format === 'pdf' ? 'pdf' : 'markdown'
      return [{
        id: row.id,
        problem: { id: row.id, orderIndex: row.orderIndex, title: problem.title },
        label: problem.title,
        format,
        content,
        fileUrl,
        sourceLabel: '题目题解',
      }]
    }),
  }
}

export async function updateAssignment(userId: number, assignmentId: number, body: any) {
  return updateAssignmentEditor(userId, assignmentId, { expectedRevision: body?.expectedRevision, basic: body, schedule: body })
}

type PreparedAssignmentProblem = {
  id: number | null
  problemId: number
  alias: string | null
  orderIndex: number
  category: any
  required: boolean
  maxScore: number
  targetScore: number
  judgeMaxScore: number
  weight: number
  completionPolicy: any
  judgeConfigSnapshot: string
  judgeConfigHash: string
  stableFencingToken: number | null
  stableGraphHash: string | null
  stableManifestHash: string | null
  settings: Prisma.InputJsonValue
}

type PreparedAssignmentRoster = {
  userIds: number[]
  membershipByUser: Map<number, number>
}

async function prepareAssignmentProblems(userId: number, assignment: AssignmentShape, rows: any[]): Promise<{ problemIds: number[]; normalized: PreparedAssignmentProblem[] }> {
  const problemIds = rows.length === 0 ? [] : validateProblemRows(rows).map(value => Number(value)).filter(Number.isSafeInteger)
  const problems = await prisma.problem.findMany({
    where: { id: { in: problemIds }, status: { not: 'archived' } },
    include: { TestSetSlots: { where: { slot: 'STABLE' } }, ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true, language: true, content: true, fileUrl: true } } },
  })
  const problemMap = new Map(problems.map(problem => [problem.id, problem]))
  for (const problem of problems) {
    const dataGate = evaluateProblemDataSubmission(await assignmentDataStatus(userId, problem.id, assignment.organizationId, assignment.id))
    if (!dataGate.ok) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_NOT_READY', `题目 ${problem.problemId} 暂不可用于发布：${dataGate.message}`, { problemId: problem.id, reasonCode: dataGate.reasonCodes[0] || 'UNKNOWN' })
    }
  }
  const [account, orgGrants, existingLinked] = await Promise.all([
    globalAccount(userId),
    prisma.platformProblemAccessGrant.findMany({
      where: { organizationId: assignment.organizationId, problemId: { in: problems.map(item => item.id) } },
      select: { problemId: true },
    }),
    prisma.assignmentProblem.findMany({ where: { assignmentId: assignment.id }, select: { problemId: true } }),
  ])
  const grantedIds = new Set(orgGrants.map(item => item.problemId))
  const existingLinkedIds = new Set(existingLinked.map(item => item.problemId))
  const isAdmin = account?.role === 'super_admin' || account?.role === 'platform_admin'
  const normalized = rows.map((row: any, index: number): PreparedAssignmentProblem => {
    const problem = problemMap.get(Number(row.problemId))
    const platformUsable = Boolean(
      problem && problem.libraryScope === 'platform' && problem.status === 'published'
      && (problem.visibility === 'public' || grantedIds.has(problem.id) || existingLinkedIds.has(problem.id)),
    )
    const schoolUsable = Boolean(
      problem && problem.libraryScope === 'school' && problem.organizationId === assignment.organizationId
      && (problem.status === 'published' || problem.ownerId === userId),
    )
    if (!problem || (!isAdmin && !platformUsable && !schoolUsable)) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_UNAVAILABLE', `第 ${index + 1} 道题不可用`)
    }
    const stable = problem.TestSetSlots[0]
    if (!stable) throw new AssignmentError(422, 'ASSIGNMENT_TEST_DATA_UNAVAILABLE', `第 ${index + 1} 道题尚未配置正式测试数据`)
    const maxScore = boundedInteger(row.maxScore, 1, 1000, `第 ${index + 1} 道题满分`, 100)
    const targetScore = boundedInteger(row.targetScore, 0, maxScore, `第 ${index + 1} 道题目标分`, maxScore)
    const rawAlias = row.alias == null ? '' : String(row.alias).trim()
    return {
      id: row.id ? Number(row.id) : null,
      problemId: problem.id,
      alias: rawAlias ? boundedText(rawAlias, 50, `第 ${index + 1} 道题别名`) : null,
      orderIndex: index,
      category: enumValue(row.category, PROBLEM_CATEGORIES, 'REQUIRED', '题目分类'),
      required: row.required === undefined ? String(row.category || 'REQUIRED').toUpperCase() === 'REQUIRED' : Boolean(row.required),
      maxScore, targetScore,
      judgeMaxScore: judgeMaxScoreFromSnapshot(stable.judgeConfig, stable.mode),
      weight: boundedInteger(row.weight, 1, 10_000, `第 ${index + 1} 道题权重`, 100),
      completionPolicy: enumValue(row.completionPolicy, COMPLETION_POLICIES, stable.mode === 'acm' ? 'AC' : 'TARGET_SCORE', '完成条件'),
      judgeConfigSnapshot: stable.judgeConfig,
      judgeConfigHash: stable.judgeConfigHash,
      stableFencingToken: stable.fencingToken,
      stableGraphHash: stable.graphHash,
      stableManifestHash: stable.datasetManifestHash,
      settings: assignmentProblemSnapshotSettings(null, problem.title, problem.ProblemStatement.map(statement => ({ id: String(statement.id), format: statement.format, language: statement.language, content: statement.content, fileUrl: statement.fileUrl }))),
    }
  })
  return { problemIds, normalized }
}

async function prepareAssignmentRoster(assignment: AssignmentShape, rawUserIds: unknown): Promise<PreparedAssignmentRoster> {
  const userIds: number[] = [...new Set<number>((Array.isArray(rawUserIds) ? rawUserIds : []).map((id: unknown) => Number(id)).filter(Number.isSafeInteger))]
  if (userIds.length > 5000 || !userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '作业名单必须包含 1～5000 名成员')
  const memberships = await prisma.organizationMembership.findMany({ where: { organizationId: assignment.organizationId, userId: { in: userIds }, status: 'active', memberRole: 'student' }, select: { id: true, userId: true } })
  if (memberships.length !== userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '名单包含不属于当前学校的有效学生')
  if (assignment.teamId) {
    const teamUsers = new Set((await prisma.teamMember.findMany({ where: { teamId: assignment.teamId, userId: { in: userIds }, status: 'active' }, select: { userId: true } })).map(item => item.userId))
    if (teamUsers.size !== userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '名单包含不属于当前团队的学生')
  }
  return { userIds, membershipByUser: new Map(memberships.map(item => [item.userId, item.id])) }
}

async function applyAssignmentProblems(tx: Prisma.TransactionClient, assignmentId: number, status: AssignmentStatus, userId: number, prepared: { problemIds: number[]; normalized: PreparedAssignmentProblem[] }) {
  const { problemIds, normalized } = prepared
  const existing = await tx.assignmentProblem.findMany({ where: { assignmentId, removedAt: null }, select: { id: true, problemId: true, category: true, required: true, maxScore: true, targetScore: true, weight: true, completionPolicy: true } })
  const existingByProblem = new Map(existing.map(item => [item.problemId, item.id]))
  if (status !== 'SCHEDULED') {
    for (const row of normalized) {
      const id = row.id && existing.some(item => item.id === row.id) ? row.id : existingByProblem.get(row.problemId)
      const previous = id ? existing.find(item => item.id === id) : undefined
      if (previous && (previous.category !== row.category || previous.required !== row.required || previous.maxScore !== row.maxScore || previous.targetScore !== row.targetScore || previous.weight !== row.weight || previous.completionPolicy !== row.completionPolicy)) {
        throw new AssignmentError(409, 'ASSIGNMENT_PROBLEM_CONFIG_LOCKED', '作业已开始，已有题目的评分和完成条件不能修改；可以调整题目顺序、别名或增删题目')
      }
    }
  }
  const kept = new Set<number>()
  if (existing.length) await tx.assignmentProblem.updateMany({ where: { assignmentId, removedAt: null }, data: { orderIndex: { increment: 10_000 } } })
  const newProblemIds: number[] = []
  const addedCanonicalProblemIds: number[] = []
  for (const row of normalized) {
    const id = row.id && existing.some(item => item.id === row.id) ? row.id : existingByProblem.get(row.problemId)
    const { id: _clientId, ...data } = row
    if (id) {
      kept.add(id)
      await tx.assignmentProblem.update({ where: { id }, data })
    } else {
      const created = await tx.assignmentProblem.create({ data: { ...data, assignmentId } })
      kept.add(created.id)
      newProblemIds.push(created.id)
      addedCanonicalProblemIds.push(row.problemId)
    }
  }
  const removed = existing.filter(item => !kept.has(item.id))
  if (removed.length) await tx.assignmentProblem.updateMany({ where: { assignmentId, id: { in: removed.map(item => item.id) } }, data: { removedAt: new Date() } })
  const recipients = await tx.assignmentRecipient.findMany({ where: { assignmentId, status: { notIn: ['REMOVED', 'EXEMPT'] } }, select: { id: true } })
  if (newProblemIds.length) {
    await tx.assignmentProblemProgress.createMany({ data: recipients.flatMap(recipient => newProblemIds.map(assignmentProblemId => ({ assignmentId, assignmentProblemId, recipientId: recipient.id }))), skipDuplicates: true })
  }
  for (const recipient of recipients) await recomputeRecipientCompletion(tx, assignmentId, recipient.id)
  await appendEvent(tx, assignmentId, 'assignment.problems_replaced', userId, { problemIds, addedProblemIds: addedCanonicalProblemIds, removedProblemIds: removed.map(item => item.problemId) })
}

async function applyAssignmentRoster(tx: Prisma.TransactionClient, assignmentId: number, status: AssignmentStatus, userId: number, prepared: PreparedAssignmentRoster, dueAt: Date, closeAt: Date) {
  const existing = await tx.assignmentRecipient.findMany({ where: { assignmentId }, select: { id: true, userId: true } })
  const existingByUser = new Map(existing.map(item => [item.userId, item.id]))
  for (const targetUserId of prepared.userIds) {
    const data = { membershipId: prepared.membershipByUser.get(targetUserId)!, source: 'explicit', status: 'ASSIGNED' as const, dueAtEffective: dueAt, closeAtEffective: closeAt, exemptReason: null }
    const id = existingByUser.get(targetUserId)
    if (id) await tx.assignmentRecipient.update({ where: { id }, data })
    else await tx.assignmentRecipient.create({ data: { assignmentId, userId: targetUserId, ...data } })
  }
  if (status === 'SCHEDULED') {
    await tx.assignmentRecipient.deleteMany({ where: { assignmentId, userId: { notIn: prepared.userIds } } })
  } else {
    await tx.assignmentRecipient.updateMany({ where: { assignmentId, userId: { notIn: prepared.userIds }, status: { not: 'REMOVED' } }, data: { status: 'REMOVED' } })
  }
  await appendEvent(tx, assignmentId, 'assignment.roster_replaced', userId, { recipientCount: prepared.userIds.length })
}

/** 单一新版作业编辑边界：基础信息、截止时间、题目和名单一次保存。 */
export async function updateAssignmentEditor(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (assignment.status === 'CANCELLED') throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '已取消的作业不能修改配置')
  const expectedRevision = clientRevision(body)
  const title = boundedText(body?.basic?.title ?? assignment.title, 200, '作业名称', 1)
  const description = body?.basic?.description === undefined ? assignment.description : (body.basic.description ? boundedText(body.basic.description, 10_000, '作业说明') : null)
  const deadlineAt = optionalDate(body?.schedule?.deadlineAt === undefined ? assignment.deadlineAt : body.schedule.deadlineAt, '截止时间')
  const problemIdVisible = body?.basic?.problemIdVisible === undefined ? assignment.problemIdVisible : Boolean(body.basic.problemIdVisible)
  const solutionReleasePolicy = (body?.basic?.solutionReleasePolicy === undefined ? assignment.solutionReleasePolicy : enumValue(body.basic.solutionReleasePolicy, new Set(['NEVER', 'AFTER_DUE', 'AFTER_CLOSE', 'AFTER_RELEASE', 'ALWAYS']), assignment.solutionReleasePolicy, '题解开放策略')) as AssignmentSolutionReleasePolicy
  const includeAdminInRanking = body?.basic?.includeAdminInRanking === undefined ? assignment.includeAdminInRanking : Boolean(body.basic.includeAdminInRanking)
  const preparedProblems = Array.isArray(body?.problems) ? await prepareAssignmentProblems(userId, assignment, body.problems) : null
  const preparedRoster = body?.roster && Array.isArray(body.roster.userIds) ? await prepareAssignmentRoster(assignment, body.roster.userIds) : null
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    await tx.$queryRaw`SELECT "id" FROM "Assignment" WHERE "id"=${assignmentId} FOR UPDATE`
    const currentRows = await tx.$queryRaw<Array<{ id: number; status: AssignmentStatus; statusRevision: number }>>`SELECT "id", "status", "statusRevision" FROM "Assignment" WHERE "id"=${assignmentId}`
    const current = currentRows[0]
    if (!current) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    if (current.status === 'CANCELLED') throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '已取消的作业不能修改配置')
    if ((preparedProblems || preparedRoster) && !ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '当前作业状态不能修改题目或名单')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    await tx.assignment.update({ where: { id: assignmentId }, data: { title, description, learningObjectives: null, deadlineAt, dueAt: deadlineAt || PRACTICE_OPEN_ENDED, closeAt: PRACTICE_OPEN_ENDED, problemIdVisible, solutionReleasePolicy, includeAdminInRanking } })
    await tx.assignmentRecipient.updateMany({ where: { assignmentId, status: { not: 'REMOVED' } }, data: { dueAtEffective: deadlineAt || PRACTICE_OPEN_ENDED, closeAtEffective: PRACTICE_OPEN_ENDED } })
    await appendEvent(tx, assignmentId, 'assignment.updated', userId, { workflowVersion: 'PRACTICE_V1', deadlineAt })
    if (preparedProblems) await applyAssignmentProblems(tx, assignmentId, current.status, userId, preparedProblems)
    if (preparedRoster) await applyAssignmentRoster(tx, assignmentId, current.status, userId, preparedRoster, deadlineAt || PRACTICE_OPEN_ENDED, PRACTICE_OPEN_ENDED)
    const claimed = await tx.assignment.updateMany({ where: { id: assignmentId, status: { not: 'CANCELLED' }, statusRevision: expectedRevision }, data: { statusRevision: { increment: 1 } } })
    if (claimed.count !== 1) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 60_000 })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

export async function replaceAssignmentProblems(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (!ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业结束后不能修改题目')
  const expectedRevision = clientRevision(body)
  const rows = body?.problems
  const problemIds = (Array.isArray(rows) && rows.length === 0) ? [] : validateProblemRows(rows).map(value => Number(value)).filter(Number.isSafeInteger)
  const problems = await prisma.problem.findMany({
    where: { id: { in: problemIds }, status: { not: 'archived' } },
    include: { TestSetSlots: { where: { slot: 'STABLE' } }, ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true, language: true, content: true, fileUrl: true } } },
  })
  const problemMap = new Map(problems.map(problem => [problem.id, problem]))
  for (const problem of problems) {
    const dataGate = evaluateProblemDataSubmission(await assignmentDataStatus(userId, problem.id, assignment.organizationId, assignment.id))
    if (!dataGate.ok) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_NOT_READY', `题目 ${problem.problemId} 暂不可用于发布：${dataGate.message}`, { problemId: problem.id, reasonCode: dataGate.reasonCodes[0] || 'UNKNOWN' })
    }
  }
  const [account, orgGrants, existingLinked] = await Promise.all([
    globalAccount(userId),
    prisma.platformProblemAccessGrant.findMany({
      where: { organizationId: assignment.organizationId, problemId: { in: problems.map(item => item.id) } },
      select: { problemId: true },
    }),
    prisma.assignmentProblem.findMany({ where: { assignmentId: assignment.id }, select: { problemId: true } }),
  ])
  const grantedIds = new Set(orgGrants.map(item => item.problemId))
  const existingLinkedIds = new Set(existingLinked.map(item => item.problemId))
  const isAdmin = account?.role === 'super_admin' || account?.role === 'platform_admin'
  const normalized = rows.map((row: any, index: number) => {
    const problem = problemMap.get(Number(row.problemId))
    const platformUsable = Boolean(
      problem && problem.libraryScope === 'platform' && problem.status === 'published'
      && (problem.visibility === 'public' || grantedIds.has(problem.id) || existingLinkedIds.has(problem.id)),
    )
    const schoolUsable = Boolean(
      problem && problem.libraryScope === 'school' && problem.organizationId === assignment.organizationId
      && (problem.status === 'published' || problem.ownerId === userId),
    )
    if (!problem || (!isAdmin && !platformUsable && !schoolUsable)) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_UNAVAILABLE', `第 ${index + 1} 道题不可用`)
    }
    const stable = problem.TestSetSlots[0]
    if (!stable) throw new AssignmentError(422, 'ASSIGNMENT_TEST_DATA_UNAVAILABLE', `第 ${index + 1} 道题尚未配置正式测试数据`)
    const maxScore = boundedInteger(row.maxScore, 1, 1000, `第 ${index + 1} 道题满分`, 100)
    const targetScore = boundedInteger(row.targetScore, 0, maxScore, `第 ${index + 1} 道题目标分`, maxScore)
    const rawAlias = row.alias == null ? '' : String(row.alias).trim()
    return {
      id: row.id ? Number(row.id) : null,
      problemId: problem.id,
      alias: rawAlias ? boundedText(rawAlias, 50, `第 ${index + 1} 道题别名`) : null,
      orderIndex: index,
      category: enumValue(row.category, PROBLEM_CATEGORIES, 'REQUIRED', '题目分类'),
      required: row.required === undefined ? String(row.category || 'REQUIRED').toUpperCase() === 'REQUIRED' : Boolean(row.required),
      maxScore, targetScore,
      judgeMaxScore: judgeMaxScoreFromSnapshot(stable.judgeConfig, stable.mode),
      weight: boundedInteger(row.weight, 1, 10_000, `第 ${index + 1} 道题权重`, 100),
      completionPolicy: enumValue(row.completionPolicy, COMPLETION_POLICIES, stable.mode === 'acm' ? 'AC' : 'TARGET_SCORE', '完成条件'),
      judgeConfigSnapshot: stable.judgeConfig,
      judgeConfigHash: stable.judgeConfigHash,
      stableFencingToken: stable.fencingToken,
      stableGraphHash: stable.graphHash,
      stableManifestHash: stable.datasetManifestHash,
      settings: assignmentProblemSnapshotSettings(null, problem.title, problem.ProblemStatement.map(statement => ({ id: String(statement.id), format: statement.format, language: statement.language, content: statement.content, fileUrl: statement.fileUrl }))),
    }
  })
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    const current = await tx.assignment.findUnique({ where: { id: assignmentId }, select: { status: true, statusRevision: true } })
    if (!current || !ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业已取消，不能修改题目')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    const existing = await tx.assignmentProblem.findMany({ where: { assignmentId, removedAt: null }, select: { id: true, problemId: true, category: true, required: true, maxScore: true, targetScore: true, weight: true, completionPolicy: true } })
    const existingByProblem = new Map(existing.map(item => [item.problemId, item.id]))
    if (current.status !== 'SCHEDULED') {
      for (const row of normalized) {
        const id = row.id && existing.some(item => item.id === row.id) ? row.id : existingByProblem.get(row.problemId)
        const previous = id ? existing.find(item => item.id === id) : undefined
        if (previous && (previous.category !== row.category || previous.required !== row.required || previous.maxScore !== row.maxScore || previous.targetScore !== row.targetScore || previous.weight !== row.weight || previous.completionPolicy !== row.completionPolicy)) {
          throw new AssignmentError(409, 'ASSIGNMENT_PROBLEM_CONFIG_LOCKED', '作业已开始，已有题目的评分和完成条件不能修改；可以调整题目顺序、别名或增删题目')
        }
      }
    }
    const kept = new Set<number>()
    if (existing.length) await tx.assignmentProblem.updateMany({ where: { assignmentId, removedAt: null }, data: { orderIndex: { increment: 10_000 } } })
    const newProblemIds: number[] = []
    const addedCanonicalProblemIds: number[] = []
    for (const row of normalized) {
      const id = row.id && existing.some(item => item.id === row.id) ? row.id : existingByProblem.get(row.problemId)
      const { id: _clientId, ...data } = row
      if (id) {
        kept.add(id)
        await tx.assignmentProblem.update({ where: { id }, data })
      } else {
        const source = await tx.problem.findUnique({
          where: { id: row.problemId },
          select: { title: true, ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true, language: true, content: true, fileUrl: true } } },
        })
        if (!source) throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_UNAVAILABLE', '题目不存在或已不可用')
        const created = await tx.assignmentProblem.create({ data: {
          ...data,
          assignmentId,
          settings: assignmentProblemSnapshotSettings(null, source.title, source.ProblemStatement),
        } })
        kept.add(created.id)
        newProblemIds.push(created.id)
        addedCanonicalProblemIds.push(row.problemId)
      }
    }
    const removed = existing.filter(item => !kept.has(item.id))
    if (removed.length) await tx.assignmentProblem.updateMany({ where: { assignmentId, id: { in: removed.map(item => item.id) } }, data: { removedAt: new Date() } })
    {
      const recipients = await tx.assignmentRecipient.findMany({ where: { assignmentId, status: { notIn: ['REMOVED', 'EXEMPT'] } }, select: { id: true } })
      if (newProblemIds.length) {
      await tx.assignmentProblemProgress.createMany({ data: recipients.flatMap(recipient => newProblemIds.map(assignmentProblemId => ({ assignmentId, assignmentProblemId, recipientId: recipient.id }))), skipDuplicates: true })
      }
      for (const recipient of recipients) await recomputeRecipientCompletion(tx, assignmentId, recipient.id)
    }
    await tx.assignment.update({ where: { id: assignmentId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, assignmentId, 'assignment.problems_replaced', userId, { problemIds, addedProblemIds: addedCanonicalProblemIds, removedProblemIds: removed.map(item => item.problemId) })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

export async function replaceAssignmentRoster(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (!ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '已取消的作业不能修改名单')
  const expectedRevision = clientRevision(body)
  const userIds: number[] = [...new Set<number>((Array.isArray(body?.userIds) ? body.userIds : []).map((id: unknown) => Number(id)).filter(Number.isSafeInteger))]
  if (userIds.length > 5000 || !userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '作业名单必须包含 1～5000 名成员')
  const memberships = await prisma.organizationMembership.findMany({ where: { organizationId: assignment.organizationId, userId: { in: userIds }, status: 'active', memberRole: 'student' }, select: { id: true, userId: true } })
  if (memberships.length !== userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '名单包含不属于当前学校的有效学生')
  if (assignment.teamId) {
    const teamUsers = new Set((await prisma.teamMember.findMany({ where: { teamId: assignment.teamId, userId: { in: userIds }, status: 'active' }, select: { userId: true } })).map(item => item.userId))
    if (teamUsers.size !== userIds.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '名单包含不属于当前团队的学生')
  }
  const membershipByUser = new Map(memberships.map(item => [item.userId, item.id]))
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    const current = await tx.assignment.findUnique({ where: { id: assignmentId }, select: { status: true, statusRevision: true } })
    if (!current || !ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '已取消的作业不能修改名单')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    const existing = await tx.assignmentRecipient.findMany({ where: { assignmentId }, select: { id: true, userId: true } })
    const existingByUser = new Map(existing.map(item => [item.userId, item.id]))
    for (const targetUserId of userIds) {
      const data = { membershipId: membershipByUser.get(targetUserId)!, source: 'explicit', status: 'ASSIGNED' as const, dueAtEffective: assignment.dueAt, closeAtEffective: assignment.closeAt, exemptReason: null }
      const id = existingByUser.get(targetUserId)
      if (id) await tx.assignmentRecipient.update({ where: { id }, data })
      else await tx.assignmentRecipient.create({ data: { assignmentId, userId: targetUserId, ...data } })
    }
    if (current.status === 'SCHEDULED') {
      await tx.assignmentRecipient.deleteMany({ where: { assignmentId, userId: { notIn: userIds } } })
    } else {
      await tx.assignmentRecipient.updateMany({ where: { assignmentId, userId: { notIn: userIds }, status: { not: 'REMOVED' } }, data: { status: 'REMOVED' } })
    }
    await tx.assignment.update({ where: { id: assignmentId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, assignmentId, 'assignment.roster_replaced', userId, { recipientCount: userIds.length })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}


async function dynamicRecipients(tx: Prisma.TransactionClient, assignment: AssignmentShape) {
  if (assignment.teamId) {
    const members = await tx.teamMember.findMany({ where: { teamId: assignment.teamId, status: 'active' }, select: { userId: true } })
    const ids = [...new Set(members.map(item => item.userId))]
    return tx.organizationMembership.findMany({ where: { organizationId: assignment.organizationId, userId: { in: ids }, status: 'active', memberRole: 'student' }, select: { id: true, userId: true } })
  }
  return tx.organizationMembership.findMany({ where: { organizationId: assignment.organizationId, status: 'active', memberRole: 'student' }, select: { id: true, userId: true } })
}

export function validateAssignmentForPublish(assignment: AssignmentShape): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!assignment.Problems.length) issues.push({ path: 'problems', code: 'PROBLEMS_REQUIRED', message: '至少配置一道题' })
  if (!assignment.Problems.some(problem => problem.category === 'REQUIRED')) issues.push({ path: 'problems', code: 'REQUIRED_PROBLEM_REQUIRED', message: '至少配置一道必做题，作为基础成绩分母' })
  if (assignment.optionalScoringPolicy !== 'NONE' && !assignment.Problems.some(problem => problem.category === 'OPTIONAL')) issues.push({ path: 'optionalScoringPolicy', code: 'OPTIONAL_PROBLEM_REQUIRED', message: '已启用选做题计分，但没有配置选做题' })
  if (assignment.optionalScoringPolicy === 'BEST_N' && (!assignment.optionalBestCount || assignment.optionalBestCount > assignment.Problems.filter(problem => problem.category === 'OPTIONAL').length)) issues.push({ path: 'optionalBestCount', code: 'OPTIONAL_BEST_COUNT_INVALID', message: '最佳选做题数量必须在现有选做题数量范围内' })
  if (assignment.challengeScoringPolicy !== 'NONE' && !assignment.Problems.some(problem => problem.category === 'CHALLENGE')) issues.push({ path: 'challengeScoringPolicy', code: 'CHALLENGE_PROBLEM_REQUIRED', message: '已启用挑战题加分，但没有配置挑战题' })
  if (assignment.rosterMode === 'SNAPSHOT' && !assignment.Recipients.length) issues.push({ path: 'recipients', code: 'RECIPIENTS_REQUIRED', message: '快照名单至少包含一名学生' })
  if (assignment.openAt >= assignment.dueAt) issues.push({ path: 'dueAt', code: 'TIMELINE_INVALID', message: '截止时间必须晚于开放时间' })
  if (assignment.dueAt > assignment.closeAt) issues.push({ path: 'closeAt', code: 'TIMELINE_INVALID', message: '关闭时间不能早于截止时间' })
  return issues
}

async function validateAssignmentReadiness(assignment: AssignmentShape): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  for (const [index, item] of assignment.Problems.entries()) {
    const dataGate = evaluateProblemDataSubmission(await assignmentDataStatus(assignment.CreatorMembership.userId, item.problemId, assignment.organizationId, assignment.id))
    if (!dataGate.ok) {
      issues.push({ path: `problems.${index}`, code: 'ASSIGNMENT_PROBLEM_NOT_READY', message: `第 ${index + 1} 道题暂不可用于发布：${dataGate.message}`, problemId: item.problemId, problemIndex: index })
      continue
    }
    const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: item.problemId, slot: 'STABLE' } }, select: { fencingToken: true, graphHash: true, datasetManifestHash: true } })
    if (!slot || (item.stableFencingToken != null && item.stableFencingToken !== slot.fencingToken) || (item.stableGraphHash != null && item.stableGraphHash !== slot.graphHash) || (item.stableManifestHash != null && item.stableManifestHash !== slot.datasetManifestHash)) {
      issues.push({ path: `problems.${index}`, code: 'ASSIGNMENT_READINESS_STALE', message: `第 ${index + 1} 道题的正式数据已变化，请重新保存题目`, problemId: item.problemId, problemIndex: index })
    }
  }
  return issues
}

export async function validateAssignmentStructure(userId: number, assignmentId: number) {
  const assignment = await assertManage(userId, assignmentId)
  const issues = [...validateAssignmentForPublish(assignment), ...(await validateAssignmentReadiness(assignment))]
  return { assignmentId, statusRevision: assignment.statusRevision, valid: issues.length === 0, issues }
}

export async function publishAssignment(_userId: number, _assignmentId: number, _expectedRevision: number) {
  throw new AssignmentError(410, 'ASSIGNMENT_DRAFT_DISABLED', '新版作业不支持草稿流程')
}

export async function transitionAssignment(userId: number, assignmentId: number, action: string, expectedRevision: number) {
  await requireAssignmentManagementScope(userId, assignmentId)
  if (action !== 'cancel') throw new AssignmentError(422, 'ASSIGNMENT_LEGACY_DISABLED', '新版作业不支持结束、批改或发布成绩流程')
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new AssignmentError(422, 'ASSIGNMENT_REVISION_REQUIRED', '必须提供有效的 expectedRevision')
  await prisma.$transaction(async tx => {
    const current = await tx.assignment.findUnique({ where: { id: assignmentId }, select: { status: true, statusRevision: true } })
    if (!current) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业状态已变化，请刷新')
    if (!['OPEN', 'OVERDUE'].includes(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_TRANSITION_INVALID', '当前状态不能取消')
    await tx.assignment.update({ where: { id: assignmentId }, data: { status: 'CANCELLED', cancelledAt: new Date(), statusRevision: { increment: 1 } } })
    await appendEvent(tx, assignmentId, 'assignment.cancel', userId, { from: current.status, to: 'CANCELLED' })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

export async function submitAssignmentSolution(userId: number, assignmentId: number, body: any) {
  const assignment = await assertAccess(userId, assignmentId)
  const recipient = assignment.Recipients.find(item => item.userId === userId && ['ASSIGNED', 'ACTIVE', 'COMPLETED'].includes(item.status))
  if (!recipient) throw new AssignmentError(403, 'ASSIGNMENT_RECIPIENT_REQUIRED', '当前账号不在作业名单中')
  const assignmentProblemId = Number(body?.assignmentProblemId)
  const problem = assignment.Problems.find(item => item.id === assignmentProblemId)
  if (!problem) throw new AssignmentError(404, 'ASSIGNMENT_PROBLEM_NOT_FOUND', '作业题目不存在')
  // Submission creation is the final authorization boundary.  Do not rely on
  // the assignment page's cached readiness: the same activity-aware status
  // service used by publish/selection must approve the concrete problem right
  // before a Judge run is created.
  const dataGate = evaluateProblemDataSubmission(await assignmentDataStatus(userId, problem.problemId, assignment.organizationId, assignment.id))
  if (!dataGate.ok) {
    throw new AssignmentError(
      dataGate.transient ? 503 : 422,
      'ASSIGNMENT_PROBLEM_NOT_READY',
      `题目 ${problem.Problem.problemId} 暂不可评测：${dataGate.message}`,
      { problemId: problem.problemId, reasonCodes: dataGate.reasonCodes },
    )
  }
  const now = new Date()
  if (assignment.status === 'CANCELLED' || now < assignment.openAt) throw new AssignmentError(409, 'ASSIGNMENT_NOT_OPEN', '作业尚未开放')
  const submissionPhase = assignment.deadlineAt && now > assignment.deadlineAt ? 'LATE' : 'ORIGINAL'
  const language = boundedText(body?.language, 30, '语言', 1)
  let io
  try {
    io = requireStandardSubmissionIo(body || {})
  } catch (error) {
    if (error instanceof SubmissionIoError) throw new AssignmentError(422, error.code, error.message)
    throw error
  }
  const choices = await resolveAssignmentLanguages(problem.problemId, problem.Problem.allowedLanguages, problem.judgeConfigSnapshot)
  if (!choices.languages.includes(language)) {
    throw new AssignmentError(choices.reason === 'judge_unavailable' ? 503 : 422, 'ASSIGNMENT_LANGUAGE_NOT_AVAILABLE',
      choices.reason === 'judge_unavailable' ? '评测节点暂不可用，请稍后重试' : '所选语言当前不可用，请重新选择')
  }
  const code = String(body?.code || '')
  if (!code.trim() || Buffer.byteLength(code, 'utf8') > 1024 * 1024) throw new AssignmentError(422, 'INVALID_SUBMISSION_CODE', '代码不能为空且不能超过 1 MiB')
  const created = await createQueuedSubmissionWithRun({
    userId, workspaceScope: 'campus', organizationId: assignment.organizationId,
    oj: problem.Problem.platform, problemId: String(problem.Problem.problemId), language, code,
    codeLength: Buffer.byteLength(code, 'utf8'), submitMethod: 'local', problemInternalId: String(problem.problemId),
    submitScope: 'assignment', assignmentId, assignmentProblemId, assignmentRecipientId: recipient.id, submissionPhase,
    testSetSlot: 'STABLE', judgeConfigHash: problem.judgeConfigHash, judgeConfigSnapshot: problem.judgeConfigSnapshot,
    ...io, isGlobalVisible: true,
  }, { requestedBy: String(userId) })
  if (recipient.status === 'ASSIGNED') await prisma.assignmentRecipient.updateMany({ where: { id: recipient.id, status: 'ASSIGNED' }, data: { status: 'ACTIVE', startedAt: now } })
  return created
}

function normalizedScore(submission: { score: number | null; result: string | null }, problem: { maxScore: number; judgeMaxScore: number }) {
  return mapJudgeScore({
    score: submission.score,
    result: submission.result,
    judgeMaxScore: problem.judgeMaxScore,
    assignmentMaxScore: problem.maxScore,
  })
}

export async function syncAssignmentSubmission(submission: { id: number; userId: number; assignmentId: number | null; assignmentProblemId: number | null; assignmentRecipientId: number | null }) {
  if (!submission.assignmentId || !submission.assignmentProblemId || !submission.assignmentRecipientId) return
  const lockKey = `assignment-progress:${submission.assignmentProblemId}:${submission.assignmentRecipientId}`
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS locked`
    const [assignment, problem, recipient] = await Promise.all([
      tx.assignment.findUnique({ where: { id: submission.assignmentId! } }),
      tx.assignmentProblem.findUnique({ where: { id: submission.assignmentProblemId! } }),
      tx.assignmentRecipient.findUnique({ where: { id: submission.assignmentRecipientId! } }),
    ])
    if (!assignment || !problem || !recipient || problem.assignmentId !== assignment.id || recipient.assignmentId !== assignment.id || recipient.userId !== submission.userId) return
    const existingProgress = await tx.assignmentProblemProgress.findUnique({
      where: { assignmentProblemId_recipientId: { assignmentProblemId: problem.id, recipientId: recipient.id } },
    })
    const rawSubmissions = await tx.submission.findMany({
      where: { assignmentProblemId: problem.id, assignmentRecipientId: recipient.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, submissionPhase: true, createdAt: true,
        submitMethod: true, problemInternalId: true,
        CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT },
      },
    })
    const submissions = rawSubmissions.map(projectSubmissionJudgeResult)
      .filter(item => !['queuing', 'judging', 'compiling'].includes(item.result))
    if (!submissions.length) return
    const originals = submissions
    const corrections: typeof submissions = []
    const scoreOf = (item: typeof submissions[number]) => normalizedScore(item, problem)
    const bestOf = (items: typeof submissions) => items.reduce<typeof submissions[number] | null>((best, item) => !best || scoreOf(item) > scoreOf(best) ? item : best, null)
    const selectedOriginal = bestOf(originals)
    const selectedCorrection = null
    const originalScore = selectedOriginal ? scoreOf(selectedOriginal) : null
    const correctionScore = null
    const finalScore = originalScore
    const bestSubmission = bestOf(submissions)
    const targetMet = (finalScore ?? 0) >= problem.targetScore
    const accepted = submissions.some(item => ['accepted', 'ac'].includes(String(item.result || '').toLowerCase()))
    const completed = problem.completionPolicy === 'ATTEMPT'
      ? true
      : problem.completionPolicy === 'MANUAL'
        ? Boolean(existingProgress?.manualCompletedAt)
        : problem.completionPolicy === 'AC'
          ? accepted
          : targetMet
    const common = {
      learningStatus: completed ? 'COMPLETED' as const : targetMet ? 'TARGET_MET' as const : 'SUBMITTED' as const,
      timelinessStatus: originals.some(item => item.submissionPhase === 'LATE') ? 'LATE' as const : 'ON_TIME' as const,
      attemptCount: submissions.length, originalAttemptCount: originals.length, correctionAttemptCount: corrections.length,
      bestScore: bestSubmission ? scoreOf(bestSubmission) : null, bestVerdict: bestSubmission?.result,
      originalScore, correctionScore, finalScore, firstSubmissionId: submissions[0].id,
      bestSubmissionId: bestSubmission?.id, latestSubmissionId: submissions.at(-1)!.id,
      targetMetAt: targetMet ? submissions.find(item => scoreOf(item) >= problem.targetScore)?.createdAt || new Date() : null,
      completedAt: completed ? existingProgress?.completedAt || new Date() : null, firstSubmittedAt: submissions[0].createdAt, lastSubmittedAt: submissions.at(-1)!.createdAt,
    }
    const correctionStatus = 'NONE' as const
    await tx.assignmentProblemProgress.upsert({
      where: { assignmentProblemId_recipientId: { assignmentProblemId: problem.id, recipientId: recipient.id } },
      create: { assignmentId: assignment.id, assignmentProblemId: problem.id, recipientId: recipient.id, correctionStatus, ...common },
      update: { correctionStatus, ...common },
    })
    await recomputeRecipientCompletion(tx, assignment.id, recipient.id)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export async function exportAssignmentProgressCsv(userId: number, assignmentId: number) {
  const rows = [['姓名', '用户名', '状态', '得分', '已完成题目', '待订正题目']]
  for (let page = 1; ; page++) {
    const data = await getAssignmentProgress(userId, assignmentId, { page, pageSize: 100 })
    rows.push(...data.recipients.map(recipient => [
      recipient.user.displayName,
      recipient.user.username,
      recipient.status,
      String(recipient.score),
      String(recipient.completedProblems),
      String(recipient.correctionProblems),
    ]))
    if (page >= data.pagination.totalPages) break
  }
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`
  return '\ufeff' + rows.map(row => row.map(escape).join(',')).join('\r\n') + '\r\n'
}

function legacyAssignmentProcessDisabled(): never {
  throw new AssignmentError(410, 'ASSIGNMENT_LEGACY_DISABLED', '旧版作业流程已停用，请使用新版练习作业')
}

export async function setManualAssignmentProblemCompletion(_userId: number, _assignmentId: number, _progressId: string, _body: any) {
  return legacyAssignmentProcessDisabled()
}
export async function createAssignmentCorrection(_userId: number, _assignmentId: number, _body: any) {
  return legacyAssignmentProcessDisabled()
}
export async function createAssignmentBatchCorrection(_userId: number, _assignmentId: number, _input: unknown) {
  return legacyAssignmentProcessDisabled()
}

export async function createAssignmentFeedback(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (assignment.status === 'CANCELLED') throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能创建反馈')
  const recipientId = Number(body?.recipientId)
  const assignmentProblemId = body?.assignmentProblemId ? Number(body.assignmentProblemId) : null
  const visibility = enumValue(body?.visibility, new Set(['RECIPIENT', 'INTERNAL']), 'RECIPIENT', '反馈可见性').toLowerCase()
  const content = boundedText(body?.content, 10_000, '反馈内容', 1)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-review:${assignmentId}`}, 0)) IS NULL AS locked`
    const [recipient, problem] = await Promise.all([
      tx.assignmentRecipient.findFirst({ where: { id: recipientId, assignmentId, status: { not: 'REMOVED' } } }),
      assignmentProblemId ? tx.assignmentProblem.findFirst({ where: { id: assignmentProblemId, assignmentId } }) : Promise.resolve(null),
    ])
    if (!recipient || (assignmentProblemId && !problem)) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '反馈对象不属于当前作业')
    const feedback = await tx.assignmentFeedback.create({ data: {
      assignmentId, assignmentProblemId, recipientId, authorUserId: String(userId), visibility, content,
    } })
    await appendEvent(tx, assignmentId, 'assignment.feedback_created', userId, { feedbackId: feedback.id, assignmentProblemId, recipientId, visibility: feedback.visibility })
    return feedback
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export async function adjustAssignmentScore(_userId: number, _assignmentId: number, _body: any) {
  return legacyAssignmentProcessDisabled()
}
export async function reverseAssignmentScoreAdjustment(_userId: number, _assignmentId: number, _adjustmentId: number, _body: any) {
  return legacyAssignmentProcessDisabled()
}

export async function processDueAssignments(now = new Date()) {
  const candidates = await prisma.assignment.findMany({
    where: { status: 'OPEN', workflowVersion: 'PRACTICE_V1', deadlineAt: { not: null, lte: now } },
    select: { id: true }, take: 200,
  })
  let overdue = 0
  for (const candidate of candidates) {
    await prisma.$transaction(async tx => {
      const current = await tx.assignment.findUnique({ where: { id: candidate.id }, select: { status: true, deadlineAt: true } })
      if (!current || current.status !== 'OPEN' || !current.deadlineAt || current.deadlineAt > now) return
      await tx.assignment.update({ where: { id: candidate.id }, data: { status: 'OVERDUE', statusRevision: { increment: 1 } } })
      await appendEvent(tx, candidate.id, 'assignment.overdue', null, { automatic: true, at: now.toISOString() })
      overdue++
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  }
  return { opened: 0, overdue, closed: 0 }
}

export function hashLegacyAssignments(rows: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}
