import type { Prisma, TrainingEngineTargetType, TrainingStageFormat } from '@prisma/client'
import { prisma } from '../../prisma'
import { isOrganizationContestAdmin, isOrganizationMember, isTeamAdmin, isTeamMember } from './training-auth.service'
import { createQueuedSubmissionWithRun } from '../judge/application/judge-run.service'
import { normalizeSubmissionIo } from '../judge/domain/submission-io'
import { notificationService } from '../notification/notification.service'
import {
  assertTrainingScopeManagement,
  listTrainingParticipantCandidates as listCandidates,
  validateTrainingStageMembers,
  type TrainingJoinAction,
} from './application/training-roster.service'
import { TrainingEngineError } from './training-engine.errors'
import {
  reconcileParticipantCurrentProblem,
  resolveCurrentRoundMembership,
  resolveEffectiveSessionProblems,
} from './training-effective-problems.service'

export { TrainingEngineError } from './training-engine.errors'

type TrainingRequestIdentity = { accountRole?: string | null; organizationId?: string | null; userId?: string | null }
type StageMemberInput = { userId: string; requestedAction: TrainingJoinAction }
type StageGroupInput = {
  id?: string
  clientKey?: string
  name: string
  format: TrainingStageFormat
  members: StageMemberInput[]
  problems: Array<{ problemId: string; alias?: string | null }>
}
type StageInput = { name: string; durationSeconds: number; groups: StageGroupInput[] }

const problemSelect = {
  id: true,
  platform: true,
  problemId: true,
  title: true,
  difficulty: true,
  timeLimit: true,
  memoryLimit: true,
} satisfies Prisma.ProblemSelect
const problemInclude = { Problem: { select: problemSelect } } satisfies Prisma.TrainingSessionProblemInclude

function boundedText(value: unknown, max: number, field: string, min = 0) {
  const text = String(value ?? '').trim()
  if (text.length < min || text.length > max) throw new TrainingEngineError(422, 'INVALID_TRAINING', `${field}长度必须为 ${min} 到 ${max} 个字符`)
  return text
}
function boundedInteger(value: unknown, min: number, max: number, field: string) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) throw new TrainingEngineError(422, 'INVALID_TRAINING', `${field}必须为 ${min} 到 ${max} 的整数`)
  return number
}
function asJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value == null ? undefined : JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}
function isAccepted(result: unknown) {
  return ['accepted', 'ac'].includes(String(result || '').trim().toLowerCase())
}
function isPenaltyVerdict(result: unknown) {
  return ['wrong answer', 'wa', 'time limit exceeded', 'tle', 'runtime error', 're', 'memory limit exceeded', 'mle'].includes(String(result || '').trim().toLowerCase())
}
function runningElapsed(value: { activeElapsedSeconds: number; runningSince?: Date | null }, now = new Date()) {
  return value.activeElapsedSeconds + (value.runningSince ? Math.max(0, Math.floor((now.getTime() - value.runningSince.getTime()) / 1000)) : 0)
}

export function assertTrainingSubmissionWindow(session: {
  currentRoundId: string | null
  Rounds: Array<{ id: string; lifecycle: string; timeLimitSeconds?: number | null; activeElapsedSeconds: number; runningSince?: Date | null }>
}, now = new Date()) {
  if (!session.currentRoundId) throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_RUNNING', '当前没有进行中的阶段')
  const stage = session.Rounds.find(item => item.id === session.currentRoundId)
  if (!stage || stage.lifecycle !== 'RUNNING') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_RUNNING', '当前阶段没有开放提交')
  if (stage.timeLimitSeconds == null || runningElapsed(stage, now) >= stage.timeLimitSeconds) {
    throw new TrainingEngineError(409, 'TRAINING_STAGE_TIME_REACHED', '当前阶段时间已结束，不能继续提交')
  }
}

function isGlobalTrainingRequest(identity: TrainingRequestIdentity) {
  return identity.accountRole === 'platform_admin' || identity.accountRole === 'super_admin'
}
async function globalRole(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } })
}
export async function canManageSession(userId: string, session: { teamId: string | null; organizationId: string | null; createdBy: string }) {
  const user = await globalRole(userId)
  if (!user || user.status !== 'active') return false
  if (['super_admin', 'platform_admin'].includes(user.role) || session.createdBy === userId) return true
  if (session.teamId) return isTeamAdmin(userId, session.teamId)
  if (session.organizationId) return isOrganizationContestAdmin(userId, session.organizationId, session.createdBy)
  return false
}
export async function canAccessSession(userId: string, session: { id: string; teamId: string | null; organizationId: string | null; createdBy: string }) {
  const user = await globalRole(userId)
  if (!user || user.status !== 'active') return false
  if (await canManageSession(userId, session)) return true
  const participant = await prisma.trainingSessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId: session.id, userId } },
    select: { status: true, accessRevokedAt: true },
  })
  return participant?.status === 'active' && !participant.accessRevokedAt
}
export async function assertTrainingScopeContextForUser(identity: TrainingRequestIdentity, scope: { organizationId?: string | null; teamId?: string | null }) {
  if (isGlobalTrainingRequest(identity)) return
  const organizationId = scope.organizationId ? String(scope.organizationId) : null
  const teamId = scope.teamId ? String(scope.teamId) : null
  if (organizationId && identity.organizationId !== organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '训练范围不属于当前校园上下文')
  if (!teamId) return
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { scope: true, organizationId: true } })
  if (!team) throw new TrainingEngineError(404, 'TRAINING_TEAM_NOT_FOUND', '训练团队不存在')
  if (team.scope === 'campus' && team.organizationId !== identity.organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '训练团队不属于当前校园上下文')
  if (team.scope !== 'campus' && identity.organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '个人团队不能在校园上下文中使用')
}
export async function assertTrainingSessionContextForUser(identity: TrainingRequestIdentity, sessionId: string) {
  if (isGlobalTrainingRequest(identity)) return
  const session = await prisma.trainingSession.findUnique({
    where: { id: sessionId },
    select: { organizationId: true, Team: { select: { scope: true, organizationId: true } } },
  })
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  const expectedOrganizationId = session.organizationId || session.Team?.organizationId || null
  if (!expectedOrganizationId) {
    if (identity.organizationId) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
    return
  }
  if (identity.organizationId === expectedOrganizationId) return
  const participant = identity.userId ? await prisma.trainingSessionParticipant.findFirst({
    where: { sessionId, userId: identity.userId, status: 'active', accessRevokedAt: null },
    select: { id: true },
  }) : null
  if (!participant) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
}

export async function loadSession(id: string) {
  return prisma.trainingSession.findUnique({
    where: { id },
    include: {
      Problems: { orderBy: { createdAt: 'asc' }, include: problemInclude },
      Rounds: {
        orderBy: { orderIndex: 'asc' },
        include: {
          Groups: {
            orderBy: { orderIndex: 'asc' },
            include: {
              Members: {
                include: {
                  Participant: { include: { User: { select: { id: true, username: true, avatar: true } } } },
                  InvitedUser: { select: { id: true, username: true, avatar: true } },
                },
              },
            },
          },
          Assignments: {
            orderBy: [{ groupId: 'asc' }, { orderIndex: 'asc' }],
            include: { SessionProblem: { include: problemInclude } },
          },
        },
      },
      Overlays: { where: { status: 'active' }, orderBy: { startedAt: 'asc' } },
      Team: { select: { name: true, scope: true, organizationId: true } },
      _count: { select: { Problems: true, Participants: true, Invitations: { where: { status: 'pending' } }, Rounds: true } },
    },
  })
}
async function assertManage(userId: string, sessionId: string) {
  const session = await loadSession(sessionId)
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (!await canManageSession(userId, session)) throw new TrainingEngineError(403, 'TRAINING_FORBIDDEN', '无权管理该训练')
  return session
}
async function assertAccess(userId: string, sessionId: string) {
  const session = await loadSession(sessionId)
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (!await canAccessSession(userId, session)) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  return session
}
function assertRevision(actual: number, expected: unknown) {
  if (actual !== Number(expected)) throw new TrainingEngineError(409, 'TRAINING_REVISION_CONFLICT', '训练设置已被其他页面更新，请刷新后核对')
}
async function lockTrainingSession(tx: Prisma.TransactionClient, sessionId: string, expectedRevision?: unknown) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`training-session:${sessionId}`}, 0)) IS NULL AS locked`
  const session = await tx.trainingSession.findUnique({ where: { id: sessionId } })
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (expectedRevision !== undefined) assertRevision(session.statusRevision, expectedRevision)
  return session
}
async function appendEvent(tx: Prisma.TransactionClient, sessionId: string, type: string, targetType: TrainingEngineTargetType = 'ALL', targetId: string | null = null, payload?: unknown) {
  const sequence = await tx.trainingSession.update({ where: { id: sessionId }, data: { eventSeq: { increment: 1 } }, select: { eventSeq: true } })
  return tx.trainingSessionEvent.create({ data: { sessionId, seq: sequence.eventSeq, type, targetType, targetId, payload: asJson(payload), expiresAt: new Date(Date.now() + 14 * 24 * 3600_000) } })
}
function containerState(session: { currentRoundId: string | null; Rounds?: Array<{ id: string; lifecycle: string }> }) {
  const current = session.currentRoundId ? session.Rounds?.find(item => item.id === session.currentRoundId) : null
  return current?.lifecycle === 'RUNNING' ? 'RUNNING' as const : current?.lifecycle === 'PAUSED' ? 'PAUSED' as const : 'IDLE' as const
}
function summary(session: any) {
  const currentRound = session.currentRoundId ? session.Rounds?.find((item: any) => item.id === session.currentRoundId) || null : null
  return {
    id: session.id, title: session.title, description: session.description, state: containerState(session),
    statusRevision: session.statusRevision, currentRoundId: session.currentRoundId, currentRound,
    stageCount: session._count?.Rounds ?? session.Rounds?.length ?? 0,
    problemCount: session._count?.Problems ?? session.Problems?.length ?? 0,
    participantCount: session._count?.Participants ?? session.Participants?.length ?? 0,
    pendingInvitationCount: session._count?.Invitations ?? 0,
    teamId: session.teamId, teamName: session.Team?.name || null, createdAt: session.createdAt,
  }
}
async function participantDisplayNames(session: { organizationId: string | null; Team?: { organizationId?: string | null } | null }, userIds: string[]) {
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, avatar: true } })
  const organizationId = session.organizationId || session.Team?.organizationId || null
  const profiles = organizationId ? await prisma.organizationMembership.findMany({
    where: { organizationId, userId: { in: userIds } },
    select: { userId: true, StudentProfile: { select: { name: true, avatar: true } } },
  }) : []
  const byProfile = new Map(profiles.map(item => [item.userId, item.StudentProfile]))
  return new Map(users.map(user => [user.id, {
    id: user.id, username: user.username, displayName: byProfile.get(user.id)?.name || user.username,
    avatar: byProfile.get(user.id)?.avatar || user.avatar || null,
  }]))
}
async function upsertSessionProblems(tx: Prisma.TransactionClient, sessionId: string, groups: StageGroupInput[]) {
  const ids = [...new Set(groups.flatMap(group => group.problems.map(reference => reference.problemId)))]
  const problems = await tx.problem.findMany({
    where: { id: { in: ids }, status: 'published' },
    select: { ...problemSelect, ProblemStatement: { where: { isVisible: true }, select: { type: true, format: true, language: true, content: true, fileUrl: true } } },
  })
  if (problems.length !== ids.length) throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '题目不存在、未发布或不能用于训练')
  const byId = new Map(problems.map(problem => [problem.id, problem]))
  const result = new Map<string, any>()
  for (const problemId of ids) {
    const problem = byId.get(problemId)!
    const row = await tx.trainingSessionProblem.upsert({
      where: { sessionId_problemId: { sessionId, problemId } },
      update: { titleSnapshot: problem.title, statementsSnapshot: asJson(problem.ProblemStatement) },
      create: { sessionId, problemId, alias: null, titleSnapshot: problem.title, statementsSnapshot: asJson(problem.ProblemStatement) },
      include: problemInclude,
    })
    result.set(problemId, row)
  }
  return result
}
async function validateStageInput(userId: string, session: { id?: string; organizationId: string | null; teamId: string | null }, input: StageInput) {
  boundedText(input.name, 200, '阶段名称', 1)
  boundedInteger(input.durationSeconds, 60, 7 * 24 * 3600, '阶段时长')
  if (!input.groups.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_REQUIRED', '阶段至少需要一个分组')
  const groupNames = new Set<string>()
  const allMembers: StageMemberInput[] = []
  for (const group of input.groups) {
    const name = boundedText(group.name, 100, '分组名称', 1)
    const normalized = name.toLocaleLowerCase()
    if (groupNames.has(normalized)) throw new TrainingEngineError(422, 'TRAINING_GROUP_DUPLICATED', '阶段分组名称不能重复')
    groupNames.add(normalized)
    if (!['OI', 'IOI', 'ACM'].includes(group.format)) throw new TrainingEngineError(422, 'TRAINING_FORMAT_INVALID', '分组赛制只支持 OI、IOI 或 ACM')
    if (!group.members.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_MEMBER_REQUIRED', `分组“${name}”至少需要一名学生或待邀请学生`)
    if (!group.problems.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_PROBLEM_REQUIRED', `分组“${name}”至少需要一道题`)
    const problemIds = group.problems.map(item => item.problemId)
    if (new Set(problemIds).size !== problemIds.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_PROBLEM_DUPLICATED', `分组“${name}”不能重复添加同一道题`)
    allMembers.push(...group.members)
  }
  if (!allMembers.length) throw new TrainingEngineError(422, 'TRAINING_MEMBER_REQUIRED', '阶段至少需要一名学生')
  await validateTrainingStageMembers(userId, session, allMembers)
}
async function materializeStage(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  session: { id: string; organizationId: string | null; teamId: string | null },
  input: StageInput,
  orderIndex: number,
  requestKey: string,
  startImmediately: boolean,
) {
  const sessionProblems = await upsertSessionProblems(tx, session.id, input.groups)
  const stage = await tx.trainingSessionRound.create({
    data: { sessionId: session.id, name: input.name.trim(), orderIndex, requestKey, timeLimitSeconds: input.durationSeconds },
  })
  let confirmedCount = 0
  for (let groupIndex = 0; groupIndex < input.groups.length; groupIndex++) {
    const inputGroup = input.groups[groupIndex]
    const group = await tx.trainingSessionGroup.create({
      data: { roundId: stage.id, name: inputGroup.name.trim(), orderIndex: groupIndex, format: inputGroup.format },
    })
    for (let problemIndex = 0; problemIndex < inputGroup.problems.length; problemIndex++) {
      const reference = inputGroup.problems[problemIndex]
      await tx.trainingRoundProblemAssignment.create({
        data: { roundId: stage.id, groupId: group.id, sessionProblemId: sessionProblems.get(reference.problemId).id, orderIndex: problemIndex, alias: reference.alias?.trim() || null },
      })
    }
    for (const member of inputGroup.members) {
      if (member.requestedAction === 'INVITE') {
        await tx.trainingInvitation.upsert({
          where: { sessionId_inviteeUserId: { sessionId: session.id, inviteeUserId: member.userId } },
          update: { invitedBy: actorUserId, status: 'pending', expiresAt: new Date(Date.now() + 14 * 24 * 3600_000), rejectedAt: null, cancelledAt: null },
          create: { sessionId: session.id, inviteeUserId: member.userId, invitedBy: actorUserId, expiresAt: new Date(Date.now() + 14 * 24 * 3600_000) },
        })
        await tx.trainingRoundMember.create({ data: { roundId: stage.id, groupId: group.id, invitedUserId: member.userId, status: 'pending' } })
        continue
      }
      const participant = await tx.trainingSessionParticipant.upsert({
        where: { sessionId_userId: { sessionId: session.id, userId: member.userId } },
        update: { status: 'active', accessRevokedAt: null },
        create: { sessionId: session.id, userId: member.userId, joinSource: member.requestedAction === 'EXISTING' ? 'existing' : 'direct' },
      })
      await tx.trainingRoundMember.create({
        data: { roundId: stage.id, groupId: group.id, participantId: participant.id, status: 'confirmed', confirmedAt: new Date(), activeFrom: startImmediately ? new Date() : null },
      })
      confirmedCount++
    }
  }
  if (startImmediately) {
    if (!confirmedCount) throw new TrainingEngineError(422, 'TRAINING_STAGE_CONFIRMED_MEMBER_REQUIRED', '至少需要一名已确认学生才能开始阶段')
    const now = new Date()
    await tx.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'RUNNING', startedAt: now, runningSince: now } })
    await tx.trainingSession.update({ where: { id: session.id }, data: { currentRoundId: stage.id } })
    await grantStageProblemAccess(tx, stage.id)
  }
  return stage
}
async function reconcileSessionParticipants(sessionId: string) {
  const participants = await prisma.trainingSessionParticipant.findMany({
    where: { sessionId, status: 'active', accessRevokedAt: null },
    select: { id: true },
  })
  for (const participant of participants) {
    await reconcileParticipantCurrentProblem(sessionId, participant.id)
  }
}
async function grantStageProblemAccess(tx: Prisma.TransactionClient, stageId: string) {
  const [members, assignments] = await Promise.all([
    tx.trainingRoundMember.findMany({
      where: { roundId: stageId, status: 'confirmed', participantId: { not: null } },
      select: { participantId: true, groupId: true },
    }),
    tx.trainingRoundProblemAssignment.findMany({
      where: { roundId: stageId, active: true },
      select: { groupId: true, sessionProblemId: true },
    }),
  ])
  const assignmentsByGroup = new Map<string, string[]>()
  for (const assignment of assignments) {
    assignmentsByGroup.set(assignment.groupId, [...(assignmentsByGroup.get(assignment.groupId) || []), assignment.sessionProblemId])
  }
  await tx.trainingRoundProblemAccess.createMany({
    data: members.flatMap(member => (assignmentsByGroup.get(member.groupId) || []).map(sessionProblemId => ({
      roundId: stageId,
      groupId: member.groupId,
      participantId: member.participantId!,
      sessionProblemId,
    }))),
    skipDuplicates: true,
  })
}
async function notifyTrainingInvitees(sessionId: string) {
  const session = await prisma.trainingSession.findUnique({ where: { id: sessionId }, select: { title: true, organizationId: true } })
  if (!session) return
  const invitations = await prisma.trainingInvitation.findMany({ where: { sessionId, status: 'pending' } })
  await Promise.all(invitations.map(invitation => notificationService.create({
    userId: invitation.inviteeUserId,
    contextType: session.organizationId ? 'organization' : 'account',
    organizationId: session.organizationId,
    type: 'training_invitation',
    title: '训练邀请',
    body: `你收到了“${session.title}”的参加邀请`,
    href: '/account/notifications',
    sourceType: 'training_invitation',
    sourceId: invitation.id,
  })))
}

export async function listTrainingParticipantCandidates(userId: string, body: any) {
  return listCandidates(userId, body, body.sessionId)
}
export async function createTrainingSession(userId: string, body: any) {
  const existing = await prisma.trainingSession.findUnique({ where: { requestKey: String(body.idempotencyKey) } })
  if (existing) return summary(await loadSession(existing.id))
  const scope = await assertTrainingScopeManagement(userId, body)
  const title = boundedText(body.title, 200, '训练名称', 1)
  const description = body.description ? boundedText(body.description, 5000, '训练说明') : null
  const stage = body.stage as StageInput
  await validateStageInput(userId, scope, stage)
  const createdId = await prisma.$transaction(async tx => {
    const created = await tx.trainingSession.create({
      data: { title, description, organizationId: scope.organizationId, teamId: scope.teamId, createdBy: userId, requestKey: String(body.idempotencyKey) },
    })
    const firstStage = await materializeStage(tx, userId, created, stage, 0, `${body.idempotencyKey}:stage:0`, Boolean(body.startImmediately))
    await tx.trainingSession.update({ where: { id: created.id }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, created.id, body.startImmediately ? 'STAGE_STARTED' : 'STAGE_CREATED', 'ALL', null, { stageId: firstStage.id })
    return created.id
  })
  await notifyTrainingInvitees(createdId)
  await reconcileSessionParticipants(createdId)
  return summary(await loadSession(createdId))
}
export async function listTrainingSessions(userId: string, query: any, activeOrganizationId?: string | null) {
  const page = Math.max(1, Number(query.page || 1))
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize || 20)))
  const organizationId = query.organizationId ? String(query.organizationId) : null
  const teamId = query.teamId ? String(query.teamId) : null
  if (organizationId && !await isOrganizationMember(userId, organizationId)) throw new TrainingEngineError(404, 'TRAINING_SCOPE_NOT_FOUND', '训练范围不存在')
  if (teamId && !await isTeamMember(userId, teamId)) throw new TrainingEngineError(404, 'TRAINING_SCOPE_NOT_FOUND', '训练范围不存在')
  const scopedOrganizationId = organizationId || activeOrganizationId || null
  const user = await globalRole(userId)
  const globalManager = Boolean(user?.status === 'active' && ['super_admin', 'platform_admin'].includes(user.role))
  const scopeManager = globalManager
    || (scopedOrganizationId ? await isOrganizationContestAdmin(userId, scopedOrganizationId) : false)
    || (teamId ? await isTeamAdmin(userId, teamId) : false)
  const scopeWhere: Prisma.TrainingSessionWhereInput = organizationId
    ? { organizationId }
    : teamId
      ? { teamId }
      : activeOrganizationId
        ? { organizationId: activeOrganizationId }
        : {}
  const accessWhere: Prisma.TrainingSessionWhereInput = scopeManager
    ? {}
    : { OR: [{ createdBy: userId }, { Participants: { some: { userId, status: 'active', accessRevokedAt: null } } }] }
  const baseWhere: Prisma.TrainingSessionWhereInput = {
    AND: [
      scopeWhere,
      accessWhere,
      ...(query.keyword ? [{ title: { contains: String(query.keyword), mode: 'insensitive' as const } }] : []),
    ],
  }
  const where: Prisma.TrainingSessionWhereInput = {
    ...baseWhere,
    ...(query.state === 'RUNNING' ? { Rounds: { some: { lifecycle: 'RUNNING' } } }
      : query.state === 'PAUSED' ? { Rounds: { some: { lifecycle: 'PAUSED' } } }
        : query.state === 'IDLE' ? { Rounds: { none: { lifecycle: { in: ['RUNNING', 'PAUSED'] } } } } : {}),
  }
  const include = {
    Rounds: { orderBy: { orderIndex: 'asc' as const }, include: { Groups: { where: { status: 'active' }, include: { Members: true } }, Assignments: { where: { active: true }, include: { SessionProblem: { include: problemInclude } } } } },
    Team: { select: { name: true } },
    _count: { select: { Problems: true, Participants: true, Invitations: { where: { status: 'pending' } }, Rounds: true } },
  }
  const [items, total, allStates] = await Promise.all([
    prisma.trainingSession.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include }),
    prisma.trainingSession.count({ where }),
    prisma.trainingSession.findMany({ where: baseWhere, select: { currentRoundId: true, Rounds: { select: { id: true, lifecycle: true } } } }),
  ])
  const stateCounts = { IDLE: 0, RUNNING: 0, PAUSED: 0 }
  for (const item of allStates) stateCounts[containerState(item)]++
  return { items: items.map(summary), stateCounts, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } }
}
function visibleRounds(
  session: any,
  participantId: string | null,
  manager: boolean,
  accessGrants: Array<{ roundId: string; groupId: string; sessionProblemId: string }> = [],
) {
  if (manager) return session.Rounds.map((stage: any) => ({
    ...stage,
    Groups: stage.Groups.filter((group: any) => group.status === 'active'),
    Assignments: stage.Assignments.filter((assignment: any) => assignment.active),
  }))
  if (!participantId) return []
  return session.Rounds.flatMap((stage: any) => {
    if (stage.lifecycle === 'PENDING') return []
    const membership = stage.Groups
      .flatMap((group: any) => group.Members)
      .find((member: any) => member.participantId === participantId && member.status === 'confirmed')
    const grants = accessGrants.filter(grant => grant.roundId === stage.id)
    if (!membership && !grants.length) return []
    const groupIds = new Set([
      ...(membership ? [membership.groupId] : []),
      ...grants.map(grant => grant.groupId),
    ])
    const grantedProblemIds = new Set(grants.map(grant => grant.sessionProblemId))
    return [{
      ...stage,
      Groups: stage.Groups.filter((group: any) => groupIds.has(group.id)),
      Assignments: stage.Assignments.filter((assignment: any) =>
        (assignment.active && membership?.groupId === assignment.groupId)
        || grantedProblemIds.has(assignment.sessionProblemId),
      ),
    }]
  })
}
export async function getTrainingWorkspace(userId: string, sessionId: string) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const participant = await prisma.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId, userId } } })
  const accessGrants = participant && !manager ? await prisma.trainingRoundProblemAccess.findMany({
    where: { participantId: participant.id, Round: { sessionId } },
    select: { roundId: true, groupId: true, sessionProblemId: true },
  }) : []
  const rounds = visibleRounds(session, participant?.id || null, manager, accessGrants)
  const currentMembership = participant ? await resolveCurrentRoundMembership(sessionId, participant.id) : null
  const effectiveProblems = participant ? await resolveEffectiveSessionProblems(sessionId, participant.id) : session.Problems
  const effectiveIds = new Set(effectiveProblems.map(problem => problem.id))
  const historicalIds = new Set<string>(rounds.flatMap((stage: any) => stage.Assignments.map((assignment: any) => String(assignment.sessionProblemId))))
  const visibleIds: Set<string> = manager ? new Set(session.Problems.map(problem => problem.id)) : historicalIds
  const visibleProblems = session.Problems.filter(problem => visibleIds.has(problem.id))
  const progress = participant ? await prisma.trainingSessionProblemProgress.findMany({ where: { participantId: participant.id, sessionProblemId: { in: [...visibleIds] } } }) : []
  const current = session.currentRoundId ? rounds.find((stage: any) => stage.id === session.currentRoundId) : null
  const permissions = Object.fromEntries(visibleProblems.map(problem => {
    const currentVisible = effectiveIds.has(problem.id)
    return [problem.id, {
      canView: true,
      canSubmit: Boolean(!manager && currentVisible && current?.lifecycle === 'RUNNING'),
      canEdit: Boolean(manager || currentVisible),
      reason: currentVisible ? '当前阶段具有访问权' : '历史阶段只读',
    }]
  }))
  const recentSubmissionRows = participant && visibleIds.size ? await prisma.submission.findMany({
    where: { trainingSessionId: sessionId, userId, trainingSessionProblemId: { in: [...visibleIds] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  }) : []
  const seenRecentProblemIds = new Set<string>()
  const recentSubmissions = recentSubmissionRows.flatMap(submission => {
    const problemId = submission.trainingSessionProblemId
    if (!problemId || seenRecentProblemIds.has(problemId)) return []
    seenRecentProblemIds.add(problemId)
    return [{
      id: submission.id,
      sessionProblemId: problemId,
      status: submission.CurrentJudgeRun?.status || 'QUEUED',
      result: submission.CurrentJudgeRun?.result || null,
      score: submission.CurrentJudgeRun?.score ?? null,
      createdAt: submission.createdAt,
    }]
  })
  const filtered = { ...session, Problems: visibleProblems, Rounds: rounds }
  return {
    session: { ...filtered, ...summary(filtered), currentRound: filtered.currentRoundId ? rounds.find((item: any) => item.id === filtered.currentRoundId) || null : null },
    manager, participant: participant ? { ...participant, currentGroupId: currentMembership?.groupId || null } : null,
    effectiveProblems, progress, permissions, recentSubmissions,
  }
}
export async function createTrainingStage(userId: string, sessionId: string, body: any) {
  const managed = await assertManage(userId, sessionId)
  const existing = await prisma.trainingSessionRound.findUnique({ where: { requestKey: String(body.idempotencyKey) } })
  if (existing) return getTrainingWorkspace(userId, sessionId)
  const input = body.stage as StageInput
  await validateStageInput(userId, managed, input)
  await prisma.$transaction(async tx => {
    const locked = await lockTrainingSession(tx, sessionId, body.expectedRevision)
    if (body.startImmediately && locked.currentRoundId) throw new TrainingEngineError(409, 'TRAINING_STAGE_ALREADY_RUNNING', '已有进行中或暂停中的阶段')
    const last = await tx.trainingSessionRound.findFirst({ where: { sessionId }, orderBy: { orderIndex: 'desc' } })
    const created = await materializeStage(tx, userId, locked, input, (last?.orderIndex ?? -1) + 1, String(body.idempotencyKey), Boolean(body.startImmediately))
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, sessionId, body.startImmediately ? 'STAGE_STARTED' : 'STAGE_CREATED', 'ALL', null, { stageId: created.id })
  })
  await notifyTrainingInvitees(sessionId)
  return getTrainingWorkspace(userId, sessionId)
}
export async function updateTrainingStage(userId: string, sessionId: string, stageId: string, body: any) {
  const managed = await assertManage(userId, sessionId)
  const input = body.stage as StageInput
  await validateStageInput(userId, managed, input)
  await prisma.$transaction(async tx => {
    await lockTrainingSession(tx, sessionId, body.expectedRevision)
    const stage = await tx.trainingSessionRound.findFirst({ where: { id: stageId, sessionId }, include: { Groups: true } })
    if (!stage || stage.lifecycle === 'ENDED') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_EDITABLE', '已结束阶段不能修改')
    if (stage.lifecycle !== 'PENDING' && stage.timeLimitSeconds !== input.durationSeconds) {
      throw new TrainingEngineError(409, 'TRAINING_STAGE_DURATION_LOCKED', '进行中或暂停中的阶段只能通过延时操作增加时长')
    }
    if (stage.lifecycle !== 'PENDING') {
      for (const inputGroup of input.groups) {
        const existingGroup = inputGroup.id ? stage.Groups.find(group => group.id === inputGroup.id) : null
        if (existingGroup && existingGroup.format !== inputGroup.format) {
          throw new TrainingEngineError(409, 'TRAINING_STAGE_FORMAT_LOCKED', '阶段开始后不能修改已有分组赛制')
        }
      }
    }
    const problems = await upsertSessionProblems(tx, sessionId, input.groups)
    const previousMembers = await tx.trainingRoundMember.findMany({
      where: { roundId: stageId, status: 'confirmed', participantId: { not: null } },
      select: { participantId: true, groupId: true },
    })
    const previousGroupByParticipant = new Map(previousMembers.map(member => [member.participantId!, member.groupId]))
    if (input.groups.some(group => group.id && !stage.Groups.some(existing => existing.id === group.id))) {
      throw new TrainingEngineError(422, 'TRAINING_GROUP_NOT_FOUND', '分组不属于当前阶段')
    }
    await tx.trainingRoundProblemAssignment.updateMany({ where: { roundId: stageId }, data: { active: false } })
    await tx.trainingRoundMember.updateMany({ where: { roundId: stageId }, data: { status: 'removed' } })
    await tx.trainingSessionGroup.updateMany({ where: { roundId: stageId }, data: { status: 'inactive' } })
    for (let groupIndex = 0; groupIndex < input.groups.length; groupIndex++) {
      const inputGroup = input.groups[groupIndex]
      const group = inputGroup.id
        ? await tx.trainingSessionGroup.update({ where: { id: inputGroup.id }, data: { name: inputGroup.name.trim(), orderIndex: groupIndex, format: inputGroup.format, status: 'active' } })
        : await tx.trainingSessionGroup.create({ data: { roundId: stageId, name: inputGroup.name.trim(), orderIndex: groupIndex, format: inputGroup.format } })
      for (let problemIndex = 0; problemIndex < inputGroup.problems.length; problemIndex++) {
        const reference = inputGroup.problems[problemIndex]
        await tx.trainingRoundProblemAssignment.upsert({
          where: { roundId_groupId_sessionProblemId: { roundId: stageId, groupId: group.id, sessionProblemId: problems.get(reference.problemId).id } },
          update: { orderIndex: problemIndex, alias: reference.alias?.trim() || null, active: true },
          create: { roundId: stageId, groupId: group.id, sessionProblemId: problems.get(reference.problemId).id, orderIndex: problemIndex, alias: reference.alias?.trim() || null },
        })
      }
      for (const member of inputGroup.members) {
        if (member.requestedAction === 'INVITE') {
          await tx.trainingInvitation.upsert({
            where: { sessionId_inviteeUserId: { sessionId, inviteeUserId: member.userId } },
            update: { invitedBy: userId, status: 'pending', expiresAt: new Date(Date.now() + 14 * 24 * 3600_000) },
            create: { sessionId, inviteeUserId: member.userId, invitedBy: userId, expiresAt: new Date(Date.now() + 14 * 24 * 3600_000) },
          })
          await tx.trainingRoundMember.upsert({
            where: { roundId_invitedUserId: { roundId: stageId, invitedUserId: member.userId } },
            update: { groupId: group.id, status: 'pending' },
            create: { roundId: stageId, groupId: group.id, invitedUserId: member.userId, status: 'pending' },
          })
          continue
        }
        const participant = await tx.trainingSessionParticipant.upsert({
          where: { sessionId_userId: { sessionId, userId: member.userId } },
          update: { status: 'active', accessRevokedAt: null },
          create: { sessionId, userId: member.userId, joinSource: member.requestedAction === 'EXISTING' ? 'existing' : 'direct' },
        })
        await tx.trainingRoundMember.upsert({
          where: { roundId_participantId: { roundId: stageId, participantId: participant.id } },
          update: { groupId: group.id, status: 'confirmed', activeFrom: stage.lifecycle === 'RUNNING' ? new Date() : null },
          create: { roundId: stageId, groupId: group.id, participantId: participant.id, status: 'confirmed', confirmedAt: new Date(), activeFrom: stage.lifecycle === 'RUNNING' ? new Date() : null },
        })
        const previousGroupId = previousGroupByParticipant.get(participant.id)
        if (previousGroupId && previousGroupId !== group.id) {
          await tx.trainingSessionGroupChange.create({
            data: {
              sessionId,
              participantId: participant.id,
              fromGroupId: previousGroupId,
              toGroupId: group.id,
              targetRoundId: stageId,
              reason: '教师调整阶段分组',
              changedBy: userId,
            },
          })
        }
      }
    }
    await tx.trainingSessionRound.update({
      where: { id: stageId },
      data: stage.lifecycle === 'PENDING'
        ? { name: input.name.trim(), timeLimitSeconds: input.durationSeconds }
        : { name: input.name.trim() },
    })
    if (stage.lifecycle === 'RUNNING') await grantStageProblemAccess(tx, stageId)
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, sessionId, 'STAGE_UPDATED', 'ALL', null, { stageId })
  })
  await notifyTrainingInvitees(sessionId)
  await reconcileSessionParticipants(sessionId)
  return getTrainingWorkspace(userId, sessionId)
}
export async function deleteTrainingStage(userId: string, sessionId: string, stageId: string, body: any) {
  await assertManage(userId, sessionId)
  await prisma.$transaction(async tx => {
    await lockTrainingSession(tx, sessionId, body.expectedRevision)
    const stage = await tx.trainingSessionRound.findFirst({ where: { id: stageId, sessionId } })
    if (!stage || stage.lifecycle !== 'PENDING') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_DELETABLE', '只能删除尚未开始的阶段')
    await tx.trainingSessionRound.delete({ where: { id: stageId } })
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, sessionId, 'STAGE_DELETED', 'ALL', null, { stageId })
  })
  return getTrainingWorkspace(userId, sessionId)
}
export async function executeTrainingStageCommand(userId: string, sessionId: string, stageId: string, body: any) {
  await assertManage(userId, sessionId)
  await prisma.$transaction(async tx => {
    const session = await lockTrainingSession(tx, sessionId, body.expectedRevision)
    const stage = await tx.trainingSessionRound.findFirst({ where: { id: stageId, sessionId }, include: { Members: { where: { status: 'confirmed' } } } })
    if (!stage) throw new TrainingEngineError(404, 'TRAINING_STAGE_NOT_FOUND', '阶段不存在')
    const now = new Date()
    if (body.type === 'START') {
      if (stage.lifecycle !== 'PENDING') throw new TrainingEngineError(409, 'TRAINING_STAGE_ALREADY_STARTED', '阶段已经开始')
      if (session.currentRoundId) throw new TrainingEngineError(409, 'TRAINING_STAGE_ALREADY_RUNNING', '已有进行中或暂停中的阶段')
      const unfinishedEarlier = await tx.trainingSessionRound.findFirst({
        where: { sessionId, orderIndex: { lt: stage.orderIndex }, lifecycle: { not: 'ENDED' } },
        select: { id: true },
      })
      if (unfinishedEarlier) throw new TrainingEngineError(409, 'TRAINING_STAGE_ORDER_INVALID', '请先完成前面的阶段')
      if (!stage.Members.length) throw new TrainingEngineError(422, 'TRAINING_STAGE_CONFIRMED_MEMBER_REQUIRED', '至少需要一名已确认学生才能开始阶段')
      await tx.trainingSessionRound.update({ where: { id: stageId }, data: { lifecycle: 'RUNNING', startedAt: now, runningSince: now } })
      await tx.trainingRoundMember.updateMany({ where: { roundId: stageId, status: 'confirmed' }, data: { activeFrom: now } })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { currentRoundId: stageId, statusRevision: { increment: 1 } } })
      await grantStageProblemAccess(tx, stageId)
    } else if (body.type === 'PAUSE') {
      if (stage.lifecycle !== 'RUNNING') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_RUNNING', '只有进行中的阶段可以暂停')
      await tx.trainingSessionRound.update({ where: { id: stageId }, data: { lifecycle: 'PAUSED', activeElapsedSeconds: runningElapsed(stage, now), runningSince: null } })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    } else if (body.type === 'RESUME') {
      if (stage.lifecycle !== 'PAUSED') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_PAUSED', '只有暂停中的阶段可以继续')
      await tx.trainingSessionRound.update({ where: { id: stageId }, data: { lifecycle: 'RUNNING', runningSince: now } })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    } else if (body.type === 'EXTEND') {
      if (!['RUNNING', 'PAUSED'].includes(stage.lifecycle)) throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_ACTIVE', '只能延长进行中或暂停中的阶段')
      const seconds = boundedInteger(body.payload?.seconds, 60, 7 * 24 * 3600, '延长时间')
      await tx.trainingSessionRound.update({ where: { id: stageId }, data: { timeLimitSeconds: { increment: seconds } } })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    } else if (body.type === 'END_AND_START_NEXT') {
      if (!['RUNNING', 'PAUSED'].includes(stage.lifecycle) || session.currentRoundId !== stage.id) {
        throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_ACTIVE', '只有当前阶段可以切换到下一阶段')
      }
      const nextStageId = String(body.payload?.nextStageId || '')
      const nextInOrder = await tx.trainingSessionRound.findFirst({
        where: { sessionId, orderIndex: { gt: stage.orderIndex } },
        orderBy: { orderIndex: 'asc' },
        include: { Members: { where: { status: 'confirmed' } } },
      })
      if (!nextInOrder || nextInOrder.id !== nextStageId || nextInOrder.lifecycle !== 'PENDING') {
        throw new TrainingEngineError(409, 'TRAINING_NEXT_STAGE_INVALID', '下一阶段不存在、顺序不正确或已经开始')
      }
      if (!nextInOrder.Members.length) {
        throw new TrainingEngineError(422, 'TRAINING_STAGE_CONFIRMED_MEMBER_REQUIRED', '下一阶段至少需要一名已确认学生')
      }
      await tx.trainingSessionRound.update({
        where: { id: stageId },
        data: { lifecycle: 'ENDED', activeElapsedSeconds: stage.lifecycle === 'RUNNING' ? runningElapsed(stage, now) : stage.activeElapsedSeconds, runningSince: null, endedAt: now, endReason: 'TEACHER_ADVANCED' },
      })
      await tx.trainingSessionRound.update({
        where: { id: nextInOrder.id },
        data: { lifecycle: 'RUNNING', startedAt: now, runningSince: now },
      })
      await tx.trainingRoundMember.updateMany({ where: { roundId: nextInOrder.id, status: 'confirmed' }, data: { activeFrom: now } })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { currentRoundId: nextInOrder.id, statusRevision: { increment: 1 } } })
      await grantStageProblemAccess(tx, nextInOrder.id)
    } else if (body.type === 'END') {
      if (!['RUNNING', 'PAUSED'].includes(stage.lifecycle)) throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_ACTIVE', '阶段当前不能结束')
      await tx.trainingSessionRound.update({
        where: { id: stageId },
        data: { lifecycle: 'ENDED', activeElapsedSeconds: stage.lifecycle === 'RUNNING' ? runningElapsed(stage, now) : stage.activeElapsedSeconds, runningSince: null, endedAt: now, endReason: 'TEACHER_ADVANCED' },
      })
      await tx.trainingSession.update({ where: { id: sessionId }, data: { currentRoundId: null, statusRevision: { increment: 1 } } })
    }
    await appendEvent(tx, sessionId, `STAGE_${body.type}`, 'ALL', null, { stageId, ...body.payload })
  })
  await reconcileSessionParticipants(sessionId)
  return getTrainingWorkspace(userId, sessionId)
}
export async function executeTrainingFocusCommand(userId: string, sessionId: string, body: any) {
  const session = await assertManage(userId, sessionId)
  const stage = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : null
  if (!stage || !['RUNNING', 'PAUSED'].includes(stage.lifecycle)) throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_ACTIVE', '当前没有可操作的阶段')
  await prisma.$transaction(async tx => {
    await lockTrainingSession(tx, sessionId, body.expectedRevision)
    if (body.type === 'FOCUS_PROBLEM') {
      const sessionProblemId = String(body.payload?.sessionProblemId || '')
      if (!stage.Assignments.some(item => item.sessionProblemId === sessionProblemId && item.active)) throw new TrainingEngineError(422, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '聚焦题目不在当前阶段')
      await tx.trainingSessionOverlay.create({ data: { sessionId, type: 'FOCUS_PROBLEM', targetType: body.targetType, targetId: body.targetId, sessionProblemId, payload: asJson(body.payload), createdBy: userId } })
    } else {
      await tx.trainingSessionOverlay.updateMany({ where: { sessionId, status: 'active', type: 'FOCUS_PROBLEM' }, data: { status: 'ended', endedAt: new Date() } })
    }
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, sessionId, body.type, body.targetType, body.targetId, body.payload)
  })
  return getTrainingWorkspace(userId, sessionId)
}
export async function actOnTrainingInvitation(userId: string, invitationId: string, body: any) {
  const invitation = await prisma.trainingInvitation.findUnique({ where: { id: invitationId }, include: { Session: { select: { id: true, organizationId: true, teamId: true, createdBy: true } } } })
  if (!invitation || invitation.inviteeUserId !== userId) throw new TrainingEngineError(404, 'TRAINING_INVITATION_NOT_FOUND', '训练邀请不存在')
  if (invitation.status !== 'pending' || invitation.expiresAt <= new Date()) throw new TrainingEngineError(409, 'TRAINING_INVITATION_EXPIRED', '训练邀请已经失效')
  if (!await canManageSession(invitation.invitedBy, invitation.Session)) {
    throw new TrainingEngineError(409, 'TRAINING_INVITATION_EXPIRED', '邀请人已无权管理该训练')
  }
  if (body.action === 'REJECT') {
    return prisma.$transaction(async tx => {
      await tx.trainingRoundMember.updateMany({
        where: { invitedUserId: userId, status: 'pending', Round: { sessionId: invitation.sessionId } },
        data: { status: 'rejected' },
      })
      const result = await tx.trainingInvitation.update({
        where: { id: invitationId },
        data: { status: 'rejected', rejectedAt: new Date() },
        select: { id: true, status: true },
      })
      await appendEvent(tx, invitation.sessionId, 'INVITATION_REJECTED', 'USER', userId)
      return result
    })
  }
  const scopeValid = invitation.Session.organizationId
    ? await isOrganizationMember(userId, invitation.Session.organizationId)
    : invitation.Session.teamId ? await isTeamMember(userId, invitation.Session.teamId) : false
  if (!scopeValid) throw new TrainingEngineError(403, 'TRAINING_INVITATION_SCOPE_INVALID', '你已不具备该训练的参加资格')
  return prisma.$transaction(async tx => {
    const participant = await tx.trainingSessionParticipant.upsert({
      where: { sessionId_userId: { sessionId: invitation.sessionId, userId } },
      update: { status: 'active', accessRevokedAt: null },
      create: { sessionId: invitation.sessionId, userId, joinSource: 'invitation' },
    })
    const pending = await tx.trainingRoundMember.findMany({
      where: { invitedUserId: userId, status: 'pending', Round: { sessionId: invitation.sessionId, lifecycle: { not: 'ENDED' } } },
      select: { id: true, roundId: true, Round: { select: { lifecycle: true } } },
    })
    for (const member of pending) await tx.trainingRoundMember.update({
      where: { id: member.id },
      data: { invitedUserId: null, participantId: participant.id, status: 'confirmed', confirmedAt: new Date(), activeFrom: member.Round.lifecycle === 'RUNNING' ? new Date() : null },
    })
    for (const roundId of new Set(pending.filter(member => member.Round.lifecycle === 'RUNNING').map(member => member.roundId))) {
      await grantStageProblemAccess(tx, roundId)
    }
    await tx.trainingRoundMember.updateMany({ where: { invitedUserId: userId, status: 'pending', Round: { sessionId: invitation.sessionId, lifecycle: 'ENDED' } }, data: { status: 'expired' } })
    const result = await tx.trainingInvitation.update({ where: { id: invitationId }, data: { status: 'accepted', acceptedAt: new Date() }, select: { id: true, status: true } })
    await appendEvent(tx, invitation.sessionId, 'INVITATION_ACCEPTED', 'USER', userId)
    return result
  })
}
export async function saveTrainingDraft(userId: string, sessionId: string, sessionProblemId: string, body: any) {
  const session = await assertAccess(userId, sessionId)
  const problem = session.Problems.find(item => item.id === sessionProblemId)
  if (!problem) throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
  if (!await canManageSession(userId, session)) {
    const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
    if (!(await resolveEffectiveSessionProblems(sessionId, participant.id)).some(item => item.id === sessionProblemId)) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在你的训练题集中')
  }
  const code = String(body.code || '')
  if (Buffer.byteLength(code, 'utf8') > 1024 * 1024) throw new TrainingEngineError(422, 'TRAINING_DRAFT_TOO_LARGE', '代码不能超过 1 MiB')
  const key = { sessionId_userId_sessionProblemId: { sessionId, userId, sessionProblemId } }
  const existing = await prisma.trainingSessionProblemDraft.findUnique({ where: key })
  if (body.expectedRevision && existing && existing.revision !== Number(body.expectedRevision)) throw new TrainingEngineError(409, 'TRAINING_DRAFT_CONFLICT', '草稿已被其他页面更新')
  return prisma.trainingSessionProblemDraft.upsert({
    where: key,
    update: { language: body.language, code, inputFilename: body.inputFilename || null, outputFilename: body.outputFilename || null, editorFocused: Boolean(body.editorFocused), revision: { increment: 1 } },
    create: { sessionId, userId, sessionProblemId, language: body.language, code, inputFilename: body.inputFilename || null, outputFilename: body.outputFilename || null, editorFocused: Boolean(body.editorFocused) },
  })
}
export async function getTrainingDraft(userId: string, sessionId: string, sessionProblemId: string) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  if (!manager) {
    const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
    const accessGrants = await prisma.trainingRoundProblemAccess.findMany({
      where: { participantId: participant.id, Round: { sessionId } },
      select: { roundId: true, groupId: true, sessionProblemId: true },
    })
    const visible = visibleRounds(session, participant.id, false, accessGrants)
      .some((stage: any) => stage.Assignments.some((assignment: any) => assignment.sessionProblemId === sessionProblemId))
    if (!visible) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_VISIBLE', '该题不属于你参加过的阶段')
  }
  return prisma.trainingSessionProblemDraft.findUnique({ where: { sessionId_userId_sessionProblemId: { sessionId, userId, sessionProblemId } } })
}
export async function recordHeartbeat(userId: string, sessionId: string, body: any) {
  const session = await assertAccess(userId, sessionId)
  const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
  const sessionProblemId = String(body.sessionProblemId)
  if (!(await resolveEffectiveSessionProblems(sessionId, participant.id)).some(problem => problem.id === sessionProblemId)) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在你的训练题集中')
  const now = new Date()
  const elapsed = participant.lastHeartbeatAt ? Math.min(60, Math.max(0, Math.floor((now.getTime() - participant.lastHeartbeatAt.getTime()) / 1000))) : 0
  const active = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId)?.lifecycle === 'RUNNING' : false
  return prisma.$transaction(async tx => {
    const updatedParticipant = await tx.trainingSessionParticipant.update({ where: { id: participant.id }, data: { lastHeartbeatAt: now, activeSeconds: { increment: elapsed }, currentSessionProblemId: sessionProblemId } })
    const progress = await tx.trainingSessionProblemProgress.upsert({
      where: { participantId_sessionProblemId: { participantId: participant.id, sessionProblemId } },
      update: { lastOpenedAt: now, activeSeconds: { increment: body.pageVisible && body.editorFocused && active ? elapsed : 0 }, lastProgressAt: now },
      create: { participantId: participant.id, sessionProblemId, status: 'WORKING', firstOpenedAt: now, lastOpenedAt: now, lastProgressAt: now },
    })
    return { participant: updatedParticipant, progress }
  })
}
function cumulativeTrainingElapsed(session: NonNullable<Awaited<ReturnType<typeof loadSession>>>) {
  if (!session.currentRoundId) return 0
  return session.Rounds.reduce((total, stage) => total + (stage.lifecycle === 'ENDED' ? stage.activeElapsedSeconds : stage.id === session.currentRoundId ? runningElapsed(stage) : 0), 0)
}
export async function submitTrainingSolution(userId: string, sessionId: string, body: any) {
  const session = await assertAccess(userId, sessionId)
  assertTrainingSubmissionWindow(session)
  const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
  const sessionProblemId = String(body.sessionProblemId)
  const sessionProblem = (await resolveEffectiveSessionProblems(sessionId, participant.id)).find(problem => problem.id === sessionProblemId)
  if (!sessionProblem) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在你的训练题集中')
  const language = boundedText(body.language, 30, '语言', 1)
  const code = String(body.code || '')
  if (!code.trim() || Buffer.byteLength(code, 'utf8') > 1024 * 1024) throw new TrainingEngineError(422, 'INVALID_SUBMISSION_CODE', '代码不能为空且不能超过 1 MiB')
  const io = normalizeSubmissionIo({ inputFilename: body.inputFilename, outputFilename: body.outputFilename, problemType: null })
  const submission = await createQueuedSubmissionWithRun({
    userId, workspaceScope: session.organizationId ? 'campus' : 'personal', organizationId: session.organizationId,
    oj: sessionProblem.Problem.platform, problemId: sessionProblem.Problem.problemId, language, code,
    codeLength: Buffer.byteLength(code, 'utf8'), submitMethod: 'local', problemInternalId: sessionProblem.problemId,
    submitScope: 'training_engine', trainingSessionId: sessionId, trainingSessionProblemId: sessionProblemId,
    trainingRoundId: session.currentRoundId, ...io, isGlobalVisible: false,
  }, { requestedBy: userId })
  await prisma.submission.update({ where: { id: submission.id }, data: { trainingElapsedSeconds: cumulativeTrainingElapsed(session) } })
  return submission
}
export async function syncTrainingEngineSubmission(input: { id: number; userId: string; trainingSessionId: string | null; trainingSessionProblemId: string | null; result: string | null; score: number | null }) {
  if (!input.trainingSessionId || !input.trainingSessionProblemId || !input.result) return
  await prisma.$transaction(async tx => {
    if (await tx.trainingSessionScoreEvent.findUnique({ where: { submissionId: input.id } })) return
    const participant = await tx.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId: input.trainingSessionId!, userId: input.userId } } })
    if (!participant) return
    const key = { participantId_sessionProblemId: { participantId: participant.id, sessionProblemId: input.trainingSessionProblemId! } }
    const existing = await tx.trainingSessionProblemProgress.findUnique({ where: key })
    const accepted = isAccepted(input.result)
    const score = input.score ?? (accepted ? 100 : 0)
    const bestScore = Math.max(existing?.bestScore ?? 0, score)
    const completed = Boolean(existing?.acAt) || accepted || bestScore >= 100
    await tx.trainingSessionProblemProgress.upsert({
      where: key,
      update: { status: completed ? 'COMPLETED' : 'WORKING', attemptCount: { increment: 1 }, bestScore, bestVerdict: existing?.acAt ? existing.bestVerdict : accepted ? 'Accepted' : input.result, acAt: existing?.acAt || (accepted ? new Date() : null), lastSubmissionAt: new Date(), lastProgressAt: new Date() },
      create: { participantId: participant.id, sessionProblemId: input.trainingSessionProblemId!, status: completed ? 'COMPLETED' : 'WORKING', attemptCount: 1, bestScore, bestVerdict: accepted ? 'Accepted' : input.result, acAt: accepted ? new Date() : null, lastSubmissionAt: new Date(), lastProgressAt: new Date() },
    })
    await tx.trainingSessionScoreEvent.create({ data: { sessionId: input.trainingSessionId!, participantId: participant.id, sessionProblemId: input.trainingSessionProblemId!, submissionId: input.id, score, verdict: input.result } })
    await appendEvent(tx, input.trainingSessionId!, 'SUBMISSION_JUDGED', 'USER', input.userId, { sessionProblemId: input.trainingSessionProblemId, result: input.result, score })
  })
}

type TrainingRankingSubmission = {
  id: number
  userId: string
  trainingSessionProblemId: string | null
  trainingElapsedSeconds: number | null
  createdAt: Date
  CurrentJudgeRun?: { status?: string | null; result?: string | null; score?: number | null } | null
}
export function calculateTrainingRankingMetrics(input: { format: string; effectiveProblemIds: Iterable<string>; submissions: TrainingRankingSubmission[]; userId: string }) {
  const effective = new Set(input.effectiveProblemIds)
  const base = { completed: 0, total: effective.size, score: 0, attempts: 0, penaltyMinutes: 0 }
  const history = (problemId: string) => input.submissions
    .filter(item => item.userId === input.userId && item.trainingSessionProblemId === problemId && item.CurrentJudgeRun?.status === 'FINALIZED')
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)
  if (input.format === 'OI' || input.format === 'IOI') {
    let completed = 0, score = 0, attempts = 0
    for (const problemId of effective) {
      const entries = history(problemId)
      attempts += entries.length
      if (!entries.length) continue
      const scores = entries.map(item => Math.max(0, Math.min(100, Number(item.CurrentJudgeRun?.score ?? (isAccepted(item.CurrentJudgeRun?.result) ? 100 : 0)))))
      const value = input.format === 'IOI' ? Math.max(...scores) : scores[scores.length - 1]
      score += value
      if (value >= 100) completed++
    }
    return { ...base, completed, score, attempts }
  }
  let completed = 0, attempts = 0, penaltyMinutes = 0
  for (const problemId of effective) {
    const entries = history(problemId)
    const acceptedIndex = entries.findIndex(item => isAccepted(item.CurrentJudgeRun?.result))
    if (acceptedIndex < 0) {
      attempts += entries.filter(item => isPenaltyVerdict(item.CurrentJudgeRun?.result)).length
      continue
    }
    const before = entries.slice(0, acceptedIndex).filter(item => isPenaltyVerdict(item.CurrentJudgeRun?.result)).length
    completed++
    attempts += before + 1
    penaltyMinutes += Math.floor(Math.max(0, entries[acceptedIndex].trainingElapsedSeconds || 0) / 60) + before * 20
  }
  return { ...base, completed, attempts, penaltyMinutes }
}
async function rankingRows(userId: string, sessionId: string, requestedStageId?: string, requestedGroupId?: string) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const participant = await prisma.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId, userId } } })
  const stage = requestedStageId
    ? session.Rounds.find(item => item.id === requestedStageId)
    : session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : [...session.Rounds].reverse()[0]
  if (!stage) throw new TrainingEngineError(404, 'TRAINING_STAGE_NOT_FOUND', '阶段不存在')
  const viewerMembership = participant ? stage.Groups.flatMap(group => group.Members).find(member => member.participantId === participant.id && member.status === 'confirmed') : null
  const group = requestedGroupId ? stage.Groups.find(item => item.id === requestedGroupId) : manager ? stage.Groups[0] : stage.Groups.find(item => item.id === viewerMembership?.groupId)
  if (!group) throw new TrainingEngineError(404, 'TRAINING_GROUP_NOT_FOUND', '阶段分组不存在')
  if (!manager && group.id !== viewerMembership?.groupId) throw new TrainingEngineError(403, 'TRAINING_RANKING_GROUP_FORBIDDEN', '只能查看自己参加分组的排名')
  const members = group.Members.filter(member => member.status === 'confirmed' && member.Participant)
  const problemIds = stage.Assignments.filter(item => item.groupId === group.id && item.active).map(item => item.sessionProblemId)
  const allowedStageIds = session.Rounds.filter(item => item.orderIndex <= stage.orderIndex).map(item => item.id)
  const submissions = await prisma.submission.findMany({
    where: { trainingSessionId: sessionId, trainingRoundId: { in: allowedStageIds }, userId: { in: members.map(member => member.Participant!.userId) }, trainingSessionProblemId: { in: problemIds } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  })
  const names = await participantDisplayNames(session, members.map(member => member.Participant!.userId))
  const rows = members.map(member => ({
    user: names.get(member.Participant!.userId)!,
    ...calculateTrainingRankingMetrics({ format: group.format, effectiveProblemIds: problemIds, submissions, userId: member.Participant!.userId }),
  }))
  rows.sort((a, b) => group.format === 'ACM'
    ? b.completed - a.completed || a.penaltyMinutes - b.penaltyMinutes || a.user.username.localeCompare(b.user.username)
    : b.score - a.score || b.completed - a.completed || a.user.username.localeCompare(b.user.username))
  return { stageId: stage.id, format: group.format, scope: 'group' as const, groupId: group.id, entries: rows.map((row, index) => ({ rank: index + 1, ...row })) }
}
export async function getTrainingPeerProgress(userId: string, sessionId: string, stageId?: string, groupId?: string) {
  return rankingRows(userId, sessionId, stageId, groupId)
}
export async function getCoachDashboard(userId: string, sessionId: string) {
  const session = await assertManage(userId, sessionId)
  const stage = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : null
  if (!stage) return { session: summary(session), participants: [], summary: { total: 0, working: 0, completed: 0 } }

  const activeGroups = stage.Groups.filter(group => group.status === 'active')
  const confirmedMembers = activeGroups.flatMap(group => group.Members
    .filter(member => member.status === 'confirmed' && member.Participant)
    .map(member => ({ group, participant: member.Participant! })))
  const participantIds = [...new Set(confirmedMembers.map(item => item.participant.id))]
  const participants = await prisma.trainingSessionParticipant.findMany({
    where: { id: { in: participantIds }, sessionId, status: 'active', accessRevokedAt: null },
    include: { Progress: true },
    orderBy: { joinedAt: 'asc' },
  })
  const membershipByParticipant = new Map(confirmedMembers.map(item => [item.participant.id, item.group]))
  const problemIdsByGroup = new Map(activeGroups.map(group => [group.id, stage.Assignments
    .filter(assignment => assignment.active && assignment.groupId === group.id)
    .map(assignment => assignment.sessionProblemId)]))
  const allowedStageIds = session.Rounds.filter(item => item.orderIndex <= stage.orderIndex).map(item => item.id)
  const allProblemIds = [...new Set([...problemIdsByGroup.values()].flat())]
  const submissions = participants.length && allProblemIds.length ? await prisma.submission.findMany({
    where: {
      trainingSessionId: sessionId,
      trainingRoundId: { in: allowedStageIds },
      userId: { in: participants.map(item => item.userId) },
      trainingSessionProblemId: { in: allProblemIds },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  }) : []
  const names = await participantDisplayNames(session, participants.map(item => item.userId))
  const now = Date.now()
  const rows = participants.flatMap(participant => {
    const group = membershipByParticipant.get(participant.id)
    if (!group) return []
    const problemIds = problemIdsByGroup.get(group.id) || []
    const metrics = calculateTrainingRankingMetrics({ format: group.format, effectiveProblemIds: problemIds, submissions, userId: participant.userId })
    const ids = new Set(problemIds)
    const progress = participant.Progress.filter(item => ids.has(item.sessionProblemId))
    const latestSubmission = [...submissions].reverse().find(item => item.userId === participant.userId && item.trainingRoundId === stage.id && item.trainingSessionProblemId && ids.has(item.trainingSessionProblemId))
    return [{
      id: participant.id, user: names.get(participant.userId)!, currentGroupId: group.id,
      currentSessionProblemId: participant.currentSessionProblemId, activeSeconds: participant.activeSeconds,
      online: Boolean(participant.lastHeartbeatAt && now - participant.lastHeartbeatAt.getTime() < 90_000),
      completed: metrics.completed, total: metrics.total, progress,
      latestSubmission: latestSubmission ? {
        id: latestSubmission.id,
        sessionProblemId: latestSubmission.trainingSessionProblemId!,
        status: latestSubmission.CurrentJudgeRun?.status || 'QUEUED',
        result: latestSubmission.CurrentJudgeRun?.result || null,
        createdAt: latestSubmission.createdAt,
      } : null,
    }]
  })
  return { session: summary(session), participants: rows, summary: { total: rows.length, working: rows.filter(item => item.completed < item.total).length, completed: rows.filter(item => item.total > 0 && item.completed === item.total).length } }
}
export async function getTrainingReport(userId: string, sessionId: string) {
  const session = await assertManage(userId, sessionId)
  const groupChanges = await prisma.trainingSessionGroupChange.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } })
  const latest = [...session.Rounds].reverse().find(stage => stage.Groups.length)
  const ranking = latest ? await rankingRows(userId, sessionId, latest.id, latest.Groups[0].id) : null
  return { session: summary(session), rounds: session.Rounds, groupChanges, ranking }
}
export async function listTrainingEvents(userId: string, sessionId: string, after: number) {
  const session = await assertAccess(userId, sessionId)
  const events = await prisma.trainingSessionEvent.findMany({
    where: { sessionId, seq: { gt: Math.max(0, after) }, expiresAt: { gt: new Date() } },
    orderBy: { seq: 'asc' },
    take: 200,
  })
  if (await canManageSession(userId, session)) return events
  const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
  const accessGrants = await prisma.trainingRoundProblemAccess.findMany({
    where: { participantId: participant.id, Round: { sessionId } },
    select: { roundId: true, groupId: true, sessionProblemId: true },
  })
  const stages = visibleRounds(session, participant.id, false, accessGrants)
  const stageIds = new Set(stages.map((stage: any) => stage.id))
  const groupIds = new Set(stages.flatMap((stage: any) => stage.Groups.map((group: any) => group.id)))
  return events.filter(event => {
    if (event.targetType === 'USER' && event.targetId !== userId) return false
    if (event.targetType === 'GROUP' && (!event.targetId || !groupIds.has(event.targetId))) return false
    const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown>
      : null
    const stageId = payload && typeof payload.stageId === 'string' ? payload.stageId : null
    return !stageId || stageIds.has(stageId)
  })
}
export async function processDueTrainingSessions(now = new Date()) {
  const stages = await prisma.trainingSessionRound.findMany({ where: { lifecycle: 'RUNNING', timeLimitSeconds: { not: null } } })
  let ended = 0
  for (const stage of stages) {
    if (runningElapsed(stage, now) < Number(stage.timeLimitSeconds)) continue
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`training-session:${stage.sessionId}`}, 0)) IS NULL AS locked`
      const current = await tx.trainingSessionRound.findUnique({ where: { id: stage.id } })
      if (!current || current.lifecycle !== 'RUNNING' || runningElapsed(current, now) < Number(current.timeLimitSeconds)) return
      await tx.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'ENDED', activeElapsedSeconds: runningElapsed(current, now), runningSince: null, endedAt: now, endReason: 'TIME_REACHED' } })
      await tx.trainingSession.update({ where: { id: stage.sessionId }, data: { currentRoundId: null, statusRevision: { increment: 1 } } })
      await appendEvent(tx, stage.sessionId, 'STAGE_TIME_REACHED', 'ALL', null, { stageId: stage.id })
      ended++
    })
  }
  return ended
}
