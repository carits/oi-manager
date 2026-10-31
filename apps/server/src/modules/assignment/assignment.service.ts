import { isAssignmentRequirementSatisfied } from '@oi-manager/contracts'
import { publicDifficultyDto } from '../problem/problem-difficulty-policy'
import { AssignmentBatchCorrectionBodySchema, AssignmentConsolidationBodySchema } from '@oi-manager/contracts'
import crypto from 'node:crypto'
import yaml from 'js-yaml'
import { Prisma, type AssignmentStatus } from '@prisma/client'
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
import { getLocalJudgeReadiness } from '../problem/problem.judge-readiness.service'
import {
  ASSIGNMENT_STATUSES,
  COMPLETION_POLICIES,
  PROBLEM_CATEGORIES,
  assignmentCreateInput,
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

const ASSIGNMENT_PROBLEM_EDITABLE_STATUSES = new Set<AssignmentStatus>(['DRAFT', 'SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED'])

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
  const visibleRecipients = recipients === 'all' ? item.Recipients : recipients === 'none' ? [] : item.Recipients.filter(recipient => recipient.userId === recipients)
  const problemsEditable = ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(item.status)
  const { archivedAt: _archivedAt, ...publicItem } = item
  return {
    ...publicItem,
    creator: assignmentCreatorIdentity(item.CreatorMembership),
    _count: undefined,
    Problems: item.Problems.map(({ judgeConfigSnapshot: _judgeConfigSnapshot, settings, ...problem }) => ({
      ...problem,
      ...readAssignmentProblemSnapshot(settings, problem.Problem.title),
      Problem: publicDifficultyDto(problem.Problem),
    })),
    Recipients: visibleRecipients.map(({ Membership: _membership, ...recipient }) => ({
      ...recipient, User: assignmentRecipientIdentity({ ...recipient, Membership: _membership }, item.organizationId),
    })),
    editable: item.status === 'DRAFT',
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
    prisma.assignmentCorrection.findMany({
      where: { assignmentId: { in: assignmentIds }, recipientId: { in: recipients.map(item => item.id) }, status: { in: ['NEEDS_CORRECTION', 'CORRECTING'] }, OR: [{ dueAt: null }, { dueAt: { gte: new Date() } }] },
      select: { assignmentId: true, recipientId: true },
    }),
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
  return prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } })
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
        ...(manager ? permission.status === 'DRAFT' ? {} : { take: 40 } : { where: { userId, status: { not: 'REMOVED' } } }),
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

async function evaluateAutomaticCorrections(
  tx: Prisma.TransactionClient,
  assignmentId: number,
  trigger: 'DUE' | 'CLOSE' | 'REVIEW',
  actorUserId: number | null,
) {
  const assignment = await tx.assignment.findUnique({
    where: { id: assignmentId }, include: { Problems: { where: { removedAt: null } } },
  })
  if (!assignment) return 0
  let createdCount = 0
  let cursor: number | undefined
  for (;;) {
    const recipients = await tx.assignmentRecipient.findMany({
      where: { assignmentId, status: { notIn: ['REMOVED', 'EXEMPT'] }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' }, take: 50,
      include: { Progress: true, Overrides: { where: { revokedAt: null }, orderBy: { createdAt: 'desc' }, take: 1 } },
    })
    if (!recipients.length) break
    const candidates: Prisma.AssignmentCorrectionCreateManyInput[] = []
    for (const recipient of recipients) {
      const policy = recipient.Overrides[0]?.correctionPolicy ?? assignment.correctionPolicy
      if (policy === 'NONE' || policy === 'TEACHER_ASSIGNED') continue
      const progressByProblem = new Map(recipient.Progress.map(item => [item.assignmentProblemId, item]))
      for (const problem of assignment.Problems) {
        const progress = progressByProblem.get(problem.id)
        const result = String(progress?.bestVerdict || '').toLowerCase()
        const accepted = result === 'accepted' || result === 'ac'
        const incomplete = !progress || !['COMPLETED', 'EXEMPT'].includes(progress.learningStatus)
        const needsCorrection = policy === 'BELOW_TARGET'
          ? (progress?.finalScore ?? progress?.bestScore ?? 0) < problem.targetScore
          : policy === 'NON_AC' ? !accepted : incomplete
        if (!needsCorrection) continue
        candidates.push({
          assignmentId, assignmentProblemId: problem.id, recipientId: recipient.id,
          assignedBy: 'system', source: 'policy', policyCode: policy,
          policyEvaluationKey: `assignment-correction:v1:${assignment.id}:${recipient.id}:${problem.id}:${policy}`,
          policyEvaluatedAt: new Date(), reason: `由作业订正策略 ${policy} 自动创建`,
          requiredScore: problem.targetScore, dueAt: assignment.correctionDueAt,
        })
      }
    }
    // 持有既有作业事务锁；每批读取幂等键、创建任务并同步进度，避免逐格往返。
    for (let offset = 0; offset < candidates.length; offset += 200) {
      const batch = candidates.slice(offset, offset + 200)
      const existing = await tx.assignmentCorrection.findMany({
        where: { policyEvaluationKey: { in: batch.map(item => item.policyEvaluationKey!) } },
        select: { policyEvaluationKey: true },
      })
      const keys = new Set(existing.map(item => item.policyEvaluationKey))
      const missing = batch.filter(item => !keys.has(item.policyEvaluationKey!))
      if (!missing.length) continue
      const created = await tx.assignmentCorrection.createMany({ data: missing })
      const cells = missing.map(item => ({ recipientId: item.recipientId, assignmentProblemId: item.assignmentProblemId }))
      await tx.assignmentProblemProgress.createMany({
        data: cells.map(cell => ({ ...cell, assignmentId, correctionStatus: 'NEEDS_CORRECTION' as const })),
        skipDuplicates: true,
      })
      await tx.assignmentProblemProgress.updateMany({
        where: { assignmentId, OR: cells }, data: { correctionStatus: 'NEEDS_CORRECTION' },
      })
      createdCount += created.count
    }
    cursor = recipients[recipients.length - 1].id
  }
  if (createdCount > 0) {
    await appendEvent(tx, assignmentId, 'assignment.corrections_evaluated', actorUserId, { trigger, createdCount })
  }
  return createdCount
}

export async function createAssignment(userId: number, body: any) {
  const organizationId = Number(body?.organizationId || 0)
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) throw new AssignmentError(422, 'ASSIGNMENT_SCOPE_REQUIRED', '必须选择学校')
  const teamId = body?.teamId ? Number(body.teamId) : null
  const membership = await assertCreatePermission(userId, organizationId, teamId)
  const data = assignmentCreateInput(body)
  const assignment = await prisma.$transaction(async tx => {
    const created = await tx.assignment.create({
      data: { ...data as any, organizationId, teamId, createdByMembershipId: membership.id, eventSeq: 1 },
      include: ASSIGNMENT_INCLUDE,
    })
    await tx.assignmentEvent.create({ data: { assignmentId: created.id, seq: 1, type: 'assignment.created', actorUserId: String(userId), payload: { organizationId, teamId } } })
    return created
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment(assignment)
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
  if (statusGroup && !['active', 'upcoming', 'draft', 'finished', 'all'].includes(statusGroup)) {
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
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          OR: [{ publishAt: null }, { publishAt: { lte: now } }],
        },
      ],
    }),
  }
  const groupedStatuses: AssignmentStatus[] | undefined = statusGroup === 'active'
    ? ['OPEN', 'OVERDUE']
    : statusGroup === 'upcoming'
      ? ['SCHEDULED']
      : statusGroup === 'draft'
      ? ['DRAFT']
      : statusGroup === 'finished'
        ? ['CLOSED', 'REVIEWING', 'RELEASED', 'CANCELLED']
        : undefined
  const where: Prisma.AssignmentWhereInput = {
    AND: [
      baseWhere,
      ...(status ? [{ status }] : groupedStatuses ? [{ status: { in: groupedStatuses } }] : []),
    ],
  }
  const [total, rows, statusGroups] = await Promise.all([
    prisma.assignment.count({ where }),
    prisma.assignment.findMany({ where, include: { ...ASSIGNMENT_INCLUDE, Problems: { ...ASSIGNMENT_INCLUDE.Problems, where: { id: -1 } }, Recipients: { ...ASSIGNMENT_INCLUDE.Recipients, where: { id: -1 } }, _count: { select: { Problems: { where: { removedAt: null } }, Recipients: { where: { status: { not: 'REMOVED' } } } } } }, orderBy: [{ openAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.assignment.groupBy({ by: ['status'], where: baseWhere, _count: { _all: true } }),
  ])
  const personalProgress = await loadPersonalAssignmentProgress(userId, rows.map(row => row.id))
  return {
    items: rows.map(row => {
      const item = serializeAssignment(row, 'none')
      const progress = personalProgress.get(row.id)
      return progress ? { ...item, personalProgress: progress } : item
    }),
    pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    statusCounts: Object.fromEntries(statusGroups.map(item => [item.status, item._count._all])),
  }
}

export async function getAssignment(userId: number, assignmentId: number) {
  const assignment = await assertAccess(userId, assignmentId)
  return serializeAssignment(assignment, await canManageAssignment(userId, assignment) ? 'all' : userId)
}

export async function getAssignmentWorkspace(userId: number, assignmentId: number) {
  const assignment = await assertAccess(userId, assignmentId)
  const manager = await canManageAssignment(userId, assignment)
  const recipient = manager ? null : assignment.Recipients.find(item => item.userId === userId && item.status !== 'REMOVED')
  const recipientIds = manager ? assignment.Recipients.map(item => item.id) : recipient ? [recipient.id] : []
  const [progress, corrections, feedback, gradeSnapshots, adjustments] = await Promise.all([
    prisma.assignmentProblemProgress.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { updatedAt: 'desc' } }),
    prisma.assignmentCorrection.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { createdAt: 'desc' } }),
    prisma.assignmentFeedback.findMany({ where: { assignmentId, recipientId: { in: recipientIds }, ...(manager ? {} : { visibility: 'recipient' }) }, orderBy: { createdAt: 'desc' } }),
    prisma.assignmentGradeSnapshot.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: [{ createdAt: 'desc' }, { revision: 'desc' }] }),
    manager
      ? prisma.assignmentScoreAdjustment.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { createdAt: 'asc' } })
      : Promise.resolve([]),
  ])
  const managerProgress = manager
    ? summarizeAssignmentProgress(assignment, progress, adjustments)
    : null
  return { canManage: manager, assignment: serializeAssignment(assignment, manager ? 'all' : userId), progress, managerProgress, corrections, feedback, gradeSnapshots,
    ...(manager && assignment.status !== 'DRAFT' ? { recipientPagination: { page: 1, pageSize: 40, total: assignment._count.Recipients, totalPages: Math.ceil(assignment._count.Recipients / 40) } } : {}),
  }
}

export async function getAssignmentSolutions(userId: number, assignmentId: number) {
  const assignment = await assertAccess(userId, assignmentId)
  const manager = await canManageAssignment(userId, assignment)
  const now = new Date()
  const visible = manager
    || assignment.solutionReleasePolicy === 'AFTER_DUE' && now >= assignment.dueAt
    || assignment.solutionReleasePolicy === 'AFTER_CLOSE' && now >= assignment.closeAt
    || assignment.solutionReleasePolicy === 'AFTER_RELEASE' && assignment.status === 'RELEASED'
  if (!visible || assignment.solutionReleasePolicy === 'NEVER') return { visible: false, solutions: [] }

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
  const assignment = await assertManage(userId, assignmentId)
  if (assignment.status !== 'DRAFT') throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业发布后不能修改基本配置')
  const expectedRevision = clientRevision(body)
  const merged = assignmentCreateInput({
    title: body?.title ?? assignment.title,
    description: body?.description === undefined ? assignment.description : body.description,
    learningObjectives: body?.learningObjectives === undefined ? assignment.learningObjectives : body.learningObjectives,
    rosterMode: body?.rosterMode ?? assignment.rosterMode,
    gradingPolicy: body?.gradingPolicy ?? assignment.gradingPolicy,
    latePolicy: body?.latePolicy ?? assignment.latePolicy,
    correctionPolicy: body?.correctionPolicy ?? assignment.correctionPolicy,
    solutionReleasePolicy: body?.solutionReleasePolicy ?? assignment.solutionReleasePolicy,
    latePenaltyPercent: body?.latePenaltyPercent ?? assignment.latePenaltyPercent,
    baseScoreMax: body?.baseScoreMax ?? assignment.baseScoreMax,
    optionalScoringPolicy: body?.optionalScoringPolicy ?? assignment.optionalScoringPolicy,
    optionalBestCount: body?.optionalBestCount ?? assignment.optionalBestCount,
    optionalBonusMax: body?.optionalBonusMax ?? assignment.optionalBonusMax,
    challengeScoringPolicy: body?.challengeScoringPolicy ?? assignment.challengeScoringPolicy,
    challengeBonusMax: body?.challengeBonusMax ?? assignment.challengeBonusMax,
    publishAt: body?.publishAt === undefined ? assignment.publishAt : body.publishAt,
    openAt: body?.openAt ?? assignment.openAt,
    dueAt: body?.dueAt ?? assignment.dueAt,
    closeAt: body?.closeAt ?? assignment.closeAt,
    correctionDueAt: body?.correctionDueAt === undefined ? assignment.correctionDueAt : body.correctionDueAt,
  })
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    const updated = await tx.assignment.updateMany({ where: { id: assignmentId, status: 'DRAFT', statusRevision: expectedRevision }, data: { ...merged as any, statusRevision: { increment: 1 } } })
    if (updated.count !== 1) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    await appendEvent(tx, assignmentId, 'assignment.updated', userId)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

export async function replaceAssignmentProblems(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (!ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业结束后不能修改题目')
  const expectedRevision = clientRevision(body)
  const rows = body?.problems
  const problemIds = validateProblemRows(rows).map(value => Number(value)).filter(Number.isSafeInteger)
  const problems = await prisma.problem.findMany({
    where: { id: { in: problemIds }, status: { not: 'archived' } },
    include: { TestSetSlots: { where: { slot: 'STABLE' } } },
  })
  const problemMap = new Map(problems.map(problem => [problem.id, problem]))
  for (const problem of problems) {
    const readiness = await getLocalJudgeReadiness(problem.id)
    if (!readiness.ready) {
      const failed = readiness.checks.find(check => !check.passed)
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_NOT_READY', `题目 ${problem.problemId} 暂不可用于发布${failed?.focus ? `（${failed.focus}）` : ''}`, { problemId: problem.id })
    }
  }
  const account = await globalAccount(userId)
  const normalized = rows.map((row: any, index: number) => {
    const problem = problemMap.get(Number(row.problemId))
    if (!problem || (account?.role !== 'super_admin' && problem.ownerId !== userId && !(problem.libraryScope === 'platform' && problem.status === 'published') && !(problem.libraryScope === 'school' && problem.organizationId === assignment.organizationId && problem.status === 'published'))) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROBLEM_UNAVAILABLE', `第 ${index + 1} 道题不可用`)
    }
    const stable = problem.TestSetSlots[0]
    if (!stable) throw new AssignmentError(422, 'ASSIGNMENT_TEST_DATA_UNAVAILABLE', `第 ${index + 1} 道题没有 Stable 测试数据`)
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
      settings: row.settings === undefined ? undefined : JSON.parse(JSON.stringify(row.settings)),
    }
  })
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    const current = await tx.assignment.findUnique({ where: { id: assignmentId }, select: { status: true, statusRevision: true } })
    if (!current || !ASSIGNMENT_PROBLEM_EDITABLE_STATUSES.has(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业已取消，不能修改题目')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    const existing = await tx.assignmentProblem.findMany({ where: { assignmentId, removedAt: null }, select: { id: true, problemId: true, category: true, required: true, maxScore: true, targetScore: true, weight: true, completionPolicy: true } })
    const existingByProblem = new Map(existing.map(item => [item.problemId, item.id]))
    if (current.status !== 'DRAFT' && current.status !== 'SCHEDULED') {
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
          ...(current.status === 'DRAFT' ? {} : { settings: assignmentProblemSnapshotSettings(null, source.title, source.ProblemStatement) }),
        } })
        kept.add(created.id)
        newProblemIds.push(created.id)
        addedCanonicalProblemIds.push(row.problemId)
      }
    }
    const removed = existing.filter(item => !kept.has(item.id))
    if (removed.length) await tx.assignmentProblem.updateMany({ where: { assignmentId, id: { in: removed.map(item => item.id) } }, data: { removedAt: new Date() } })
    if (current.status !== 'DRAFT') {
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
  if (!['DRAFT', 'SCHEDULED'].includes(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业开始后不能修改名单')
  const expectedRevision = clientRevision(body)
  const userIds: number[] = [...new Set<number>((Array.isArray(body?.userIds) ? body.userIds : []).map((id: unknown) => Number(id)).filter(Number.isSafeInteger))]
  if (!userIds.length || userIds.length > 5000) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '作业名单必须包含 1～5000 名成员')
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
    if (!current || !['DRAFT', 'SCHEDULED'].includes(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业开始后不能修改名单')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    const existing = await tx.assignmentRecipient.findMany({ where: { assignmentId }, select: { id: true, userId: true } })
    const existingByUser = new Map(existing.map(item => [item.userId, item.id]))
    for (const targetUserId of userIds) {
      const data = { membershipId: membershipByUser.get(targetUserId)!, source: 'explicit', status: 'ASSIGNED' as const, dueAtEffective: assignment.dueAt, closeAtEffective: assignment.closeAt, exemptReason: null }
      const id = existingByUser.get(targetUserId)
      if (id) await tx.assignmentRecipient.update({ where: { id }, data })
      else await tx.assignmentRecipient.create({ data: { assignmentId, userId: targetUserId, ...data } })
    }
    await tx.assignmentRecipient.deleteMany({ where: { assignmentId, userId: { notIn: userIds } } })
    await tx.assignment.update({ where: { id: assignmentId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, assignmentId, 'assignment.roster_replaced', userId, { recipientCount: userIds.length })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

/**
 * The assignment editor is deliberately one server boundary. The legacy
 * endpoints remain available for old clients, but new clients cannot leave a
 * partially saved basic/problem/roster edit behind.
 */
export async function updateAssignmentEditor(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (assignment.status === 'CANCELLED') throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '已取消的作业不能编辑')
  const expectedRevision = clientRevision(body)
  const basic = body?.basic || {}
  const schedule = body?.schedule || {}
  const rules = body?.rules || {}
  const flat = { ...basic, ...schedule, ...rules }
  const started = !['DRAFT', 'SCHEDULED'].includes(assignment.status)
  if (started) {
    const lockedFields = ['publishAt', 'openAt', 'rosterMode', 'gradingPolicy', 'latePolicy', 'correctionPolicy', 'solutionReleasePolicy', 'latePenaltyPercent', 'baseScoreMax', 'optionalScoringPolicy', 'optionalBestCount', 'optionalBonusMax', 'challengeScoringPolicy', 'challengeBonusMax']
    for (const field of lockedFields) {
      if (flat[field] !== undefined && String(flat[field] ?? '') !== String((assignment as any)[field] ?? '')) {
        throw new AssignmentError(409, 'ASSIGNMENT_FIELD_LOCKED', '作业已开始，评分规则和开放方式不能修改')
      }
    }
    for (const field of ['dueAt', 'closeAt', 'correctionDueAt']) {
      if (flat[field] === undefined || flat[field] === null || flat[field] === '') continue
      const next = new Date(String(flat[field])).getTime()
      const previous = (assignment as any)[field] ? new Date((assignment as any)[field]).getTime() : null
      if (!Number.isFinite(next) || (previous != null && next < previous)) {
        throw new AssignmentError(409, 'ASSIGNMENT_TIME_LOCKED', '作业已开始，截止、关闭和订正时间只能向后延长')
      }
    }
    if (body?.roster !== undefined) throw new AssignmentError(409, 'ASSIGNMENT_ROSTER_LOCKED', '作业已开始，学生名单不能替换')
  }
  const merged = assignmentCreateInput({
    title: flat.title ?? assignment.title,
    description: flat.description === undefined ? assignment.description : flat.description,
    learningObjectives: flat.learningObjectives === undefined ? assignment.learningObjectives : flat.learningObjectives,
    rosterMode: flat.rosterMode ?? assignment.rosterMode,
    gradingPolicy: flat.gradingPolicy ?? assignment.gradingPolicy,
    latePolicy: flat.latePolicy ?? assignment.latePolicy,
    correctionPolicy: flat.correctionPolicy ?? assignment.correctionPolicy,
    solutionReleasePolicy: flat.solutionReleasePolicy ?? assignment.solutionReleasePolicy,
    latePenaltyPercent: flat.latePenaltyPercent ?? assignment.latePenaltyPercent,
    baseScoreMax: flat.baseScoreMax ?? assignment.baseScoreMax,
    optionalScoringPolicy: flat.optionalScoringPolicy ?? assignment.optionalScoringPolicy,
    optionalBestCount: flat.optionalBestCount ?? assignment.optionalBestCount,
    optionalBonusMax: flat.optionalBonusMax ?? assignment.optionalBonusMax,
    challengeScoringPolicy: flat.challengeScoringPolicy ?? assignment.challengeScoringPolicy,
    challengeBonusMax: flat.challengeBonusMax ?? assignment.challengeBonusMax,
    publishAt: flat.publishAt === undefined ? assignment.publishAt : flat.publishAt,
    openAt: flat.openAt ?? assignment.openAt,
    dueAt: flat.dueAt ?? assignment.dueAt,
    closeAt: flat.closeAt ?? assignment.closeAt,
    correctionDueAt: flat.correctionDueAt === undefined ? assignment.correctionDueAt : flat.correctionDueAt,
  })
  const hasBasicChanges = Object.entries(merged as Record<string, unknown>).some(([key, value]) => String(value ?? '') !== String((assignment as any)[key] ?? ''))
  let revision = expectedRevision
  let latest = assignment
  if (hasBasicChanges) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
      const updated = await tx.assignment.updateMany({ where: { id: assignmentId, status: assignment.status, statusRevision: revision }, data: { ...merged as any, statusRevision: { increment: 1 } } })
      if (updated.count !== 1) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新后重试')
      await appendEvent(tx, assignmentId, 'assignment.editor_updated', userId, { sections: Object.keys(body || {}).filter(key => key !== 'expectedRevision') })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    latest = (await loadAssignment(assignmentId))!
    revision = latest.statusRevision
  }
  if (Array.isArray(body?.problems)) {
    await replaceAssignmentProblems(userId, assignmentId, { expectedRevision: revision, problems: body.problems })
    revision = ((await loadAssignment(assignmentId))!).statusRevision
  }
  if (body?.roster && Array.isArray(body.roster.userIds)) {
    await replaceAssignmentRoster(userId, assignmentId, { expectedRevision: revision, userIds: body.roster.userIds })
  }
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
    const readiness = await getLocalJudgeReadiness(item.problemId, item.stableFencingToken ?? undefined)
    if (!readiness.ready) {
      const failed = readiness.checks.find(check => !check.passed)
      issues.push({ path: `problems.${index}`, code: 'ASSIGNMENT_PROBLEM_NOT_READY', message: `第 ${index + 1} 道题暂不可用于发布${failed?.focus ? `（${failed.focus}）` : ''}`, problemId: item.problemId, problemIndex: index })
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

export async function publishAssignment(userId: number, assignmentId: number, expectedRevision: number) {
  await requireAssignmentManagementScope(userId, assignmentId)
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new AssignmentError(422, 'ASSIGNMENT_REVISION_REQUIRED', '必须提供有效的 expectedRevision')
  const preflight = await loadAssignment(assignmentId)
  if (!preflight) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
  const readinessIssues = await validateAssignmentReadiness(preflight)
  if (readinessIssues.length) throw new AssignmentError(422, 'ASSIGNMENT_READINESS_BLOCKED', '作业发布检查未通过', { issues: readinessIssues })
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    let assignment = await tx.assignment.findUnique({ where: { id: assignmentId }, include: ASSIGNMENT_INCLUDE })
    if (!assignment) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    if (assignment.status !== 'DRAFT') throw new AssignmentError(409, 'ASSIGNMENT_FROZEN', '作业已经发布或取消')
    if (assignment.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    if (assignment.rosterMode === 'DYNAMIC') {
      const recipients = await dynamicRecipients(tx, assignment)
      if (!recipients.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_STRUCTURE', '动态名单当前没有可分配学生')
      await tx.assignmentRecipient.createMany({ data: recipients.map(recipient => ({ assignmentId, userId: recipient.userId, membershipId: recipient.id, source: 'dynamic_publish', dueAtEffective: assignment!.dueAt, closeAtEffective: assignment!.closeAt })), skipDuplicates: true })
      assignment = (await tx.assignment.findUnique({ where: { id: assignmentId }, include: ASSIGNMENT_INCLUDE }))!
    }
    const sourceProblems = await tx.problem.findMany({
      where: { id: { in: assignment.Problems.map(problem => problem.problemId) } },
      select: {
        id: true,
        title: true,
        ProblemStatement: {
          where: { type: 'statement', isVisible: true },
          orderBy: [{ language: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, format: true, language: true, content: true, fileUrl: true },
        },
      },
    })
    const sourceByProblem = new Map(sourceProblems.map(problem => [problem.id, problem]))
    for (const assignmentProblem of assignment.Problems) {
      const source = sourceByProblem.get(assignmentProblem.problemId)
      if (!source) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_STRUCTURE', '作业题目已不存在，无法固定题面')
      await tx.assignmentProblem.update({
        where: { id: assignmentProblem.id },
        data: { settings: assignmentProblemSnapshotSettings(assignmentProblem.settings, source.title, source.ProblemStatement) },
      })
    }
    assignment = (await tx.assignment.findUnique({ where: { id: assignmentId }, include: ASSIGNMENT_INCLUDE }))!
    const stableSlots = await tx.problemTestSetSlot.findMany({
      where: { problemId: { in: assignment.Problems.map(problem => problem.problemId) }, slot: 'STABLE' },
      select: { problemId: true, fencingToken: true, graphHash: true, datasetManifestHash: true },
    })
    const stableByProblem = new Map(stableSlots.map(slot => [slot.problemId, slot]))
    for (const item of assignment.Problems) {
      const slot = stableByProblem.get(item.problemId)
      if (!slot || (item.stableFencingToken != null && item.stableFencingToken !== slot.fencingToken) || (item.stableGraphHash != null && item.stableGraphHash !== slot.graphHash) || (item.stableManifestHash != null && item.stableManifestHash !== slot.datasetManifestHash)) {
        throw new AssignmentError(409, 'ASSIGNMENT_READINESS_STALE', '正式测试数据已变化，请重新检查并保存题目')
      }
    }
    const issues = validateAssignmentForPublish(assignment)
    if (issues.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_STRUCTURE', '作业发布检查未通过', { issues })
    await tx.assignmentProblemProgress.createMany({ data: assignment.Recipients.map(recipient => assignment!.Problems.map(problem => ({ assignmentId, assignmentProblemId: problem.id, recipientId: recipient.id }))).flat(), skipDuplicates: true })
    const now = new Date()
    const status: AssignmentStatus = now < assignment.openAt ? 'SCHEDULED' : now < assignment.dueAt ? 'OPEN' : now < assignment.closeAt ? 'OVERDUE' : 'CLOSED'
    const claimed = await tx.assignment.updateMany({ where: { id: assignmentId, status: 'DRAFT', statusRevision: expectedRevision }, data: { status, publishedAt: now, ...(status === 'CLOSED' ? { closedAt: now } : {}), statusRevision: { increment: 1 } } })
    if (claimed.count !== 1) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已被其他管理员修改，请刷新')
    await appendEvent(tx, assignmentId, 'assignment.published', userId, { status, problemCount: assignment.Problems.length, recipientCount: assignment.Recipients.length })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000 })
  return serializeAssignment((await loadAssignment(assignmentId))!)
}

const MANUAL_TRANSITIONS: Record<string, { from: AssignmentStatus[]; to: AssignmentStatus }> = {
  close: { from: ['OPEN', 'OVERDUE'], to: 'CLOSED' },
  review: { from: ['CLOSED'], to: 'REVIEWING' },
  release: { from: ['CLOSED', 'REVIEWING'], to: 'RELEASED' },
  cancel: { from: ['DRAFT', 'SCHEDULED', 'OPEN', 'OVERDUE'], to: 'CANCELLED' },
}

export async function transitionAssignment(userId: number, assignmentId: number, action: string, expectedRevision: number) {
  await requireAssignmentManagementScope(userId, assignmentId)
  const transition = MANUAL_TRANSITIONS[action]
  if (!transition) throw new AssignmentError(422, 'ASSIGNMENT_TRANSITION_INVALID', '不支持的作业状态操作')
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new AssignmentError(422, 'ASSIGNMENT_REVISION_REQUIRED', '必须提供有效的 expectedRevision')
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
    const current = await tx.assignment.findUnique({ where: { id: assignmentId }, select: { status: true, statusRevision: true } })
    if (!current) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    if (current.statusRevision !== expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业状态已变化，请刷新')
    if (!transition.from.includes(current.status)) throw new AssignmentError(409, 'ASSIGNMENT_TRANSITION_INVALID', `当前状态 ${current.status} 不能执行该操作`)
    const now = new Date()
    const timestamps = transition.to === 'CLOSED' ? { closedAt: now } : transition.to === 'RELEASED' ? { releasedAt: now } : transition.to === 'CANCELLED' ? { cancelledAt: now } : {}
    await tx.assignment.update({ where: { id: assignmentId }, data: { status: transition.to, ...timestamps, statusRevision: { increment: 1 } } })
    if (transition.to === 'CLOSED') {
      await evaluateAutomaticCorrections(tx, assignmentId, 'CLOSE', userId)
      await createGradeSnapshots(tx, assignmentId, 'CLOSE', String(userId))
    }
    if (transition.to === 'REVIEWING') await evaluateAutomaticCorrections(tx, assignmentId, 'REVIEW', userId)
    if (transition.to === 'RELEASED') await createGradeSnapshots(tx, assignmentId, 'FINAL_RELEASE', String(userId))
    await appendEvent(tx, assignmentId, `assignment.${action}`, userId, { from: current.status, to: transition.to })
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
  const now = new Date()
  if (assignment.status === 'CANCELLED' || assignment.status === 'DRAFT' || now < assignment.openAt) throw new AssignmentError(409, 'ASSIGNMENT_NOT_OPEN', '作业尚未开放')
  const correction = await prisma.assignmentCorrection.findFirst({ where: { assignmentId, assignmentProblemId, recipientId: recipient.id, status: { in: ['NEEDS_CORRECTION', 'CORRECTING'] }, OR: [{ dueAt: null }, { dueAt: { gte: now } }] }, orderBy: { createdAt: 'desc' } })
  if (recipient.status === 'COMPLETED' && !correction) throw new AssignmentError(403, 'ASSIGNMENT_RECIPIENT_REQUIRED', '作业已完成，当前没有可提交的订正任务')
  if (correction) {
    if (['RELEASED'].includes(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_CLOSED', '成绩已发布，订正提交已关闭')
  } else if (['CLOSED', 'REVIEWING', 'RELEASED'].includes(assignment.status) || now > recipient.closeAtEffective) {
    throw new AssignmentError(409, 'ASSIGNMENT_CLOSED', '作业已关闭提交')
  }
  const submissionPhase = correction ? 'CORRECTION' : now > recipient.dueAtEffective ? 'LATE' : 'ORIGINAL'
  if (submissionPhase === 'LATE' && assignment.latePolicy === 'DISALLOW') throw new AssignmentError(409, 'ASSIGNMENT_LATE_SUBMISSION_DISALLOWED', '本作业不允许迟交')
  const language = boundedText(body?.language, 30, '语言', 1)
  let io
  try {
    io = requireStandardSubmissionIo(body || {})
  } catch (error) {
    if (error instanceof SubmissionIoError) throw new AssignmentError(422, error.code, error.message)
    throw error
  }
  const choices = await resolveAssignmentLanguages(problem.problemId, problem.Problem.allowedLanguages)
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
  if (correction?.status === 'NEEDS_CORRECTION') await prisma.assignmentCorrection.updateMany({ where: { id: correction.id, status: 'NEEDS_CORRECTION' }, data: { status: 'CORRECTING' } })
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
    const originals = submissions.filter(item => item.submissionPhase !== 'CORRECTION')
    const corrections = submissions.filter(item => item.submissionPhase === 'CORRECTION')
    const scoreOf = (item: typeof submissions[number]) => normalizedScore(item, problem)
    const bestOf = (items: typeof submissions) => items.reduce<typeof submissions[number] | null>((best, item) => !best || scoreOf(item) > scoreOf(best) ? item : best, null)
    let selectedOriginal: typeof submissions[number] | null = null
    if (assignment.gradingPolicy === 'LATEST') selectedOriginal = originals.at(-1) || null
    else if (assignment.gradingPolicy === 'FIRST_TARGET_MET') selectedOriginal = originals.find(item => scoreOf(item) >= problem.targetScore) || bestOf(originals)
    else if (assignment.gradingPolicy === 'BEST_BEFORE_DUE') selectedOriginal = bestOf(originals.filter(item => item.submissionPhase === 'ORIGINAL'))
    else selectedOriginal = bestOf(originals)
    const activeCorrection = await tx.assignmentCorrection.findFirst({
      where: { assignmentId: assignment.id, assignmentProblemId: problem.id, recipientId: recipient.id, status: { in: ['NEEDS_CORRECTION', 'CORRECTING'] } },
      orderBy: { createdAt: 'desc' },
    })
    const correctionAttempts = activeCorrection ? corrections.filter(item => item.createdAt >= activeCorrection.createdAt) : corrections
    const selectedCorrection = bestOf(correctionAttempts)
    let originalScore = selectedOriginal ? scoreOf(selectedOriginal) : null
    if (originalScore !== null && selectedOriginal?.submissionPhase === 'LATE' && assignment.latePolicy === 'ALLOW_WITH_PENALTY') originalScore = Math.floor(originalScore * (100 - (assignment.latePenaltyPercent || 0)) / 100)
    const correctionScore = selectedCorrection ? scoreOf(selectedCorrection) : null
    const finalScore = assignment.gradingPolicy === 'MANUAL' ? null : Math.max(originalScore ?? 0, correctionScore ?? 0)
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
    const correctionSatisfied = Boolean(activeCorrection && selectedCorrection && correctionScore !== null && correctionScore >= (activeCorrection.requiredScore ?? problem.targetScore))
    const previousCorrection = await tx.assignmentCorrection.findFirst({
      where: { assignmentId: assignment.id, assignmentProblemId: problem.id, recipientId: recipient.id, status: { in: ['CORRECTED', 'WAIVED', 'EXPIRED'] } },
      orderBy: { updatedAt: 'desc' },
    })
    const correctionStatus = correctionSatisfied ? 'CORRECTED' : activeCorrection && selectedCorrection ? 'CORRECTING' : activeCorrection ? activeCorrection.status : previousCorrection?.status || 'NONE'
    await tx.assignmentProblemProgress.upsert({
      where: { assignmentProblemId_recipientId: { assignmentProblemId: problem.id, recipientId: recipient.id } },
      create: { assignmentId: assignment.id, assignmentProblemId: problem.id, recipientId: recipient.id, correctionStatus, ...common },
      update: { correctionStatus, ...common },
    })
    if (correctionSatisfied && activeCorrection) await tx.assignmentCorrection.update({ where: { id: activeCorrection.id }, data: { status: 'CORRECTED', completedAt: new Date() } })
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

export async function setManualAssignmentProblemCompletion(userId: number, assignmentId: number, progressId: string, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (['DRAFT', 'CANCELLED'].includes(assignment.status)) {
    throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能人工确认完成情况')
  }
  const completed = body?.completed
  if (typeof completed !== 'boolean') throw new AssignmentError(422, 'MANUAL_COMPLETION_INVALID', 'completed 必须是布尔值')
  const expectedVersion = Number(body?.expectedVersion)
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw new AssignmentError(422, 'MANUAL_COMPLETION_VERSION_REQUIRED', '必须提供有效的 expectedVersion')
  const reason = boundedText(body?.reason, 2000, '人工完成说明', 1)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-review:${assignmentId}`}, 0)) IS NULL AS locked`
    const progress = await tx.assignmentProblemProgress.findFirst({
      where: { id: progressId, assignmentId },
      include: { AssignmentProblem: { select: { completionPolicy: true } } },
    })
    if (!progress) throw new AssignmentError(404, 'ASSIGNMENT_PROGRESS_NOT_FOUND', '作业进度不存在')
    if (progress.AssignmentProblem.completionPolicy !== 'MANUAL') {
      throw new AssignmentError(422, 'MANUAL_COMPLETION_UNSUPPORTED', '该题未使用人工完成条件')
    }
    if (progress.attemptCount < 1) {
      throw new AssignmentError(409, 'MANUAL_COMPLETION_REQUIRES_SUBMISSION', '学生首次提交后才能人工确认完成')
    }
    const fallbackStatus = progress.targetMetAt
      ? 'TARGET_MET' as const
      : progress.attemptCount > 0
        ? 'SUBMITTED' as const
        : 'NOT_STARTED' as const
    const updated = await tx.assignmentProblemProgress.updateMany({
      where: { id: progress.id, manualCompletionVersion: expectedVersion },
      data: {
        learningStatus: completed ? 'COMPLETED' : fallbackStatus,
        completedAt: completed ? new Date() : null,
        manualCompletedAt: completed ? new Date() : null,
        manualCompletedByUserId: userId,
        manualCompletionReason: reason,
        manualCompletionVersion: { increment: 1 },
      },
    })
    if (updated.count !== 1) throw new AssignmentError(409, 'ASSIGNMENT_PROGRESS_STALE', '完成状态已被其他管理员修改，请刷新')
    await recomputeRecipientCompletion(tx, assignmentId, progress.recipientId)
    await appendEvent(tx, assignmentId, completed ? 'assignment.progress_manually_completed' : 'assignment.progress_manual_completion_revoked', userId, {
      progressId: progress.id,
      assignmentProblemId: progress.assignmentProblemId,
      recipientId: progress.recipientId,
      expectedVersion,
      reason,
    })
    return tx.assignmentProblemProgress.findUniqueOrThrow({ where: { id: progress.id } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export async function createAssignmentCorrection(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (['DRAFT', 'CANCELLED'].includes(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能布置订正')
  const assignmentProblemId = Number(body?.assignmentProblemId)
  const recipientId = Number(body?.recipientId)
  const dueAt = optionalDate(body?.dueAt, '订正截止时间')
  const reason = body?.reason ? boundedText(body.reason, 2000, '订正说明') : null
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-review:${assignmentId}`}, 0)) IS NULL AS locked`
    const [problem, recipient] = await Promise.all([
      tx.assignmentProblem.findFirst({ where: { id: assignmentProblemId, assignmentId } }),
      tx.assignmentRecipient.findFirst({ where: { id: recipientId, assignmentId, status: { not: 'REMOVED' } } }),
    ])
    if (!problem || !recipient) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '订正对象不属于当前作业')
    const requiredScore = boundedInteger(body?.requiredScore, 0, problem.maxScore, '订正目标分', problem.targetScore)
    return (await assignCorrection(tx, userId, { assignmentId, assignmentProblemId, recipientId, reason, dueAt, requiredScore }, false)).correction
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

/** 单人和批量入口共用同一订正写入，不能覆盖已有目标分、意见和历史。 */
async function assignCorrection(tx: Prisma.TransactionClient, userId: number, data: {
  assignmentId: number; assignmentProblemId: number; recipientId: number; reason: string | null; dueAt: Date | null; requiredScore: number
}, skipActive: boolean) {
  const { assignmentId, assignmentProblemId, recipientId, requiredScore } = data
  const active = await tx.assignmentCorrection.findFirst({ where: { assignmentId, assignmentProblemId, recipientId, status: { in: ['NEEDS_CORRECTION', 'CORRECTING'] } } })
  if (active) {
    if (!skipActive) throw new AssignmentError(409, 'ASSIGNMENT_CORRECTION_ACTIVE', '该学生在此题已有未完成的订正任务')
    return { correction: active, status: 'already_exists' as const }
  }
  const correction = await tx.assignmentCorrection.create({ data: { ...data, assignedBy: String(userId) } })
  await tx.assignmentProblemProgress.updateMany({ where: { assignmentProblemId, recipientId }, data: { correctionStatus: 'NEEDS_CORRECTION' } })
  await appendEvent(tx, assignmentId, 'assignment.correction_assigned', userId, { correctionId: correction.id, assignmentProblemId, recipientId, requiredScore })
  return { correction, status: 'created' as const }
}

/** 利用既有追加式事件保留操作回执；相同请求重放不重复创建订正或作业。 */
async function remediationTransaction<T extends Record<string, unknown>>(
  userId: number, assignmentId: number, body: { requestKey: string; expectedRevision: number },
  kind: 'corrections' | 'consolidation', apply: (tx: Prisma.TransactionClient, source: AssignmentShape) => Promise<T>,
) {
  await requireAssignmentManagementScope(userId, assignmentId)
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ userId, kind, body })).digest('hex')
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${assignmentId}`}, 0)) IS NULL AS locked`
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-review:${assignmentId}`}, 0)) IS NULL AS locked`
      // 等锁期间权限可能被撤销；写入前再次调用同一资源级授权。
      await requireAssignmentManagementScope(userId, assignmentId)
      const previous = await tx.assignmentEvent.findFirst({ where: { assignmentId, type: 'assignment.remediation_created', payload: { path: ['requestKey'], equals: body.requestKey } } })
      if (previous) {
        const receipt = previous.payload as Prisma.JsonObject
        if (receipt.requestHash !== requestHash) throw new AssignmentError(409, 'ASSIGNMENT_REQUEST_CONFLICT', '本次操作已处理，请刷新后重新选择')
        return receipt.result as T
      }
      const source = await tx.assignment.findUnique({ where: { id: assignmentId }, include: ASSIGNMENT_INCLUDE })
      if (!source || source.statusRevision !== body.expectedRevision) throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业已变化，请刷新后重新选择学生')
      if (['DRAFT', 'CANCELLED'].includes(source.status)) throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能执行此操作')
      const result = await apply(tx, source)
      await appendEvent(tx, assignmentId, 'assignment.remediation_created', userId, { requestKey: body.requestKey, requestHash, kind, result: result as Prisma.InputJsonObject })
      return result
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new AssignmentError(409, 'ASSIGNMENT_STALE', '作业正在被其他操作修改，请刷新后重试')
    throw error
  }
}

async function remediationRecipients(tx: Prisma.TransactionClient, source: AssignmentShape, ids: number[]) {
  const rows = await tx.assignmentRecipient.findMany({ where: { id: { in: ids }, assignmentId: source.id, status: { not: 'REMOVED' } } })
  if (rows.length !== ids.length) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '所选学生不属于当前作业，请重新选择')
  const memberships = await tx.organizationMembership.findMany({ where: { organizationId: source.organizationId, userId: { in: rows.map(row => row.userId) }, status: 'active', memberRole: 'student', User: { status: 'active' } }, select: { id: true, userId: true } })
  const byUser = new Map(memberships.map(row => [row.userId, row.id]))
  if (rows.some(row => byUser.get(row.userId) !== row.membershipId)) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '所选学生的组织身份已失效，请刷新名单')
  if (source.teamId) {
    const count = await tx.teamMember.count({ where: { teamId: source.teamId, userId: { in: rows.map(row => row.userId) }, status: 'active' } })
    if (count !== rows.length) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ROSTER', '所选学生已不在当前团队，请刷新名单')
  }
  const byId = new Map(rows.map(row => [row.id, row]))
  return ids.map(id => byId.get(id)!)
}

export async function createAssignmentBatchCorrection(userId: number, assignmentId: number, input: unknown) {
  const body = AssignmentBatchCorrectionBodySchema.parse(input)
  const dueAt = optionalDate(body.dueAt, '订正截止时间')
  return remediationTransaction(userId, assignmentId, body, 'corrections', async (tx, source) => {
    if (dueAt && dueAt <= new Date()) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_TIMELINE', '订正截止时间必须晚于当前时间')
    const recipients = await remediationRecipients(tx, source, body.recipientIds)
    const problem = source.Problems.find(row => row.id === body.assignmentProblemId)
    if (!problem) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '订正题目不属于当前作业')
    const requiredScore = boundedInteger(body.requiredScore, 0, problem.maxScore, '订正目标分')
    const items = []
    for (const recipient of recipients) {
      const result = await assignCorrection(tx, userId, { assignmentId, assignmentProblemId: problem.id, recipientId: recipient.id, requiredScore, reason: body.reason, dueAt }, true)
      items.push({ recipientId: recipient.id, status: result.status })
    }
    return { items }
  })
}

export async function createAssignmentConsolidation(userId: number, assignmentId: number, input: unknown) {
  const body = AssignmentConsolidationBodySchema.parse(input)
  return remediationTransaction(userId, assignmentId, body, 'consolidation', async (tx, source) => {
    const actor = await assertCreatePermission(userId, source.organizationId, source.teamId)
    const recipients = await remediationRecipients(tx, source, body.recipientIds)
    const data = assignmentCreateInput({ ...body, rosterMode: 'SNAPSHOT' })
    const draft = await tx.assignment.create({ data: {
      ...data as Prisma.AssignmentUncheckedCreateInput,
      organizationId: source.organizationId, teamId: source.teamId, createdByMembershipId: actor.id, status: 'DRAFT', eventSeq: 1,
    } })
    await tx.assignmentRecipient.createMany({ data: recipients.map(row => ({ assignmentId: draft.id, userId: row.userId, membershipId: row.membershipId, source: 'explicit', dueAtEffective: draft.dueAt, closeAtEffective: draft.closeAt })) })
    await tx.assignmentEvent.create({ data: { assignmentId: draft.id, seq: 1, type: 'assignment.created', actorUserId: String(userId), payload: { sourceAssignmentId: assignmentId, purpose: 'consolidation', recipientCount: recipients.length } } })
    // 不复制旧题或成绩；教师在既有草稿工作台选择新题、检查并显式发布。
    return { assignmentId: draft.id, status: 'DRAFT' as const, recipientCount: recipients.length }
  })
}

export async function createAssignmentFeedback(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (['DRAFT', 'CANCELLED'].includes(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能创建反馈')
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

export async function adjustAssignmentScore(userId: number, assignmentId: number, body: any) {
  const assignment = await assertManage(userId, assignmentId)
  if (['DRAFT', 'CANCELLED'].includes(assignment.status)) throw new AssignmentError(409, 'ASSIGNMENT_REVIEW_UNAVAILABLE', '当前作业状态不能人工调分')
  const recipientId = Number(body?.recipientId)
  if (!await prisma.assignmentRecipient.findFirst({ where: { id: recipientId, assignmentId, status: { not: 'REMOVED' } } })) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '调分对象不属于当前作业')
  const assignmentProblemId = body?.assignmentProblemId ? Number(body.assignmentProblemId) : null
  if (assignmentProblemId && !await prisma.assignmentProblem.findFirst({ where: { id: assignmentProblemId, assignmentId } })) throw new AssignmentError(422, 'ASSIGNMENT_TARGET_INVALID', '调分题目不属于当前作业')
  const delta = boundedInteger(body?.delta, -1000, 1000, '调分值')
  if (delta === 0) throw new AssignmentError(422, 'INVALID_ASSIGNMENT_ADJUSTMENT', '调分值不能为 0')
  const reason = boundedText(body?.reason, 2000, '调分原因', 1)
  return prisma.$transaction(async tx => {
    const created = await tx.assignmentScoreAdjustment.create({ data: { assignmentId, assignmentProblemId, recipientId, delta, reason, createdBy: String(userId) } })
    await appendEvent(tx, assignmentId, 'assignment.score_adjusted', userId, { adjustmentId: created.id, assignmentProblemId, recipientId, delta })
    return created
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

export async function reverseAssignmentScoreAdjustment(userId: number, assignmentId: number, adjustmentId: number, body: any) {
  await requireAssignmentManagementScope(userId, assignmentId)
  const original = await prisma.assignmentScoreAdjustment.findFirst({ where: { id: adjustmentId, assignmentId } })
  if (!original) throw new AssignmentError(404, 'ASSIGNMENT_ADJUSTMENT_NOT_FOUND', '调分记录不存在')
  if (await prisma.assignmentScoreAdjustment.findFirst({ where: { reversedAdjustmentId: adjustmentId } })) throw new AssignmentError(409, 'ASSIGNMENT_ADJUSTMENT_ALREADY_REVERSED', '调分记录已经冲正')
  const reason = boundedText(body?.reason, 2000, '冲正原因', 1)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-adjustment:${adjustmentId}`}, 0)) IS NULL AS locked`
    if (await tx.assignmentScoreAdjustment.findFirst({ where: { reversedAdjustmentId: adjustmentId } })) throw new AssignmentError(409, 'ASSIGNMENT_ADJUSTMENT_ALREADY_REVERSED', '调分记录已经冲正')
    const created = await tx.assignmentScoreAdjustment.create({ data: { assignmentId, assignmentProblemId: original.assignmentProblemId, recipientId: original.recipientId, delta: -original.delta, reason, createdBy: String(userId), reversedAdjustmentId: original.id } })
    await appendEvent(tx, assignmentId, 'assignment.score_adjustment_reversed', userId, { adjustmentId: original.id, reversalId: created.id })
    return created
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

async function createGradeSnapshots(tx: Prisma.TransactionClient, assignmentId: number, type: 'DUE' | 'CLOSE' | 'POST_CORRECTION' | 'FINAL_RELEASE' | 'REGRADE', createdBy: string) {
  const assignment = await tx.assignment.findUniqueOrThrow({ where: { id: assignmentId }, include: { Problems: { where: { removedAt: null } }, Recipients: { include: { Progress: true, ScoreAdjustments: true } } } })
  for (const recipient of assignment.Recipients.filter(item => item.status !== 'REMOVED')) {
    const grade = calculateAssignmentGrade(assignment, assignment.Problems, recipient.Progress)
    const rawScore = grade.rawScore
    const maxScore = grade.maxScore
    const adjustment = recipient.ScoreAdjustments.reduce((sum, item) => sum + item.delta, 0)
    const totalScore = Math.max(0, rawScore + adjustment)
    const latest = await tx.assignmentGradeSnapshot.findFirst({ where: { assignmentId, recipientId: recipient.id, type }, orderBy: { revision: 'desc' }, select: { revision: true } })
    await tx.assignmentGradeSnapshot.create({ data: {
      assignmentId, recipientId: recipient.id, type, revision: (latest?.revision || 0) + 1,
      totalScore, maxScore, createdBy,
      gradeData: { gradingVersion: assignment.gradingVersion, rawScore, adjustment, components: grade.components, evidence: grade.evidence, problems: recipient.Progress.map(progress => ({ assignmentProblemId: progress.assignmentProblemId, finalScore: progress.finalScore, learningStatus: progress.learningStatus, timelinessStatus: progress.timelinessStatus, correctionStatus: progress.correctionStatus })) },
    } })
  }
}

export async function processDueAssignments(now = new Date()) {
  const candidates = await prisma.assignment.findMany({
    where: { OR: [{ status: 'SCHEDULED', openAt: { lte: now } }, { status: 'OPEN', dueAt: { lte: now } }, { status: { in: ['OPEN', 'OVERDUE'] }, closeAt: { lte: now } }] },
    select: { id: true }, take: 200,
  })
  const result = { opened: 0, overdue: 0, closed: 0 }
  for (const candidate of candidates) {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`assignment:${candidate.id}`}, 0)) IS NULL AS locked`
      const current = await tx.assignment.findUnique({ where: { id: candidate.id }, select: { status: true, openAt: true, dueAt: true, closeAt: true } })
      if (!current) return
      let next: AssignmentStatus | null = null
      if (['OPEN', 'OVERDUE'].includes(current.status) && current.closeAt <= now) next = 'CLOSED'
      else if (current.status === 'OPEN' && current.dueAt <= now) next = 'OVERDUE'
      else if (current.status === 'SCHEDULED' && current.openAt <= now) next = now >= current.closeAt ? 'CLOSED' : now >= current.dueAt ? 'OVERDUE' : 'OPEN'
      if (!next || next === current.status) return
      await tx.assignment.update({ where: { id: candidate.id }, data: { status: next, ...(next === 'CLOSED' ? { closedAt: now } : {}), statusRevision: { increment: 1 } } })
      if (next === 'OVERDUE') {
        await evaluateAutomaticCorrections(tx, candidate.id, 'DUE', null)
        await createGradeSnapshots(tx, candidate.id, 'DUE', 'system')
      }
      if (next === 'CLOSED') {
        await evaluateAutomaticCorrections(tx, candidate.id, 'CLOSE', null)
        await createGradeSnapshots(tx, candidate.id, 'CLOSE', 'system')
      }
      await appendEvent(tx, candidate.id, `assignment.${next.toLowerCase()}`, null, { automatic: true, at: now.toISOString() })
      if (next === 'OPEN') result.opened++
      else if (next === 'OVERDUE') result.overdue++
      else result.closed++
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  }
  return result
}

export function hashLegacyAssignments(rows: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}
