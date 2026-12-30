import { assertNewPersonalReference, freezeActivityEvaluation, readActivityEvaluation } from '../problem/activity-evaluation-snapshot'
import { canReferencePersonalProblem } from '../problem/problem.authorization'
import type { Prisma, TrainingEngineTargetType, TrainingStageFormat } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { publicDifficultyDto } from '../problem/problem-difficulty-policy'
import { prisma } from '../../prisma'
import { organizationCapabilityScope, resolveOrganizationAuthorization, resolveOrganizationAuthorizationsForOrganization } from '../authorization/capabilities'
import { isOrganizationContestAdmin, isOrganizationMember, isTeamAdmin, isTeamMember } from './training-auth.service'
import { createQueuedSubmissionWithRun } from '../judge/application/judge-run.service'
import { requireStandardSubmissionIo, SubmissionIoError } from '../judge/domain/submission-io'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../problem/problem-data-readiness.service'
import { assertJudgeLanguage } from '../judge/application/judge-language.service'
import {
  CURRENT_JUDGE_RUN_SELECT,
  currentJudgeResultWhere,
} from '../judge/application/judge-read-projection'
import { notificationService } from '../notification/notification.service'
import { fileService } from '../../lib/storage'
import {
  assertTrainingScopeManagement,
  listTrainingParticipantCandidates as listCandidates,
  validateTrainingStageMembers,
  type TrainingJoinAction,
} from './application/training-roster.service'
import { TrainingEngineError } from './training-engine.errors'
import { assertTrainingFileReferences, trainingFileId } from './training-file-reference'
import {
  reconcileParticipantCurrentProblem,
  resolveCurrentRoundMembership,
  resolveEffectiveSessionProblems,
  resolveFocusProblemIdsFromSnapshot,
} from './training-effective-problems.service'

export { TrainingEngineError } from './training-engine.errors'

type TrainingRequestIdentity = { accountRole?: string | null; organizationId?: number | null; userId?: number | null }
type StageMemberInput = { userId: number; requestedAction: TrainingJoinAction }
type StageGroupInput = {
  id?: number
  clientKey?: string
  name: string
  format: TrainingStageFormat
  members: StageMemberInput[]
  problems: Array<{ problemId: number; alias?: string | null }>
}
type TrainingSolutionReleasePolicy = 'NEVER' | 'AFTER_STAGE' | 'ALWAYS'
type StageVisibilityInput = {
  problemIdVisible?: boolean | null
  solutionReleasePolicy?: TrainingSolutionReleasePolicy | null
  includeAdminInRanking?: boolean | null
}
type StageInput = { name: string; durationSeconds: number; scheduledStartAt?: string | null; groups: StageGroupInput[]; visibility?: StageVisibilityInput }

function parseScheduledStartAt(raw?: string | null): Date | null {
  if (!raw) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) throw new TrainingEngineError(422, 'TRAINING_INVALID_START_TIME', '开始时间格式无效')
  return date
}

const problemSelect = {
  id: true,
  platform: true,
  problemId: true,
  title: true,
  difficulty: true,
  difficultyStatus: true,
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
function trainingSolutionPolicy(value: unknown, fallback: TrainingSolutionReleasePolicy = 'ALWAYS'): TrainingSolutionReleasePolicy {
  const normalized = String(value ?? fallback).toUpperCase()
  if (!['NEVER', 'AFTER_STAGE', 'ALWAYS'].includes(normalized)) throw new TrainingEngineError(422, 'TRAINING_VISIBILITY_INVALID', '题解开放策略无效')
  return normalized as TrainingSolutionReleasePolicy
}
function asJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value == null ? undefined : JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

type TrainingContentItem = {
  id: string
  label: string
  format: 'markdown' | 'pdf'
  language?: string | null
  content?: string | null
  fileUrl?: string | null
  visibility?: 'PUBLIC' | 'MANAGER_ONLY'
}
type TrainingContentSnapshot = {
  version: 1
  statements: TrainingContentItem[]
  solutions: TrainingContentItem[]
  attachments: Array<{ id: string; fileName: string; fileSize: number; fileUrl: string; description?: string | null }>
}

function contentLabel(kind: '题面' | '题解', format: string, language?: string | null) {
  const languageLabel = language?.toLowerCase().startsWith('zh') ? '中文' : language?.toLowerCase().startsWith('en') ? '英文' : ''
  return [languageLabel, format === 'pdf' ? 'PDF' : kind].filter(Boolean).join(' ') || kind
}

function trainingScopedFileUrl(sessionId: number, fileId: string, query: { stageId: number; groupId: number; sessionProblemId: number }) {
  const params = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]))
  return `/api/training-sessions/${encodeURIComponent(sessionId)}/problem-files/${encodeURIComponent(fileId)}?${params}`
}

function scopeTrainingMarkdown(
  content: string | null | undefined,
  sessionId: number,
  query: { stageId: number; groupId: number; sessionProblemId: number },
) {
  return content?.replace(/\/api\/files\/([^/\s)"']+)\/download/g, (_match, fileId: string) =>
    trainingScopedFileUrl(sessionId, fileId, query)) ?? content
}

function createTrainingContentSnapshot(problem: any): TrainingContentSnapshot {
  const statementRows = (problem.ProblemStatement || []).filter((item: any) => item.type !== 'solution')
  const legacySolutions = (problem.ProblemStatement || []).filter((item: any) => item.type === 'solution')
  const statements = statementRows.map((item: any) => ({
    id: item.id,
    label: contentLabel('题面', item.format, item.language),
    format: item.format === 'pdf' ? 'pdf' as const : 'markdown' as const,
    language: item.language || null,
    content: item.content || null,
    fileUrl: item.fileUrl || null,
  }))
  const publishedSolutions = (problem.ProblemSolution || []).flatMap((solution: any) => solution.CurrentVersion ? [{
    id: solution.CurrentVersion.id,
    label: solution.title || solution.CurrentVersion.title || '题解',
    format: 'markdown' as const,
    language: solution.CurrentVersion.language || null,
    content: solution.CurrentVersion.contentMarkdown,
    fileUrl: null,
    visibility: solution.visibilityPolicy === 'PUBLIC' ? 'PUBLIC' as const : 'MANAGER_ONLY' as const,
  }] : [])
  const fallbackSolutions = legacySolutions.map((item: any) => ({
    id: item.id,
    label: contentLabel('题解', item.format, item.language),
    format: item.format === 'pdf' ? 'pdf' as const : 'markdown' as const,
    language: item.language || null,
    content: item.content || null,
    fileUrl: item.fileUrl || null,
    visibility: problem.solutionVisible ? 'PUBLIC' as const : 'MANAGER_ONLY' as const,
  }))
  if (!publishedSolutions.length && !fallbackSolutions.length && (problem.solutionMarkdown || problem.solutionPdfUrl)) {
    fallbackSolutions.push({
      id: 'legacy-solution',
      label: problem.solutionPdfUrl ? 'PDF 题解' : '题解',
      format: problem.solutionPdfUrl ? 'pdf' : 'markdown',
      language: 'zh',
      content: problem.solutionMarkdown || null,
      fileUrl: problem.solutionPdfUrl || null,
      visibility: problem.solutionVisible ? 'PUBLIC' : 'MANAGER_ONLY',
    })
  }
  const snapshot: TrainingContentSnapshot = {
    version: 1,
    statements,
    solutions: [...publishedSolutions, ...fallbackSolutions],
    attachments: (problem.ProblemAttachment || []).map((item: any) => ({
      id: item.id,
      fileName: item.fileName,
      fileSize: item.fileSize,
      fileUrl: item.fileUrl,
      description: item.description || null,
    })),
  }
  assertTrainingFileReferences(snapshot)
  return snapshot
}

function readTrainingContentSnapshot(value: unknown): TrainingContentSnapshot {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const snapshot = value as Partial<TrainingContentSnapshot>
    if (snapshot.version === 1) return {
      version: 1,
      statements: Array.isArray(snapshot.statements) ? snapshot.statements : [],
      solutions: Array.isArray(snapshot.solutions) ? snapshot.solutions : [],
      attachments: Array.isArray(snapshot.attachments) ? snapshot.attachments : [],
    }
  }
  const legacy = Array.isArray(value) ? value as Array<any> : []
  return {
    version: 1,
    statements: legacy.filter(item => item?.type !== 'solution').map((item, index) => ({
      id: String(item.id || `legacy-statement-${index}`),
      label: contentLabel('题面', String(item.format || 'markdown'), item.language),
      format: item.format === 'pdf' ? 'pdf' : 'markdown',
      language: item.language || null,
      content: item.content || null,
      fileUrl: item.fileUrl || null,
    })),
    solutions: legacy.filter(item => item?.type === 'solution').map((item, index) => ({
      id: String(item.id || `legacy-solution-${index}`),
      label: contentLabel('题解', String(item.format || 'markdown'), item.language),
      format: item.format === 'pdf' ? 'pdf' : 'markdown',
      language: item.language || null,
      content: item.content || null,
      fileUrl: item.fileUrl || null,
      visibility: 'MANAGER_ONLY',
    })),
    attachments: [],
  }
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

function trainingStageHasTime(stage: { timeLimitSeconds?: number | null; activeElapsedSeconds: number; runningSince?: Date | null }, now = new Date()) {
  return stage.timeLimitSeconds != null && runningElapsed(stage, now) < stage.timeLimitSeconds
}

export function assertTrainingSubmissionWindow(session: {
  currentRoundId: number | null
  Rounds: Array<{ id: number; lifecycle: string; timeLimitSeconds?: number | null; activeElapsedSeconds: number; runningSince?: Date | null }>
}, now = new Date()) {
  if (!session.currentRoundId) throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_RUNNING', '当前没有进行中的阶段')
  const stage = session.Rounds.find(item => item.id === session.currentRoundId)
  if (!stage || stage.lifecycle !== 'RUNNING') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_RUNNING', '当前阶段没有开放提交')
  if (!trainingStageHasTime(stage, now)) {
    throw new TrainingEngineError(409, 'TRAINING_STAGE_TIME_REACHED', '当前阶段时间已结束，不能继续提交')
  }
}

function isGlobalTrainingRequest(identity: TrainingRequestIdentity) {
  return identity.accountRole === 'platform_admin' || identity.accountRole === 'super_admin'
}
async function globalRole(userId: number) {
  return prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } })
}
export async function canManageSession(userId: number, session: { teamId: number | null; organizationId: number | null; createdBy: string }) {
  const user = await globalRole(userId)
  if (!user || user.status !== 'active') return false
  if (['super_admin', 'platform_admin'].includes(user.role) || session.createdBy === String(userId)) return true
  if (session.teamId) return isTeamAdmin(userId, session.teamId)
  if (session.organizationId) return isOrganizationContestAdmin(userId, session.organizationId, Number(session.createdBy))
  return false
}
export async function canAccessSession(userId: number, session: { id: number; teamId: number | null; organizationId: number | null; createdBy: string }) {
  const user = await globalRole(userId)
  if (!user || user.status !== 'active') return false
  if (await canManageSession(userId, session)) return true
  const participant = await prisma.trainingSessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId: session.id, userId } },
    select: { status: true, accessRevokedAt: true },
  })
  return participant?.status === 'active' && !participant.accessRevokedAt
}
export async function assertTrainingScopeContextForUser(identity: TrainingRequestIdentity, scope: { organizationId?: number | null; teamId?: number | null }) {
  if (isGlobalTrainingRequest(identity)) return
  const organizationId = scope.organizationId || null
  const teamId = scope.teamId || null
  if (organizationId && identity.organizationId !== organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '训练范围不属于当前校园上下文')
  if (!teamId) return
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { scope: true, organizationId: true } })
  if (!team) throw new TrainingEngineError(404, 'TRAINING_TEAM_NOT_FOUND', '训练团队不存在')
  if (team.scope === 'campus' && team.organizationId !== identity.organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '训练团队不属于当前校园上下文')
  if (team.scope !== 'campus' && identity.organizationId) throw new TrainingEngineError(403, 'TRAINING_SCOPE_CONTEXT_MISMATCH', '个人团队不能在校园上下文中使用')
}
export async function assertTrainingSessionContextForUser(identity: TrainingRequestIdentity, sessionId: number) {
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

export async function loadSession(id: number) {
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
async function assertManage(userId: number, sessionId: number) {
  const session = await loadSession(sessionId)
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (!await canManageSession(userId, session)) throw new TrainingEngineError(403, 'TRAINING_FORBIDDEN', '无权管理该训练')
  return session
}
async function assertAccess(userId: number, sessionId: number) {
  const session = await loadSession(sessionId)
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (!await canAccessSession(userId, session)) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  return session
}
function assertRevision(actual: number, expected: unknown) {
  if (actual !== Number(expected)) throw new TrainingEngineError(409, 'TRAINING_REVISION_CONFLICT', '训练设置已被其他页面更新，请刷新后核对')
}
async function lockTrainingSession(tx: Prisma.TransactionClient, sessionId: number, expectedRevision?: unknown) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`training-session:${sessionId}`}, 0)) IS NULL AS locked`
  const session = await tx.trainingSession.findUnique({ where: { id: sessionId } })
  if (!session) throw new TrainingEngineError(404, 'TRAINING_NOT_FOUND', '训练不存在')
  if (expectedRevision !== undefined) assertRevision(session.statusRevision, expectedRevision)
  return session
}
async function appendEvent(tx: Prisma.TransactionClient, sessionId: number, type: string, targetType: TrainingEngineTargetType = 'ALL', targetId: string | null = null, payload?: unknown) {
  const sequence = await tx.trainingSession.update({ where: { id: sessionId }, data: { eventSeq: { increment: 1 } }, select: { eventSeq: true } })
  return tx.trainingSessionEvent.create({ data: { sessionId, seq: sequence.eventSeq, type, targetType, targetId, payload: asJson(payload), expiresAt: new Date(Date.now() + 14 * 24 * 3600_000) } })
}
function containerState(session: { currentRoundId: number | null; Rounds?: Array<{ id: number; lifecycle: string }> }) {
  const current = session.currentRoundId ? session.Rounds?.find(item => item.id === session.currentRoundId) : null
  return current?.lifecycle === 'RUNNING' ? 'RUNNING' as const : current?.lifecycle === 'PAUSED' ? 'PAUSED' as const : 'IDLE' as const
}
function displayState(session: { currentRoundId: number | null; Rounds?: Array<{ id: number; lifecycle: string }> }) {
  const state = containerState(session)
  if (state === 'RUNNING' || state === 'PAUSED') return state
  const rounds = session.Rounds || []
  const hasStarted = rounds.some(item => item.lifecycle !== 'PENDING')
  const hasPending = rounds.some(item => item.lifecycle === 'PENDING')
  return !hasStarted && hasPending ? 'PENDING' as const : 'NO_ACTIVE_STAGE' as const
}
const DISPLAY_STATE_ORDER: Record<'RUNNING' | 'PAUSED' | 'PENDING' | 'NO_ACTIVE_STAGE', number> = {
  RUNNING: 0,
  PAUSED: 1,
  PENDING: 2,
  NO_ACTIVE_STAGE: 3,
}
function publicTrainingProblem<T extends { Problem: { difficulty?: string | null; difficultyStatus?: string } }>(item: T) {
  return { ...item, Problem: publicDifficultyDto(item.Problem) }
}

function publicTrainingRound(stage: any, session?: any, manager = false) {
  const sourceVisible = manager || !session || resolveTrainingVisibility(session, stage).problemIdVisible || stage.lifecycle === 'ENDED'
  return {
    ...stage,
    Assignments: stage.Assignments?.map((item: any) => {
      const publicProblem = publicTrainingProblem(item.SessionProblem)
      return {
        ...item,
        SessionProblem: sourceVisible
          ? publicProblem
          : { ...publicProblem, Problem: { ...publicProblem.Problem, platform: '', problemId: '' } },
      }
    }),
  }
}

function summary(session: any, manager = false) {
  const currentRound = session.currentRoundId ? session.Rounds?.find((item: any) => item.id === session.currentRoundId) || null : null
  const pendingRound = (session.Rounds || [])
    .filter((item: any) => item.lifecycle === 'PENDING')
    .sort((left: any, right: any) => (left.orderIndex ?? 0) - (right.orderIndex ?? 0))[0] || null
  return {
    id: session.id, title: session.title, description: session.description, state: containerState(session),
    displayState: displayState(session),
    statusRevision: session.statusRevision, currentRoundId: session.currentRoundId,
    problemIdVisible: session.problemIdVisible,
    solutionReleasePolicy: session.solutionReleasePolicy,
    includeAdminInRanking: session.includeAdminInRanking,
    currentRound: currentRound ? publicTrainingRound(currentRound, session, manager) : null,
    nextPendingRound: pendingRound ? { id: String(pendingRound.id), name: pendingRound.name } : null,
    stageCount: session._count?.Rounds ?? session.Rounds?.length ?? 0,
    problemCount: session._count?.Problems ?? session.Problems?.length ?? 0,
    participantCount: session._count?.Participants ?? session.Participants?.length ?? 0,
    pendingInvitationCount: session._count?.Invitations ?? 0,
    teamId: session.teamId, teamName: session.Team?.name || null, createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  }
}

function resolveTrainingVisibility(session: any, stage: any) {
  return {
    problemIdVisible: stage?.problemIdVisible ?? session.problemIdVisible !== false,
    solutionReleasePolicy: stage?.solutionReleasePolicy ?? session.solutionReleasePolicy ?? 'ALWAYS',
    includeAdminInRanking: stage?.includeAdminInRanking ?? session.includeAdminInRanking === true,
  }
}

function canStudentViewTrainingSolutions(session: any, stage: any) {
  const policy = resolveTrainingVisibility(session, stage).solutionReleasePolicy
  return policy === 'ALWAYS' || (policy === 'AFTER_STAGE' && stage.lifecycle === 'ENDED')
}

async function excludedTrainingManagerIds(session: any) {
  if (session.includeAdminInRanking) return new Set<number>()
  const ids = new Set<number>()
  const creatorId = Number(session.createdBy)
  if (Number.isSafeInteger(creatorId) && creatorId > 0) ids.add(creatorId)
  if (session.teamId) {
    const members = await prisma.teamMember.findMany({ where: { teamId: session.teamId, status: 'active', role: { in: ['owner', 'admin'] } }, select: { userId: true } })
    members.forEach(item => ids.add(item.userId))
  }
  if (session.organizationId) {
    const managers = await resolveOrganizationAuthorizationsForOrganization(session.organizationId)
    managers.filter(item => item.capabilities.has('contest.manage')).forEach(item => ids.add(item.userId))
  }
  const platformAdmins = await prisma.user.findMany({ where: { role: { in: ['super_admin', 'platform_admin'] } }, select: { id: true } })
  platformAdmins.forEach(item => ids.add(item.id))
  return ids
}
async function participantDisplayNames(session: { organizationId: number | null; Team?: { organizationId?: number | null } | null }, userIds: number[]) {
  if (!userIds.length) return new Map()
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, avatar: true } })
  const organizationId = session.organizationId || session.Team?.organizationId || null
  const profiles = organizationId ? await prisma.organizationMembership.findMany({
    where: { organizationId, userId: { in: userIds } },
    select: {
      userId: true,
      StudentProfile: { select: { name: true, avatar: true } },
      TeacherProfile: { select: { name: true, avatar: true } },
    },
  }) : []
  const byProfile = new Map(profiles.map(item => [item.userId, item.StudentProfile || item.TeacherProfile]))
  return new Map(users.map(user => [user.id, {
    id: user.id, username: user.username, displayName: byProfile.get(user.id)?.name || user.username,
    avatar: byProfile.get(user.id)?.avatar || user.avatar || null,
  }]))
}
async function upsertSessionProblems(
  tx: Prisma.TransactionClient,
  session: { id: number; organizationId: number | null },
  actorUserId: number,
  groups: StageGroupInput[],
) {
  const sessionId = session.id
  const ids = [...new Set(groups.flatMap(group => group.problems.map(reference => reference.problemId)))]
  const [actor, existingLinks, orgGrants, problems] = await Promise.all([
    tx.user.findUnique({ where: { id: actorUserId }, select: { role: true } }),
    ids.length
      ? tx.trainingSessionProblem.findMany({ where: { sessionId, problemId: { in: ids } }, select: { problemId: true } })
      : Promise.resolve([]),
    ids.length && session.organizationId
      ? tx.platformProblemAccessGrant.findMany({ where: { organizationId: session.organizationId, problemId: { in: ids } }, select: { problemId: true } })
      : Promise.resolve([]),
    tx.problem.findMany({
      where: { id: { in: ids }, OR: [{ status: 'published' }, { libraryScope: 'personal', status: 'active' }],
        targetPendingTransferId: null, migratedToProblemId: null, transferWriteFence: null },
      select: {
        ...problemSelect,
        libraryScope: true,
        personalOwnerUserId: true,
        status: true,
        visibility: true,
        organizationId: true,
        solutionMarkdown: true,
        solutionPdfUrl: true,
        solutionVisible: true,
        ProblemStatement: {
          where: { isVisible: true },
          orderBy: { createdAt: 'asc' },
          select: { id: true, type: true, format: true, language: true, content: true, fileUrl: true },
        },
        ProblemAttachment: {
          orderBy: { uploadedAt: 'asc' },
          select: { id: true, fileName: true, fileSize: true, fileUrl: true, description: true },
        },
        ProblemSolution: {
          where: { status: 'PUBLISHED' },
          orderBy: [{ recommended: 'desc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            title: true,
            visibilityPolicy: true,
            CurrentVersion: { select: { id: true, title: true, contentMarkdown: true, language: true } },
          },
        },
      },
    }),
  ])
  if (problems.length !== ids.length) throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '题目不存在、未发布或不能用于训练')
  const isPlatformAdmin = actor?.role === 'platform_admin' || actor?.role === 'super_admin'
  const existingLinkedIds = new Set(existingLinks.map(item => item.problemId))
  const grantedPlatformIds = new Set(orgGrants.map(item => item.problemId))
  for (const problem of problems) {
    if (problem.libraryScope === 'personal') {
      await assertNewPersonalReference(tx, problem.id, actorUserId)
      if (!canReferencePersonalProblem(actorUserId, problem)) {
        throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '题目不可用或无权引用')
      }
      continue
    }
    if (existingLinkedIds.has(problem.id)) continue
    if (problem.libraryScope === 'platform') {
      if (!isPlatformAdmin && problem.visibility !== 'public' && !grantedPlatformIds.has(problem.id)) {
        throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '题目不存在、未发布或当前组织无权使用')
      }
    } else if (problem.libraryScope === 'school' || problem.libraryScope === 'organization') {
      if (!session.organizationId || problem.organizationId !== session.organizationId) {
        throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '题目不属于当前组织，不能用于训练')
      }
    } else {
      throw new TrainingEngineError(422, 'TRAINING_PROBLEM_UNAVAILABLE', '该题目不能直接加入训练计划')
    }
  }
  const byId = new Map(problems.map(problem => [problem.id, problem]))
  const result = new Map<number, any>()
  for (const problemId of ids) {
    const problem = byId.get(problemId)!
    const snapshot = createTrainingContentSnapshot(problem)
    const row = await tx.trainingSessionProblem.upsert({
      where: { sessionId_problemId: { sessionId, problemId } },
      update: {},
      create: { sessionId, problemId, alias: null, titleSnapshot: problem.title, statementsSnapshot: asJson(snapshot) },
      include: problemInclude,
    })
    result.set(problemId, row)
  }
  return result
}
async function validateStageInput(userId: number, session: { id?: number; organizationId: number | null; teamId: number | null }, input: StageInput, requireComplete = false) {
  boundedText(input.name, 200, '阶段名称', 1)
  boundedInteger(input.durationSeconds, 60, 365 * 24 * 3600, '阶段时长')
  if (!input.groups.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_REQUIRED', '阶段至少需要一个分组')
  const groupNames = new Set<string>()
  const allMembers: StageMemberInput[] = []
  for (const group of input.groups) {
    const name = boundedText(group.name, 100, '分组名称', 1)
    const normalized = name.toLocaleLowerCase()
    if (groupNames.has(normalized)) throw new TrainingEngineError(422, 'TRAINING_GROUP_DUPLICATED', '阶段分组名称不能重复')
    groupNames.add(normalized)
    if (!['OI', 'IOI', 'ACM'].includes(group.format)) throw new TrainingEngineError(422, 'TRAINING_FORMAT_INVALID', '分组赛制只支持 OI、IOI 或 ACM')
    if (requireComplete && !group.members.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_MEMBER_REQUIRED', `分组“${name}”至少需要一名学生或待邀请学生`)
    if (requireComplete && !group.problems.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_PROBLEM_REQUIRED', `分组“${name}”至少需要一道题`)
    const problemIds = group.problems.map(item => item.problemId)
    if (new Set(problemIds).size !== problemIds.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_PROBLEM_DUPLICATED', `分组“${name}”不能重复添加同一道题`)
    allMembers.push(...group.members)
  }
  if (requireComplete && !allMembers.length) throw new TrainingEngineError(422, 'TRAINING_MEMBER_REQUIRED', '阶段至少需要一名学生')
  if (allMembers.length) await validateTrainingStageMembers(userId, session, allMembers)
}
/** 待开始阶段允许不完整保存；开课和原子切换统一检查实际保存的安排。 */
async function assertStageArrangementComplete(tx: Prisma.TransactionClient, stageId: number) {
  const groups = await tx.trainingSessionGroup.findMany({
    where: { roundId: stageId, status: 'active' },
    select: { name: true, _count: { select: {
      Members: { where: { status: { in: ['confirmed', 'pending'] } } },
      Assignments: { where: { active: true } },
    } } },
  })
  if (!groups.length) throw new TrainingEngineError(422, 'TRAINING_GROUP_REQUIRED', '阶段至少需要一个分组')
  for (const group of groups) {
    if (!group._count.Members) throw new TrainingEngineError(422, 'TRAINING_GROUP_MEMBER_REQUIRED', `请先为“${group.name}”添加学生`)
    if (!group._count.Assignments) throw new TrainingEngineError(422, 'TRAINING_GROUP_PROBLEM_REQUIRED', `请先为“${group.name}”添加题目`)
  }
}

/** A stage may be drafted without data, but it cannot be opened while an
 * effective problem is not usable. This uses the shared status contract. */
async function assertTrainingStageDataReady(userId: number, sessionId: number, stageId: number) {
  const [identity, assignments] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { username: true, role: true } }),
    prisma.trainingRoundProblemAssignment.findMany({
      where: { roundId: stageId, active: true },
      select: { SessionProblem: { select: { problemId: true } } },
    }),
  ])
  const problemIds = [...new Set(assignments.map(item => item.SessionProblem.problemId))]
  for (const problemId of problemIds) {
    const gate = evaluateProblemDataSubmission(await getProblemDataStatus({
      userId,
      username: identity.username,
      accountRole: identity.role as JwtPayload['accountRole'],
    }, problemId, { usage: 'training', activityId: sessionId }))
    if (!gate.ok) {
      const waiting = gate.transient
      throw new TrainingEngineError(
        waiting ? 409 : 422,
        waiting ? 'TRAINING_DATA_UNAVAILABLE' : 'TRAINING_PROBLEM_NOT_READY',
        waiting ? '阶段所需评测数据正在检查或切换，请稍后再开始' : gate.message,
        { stageId, problemId, reasonCodes: gate.reasonCodes },
      )
    }
  }
}
async function materializeStage(
  tx: Prisma.TransactionClient,
  actorUserId: number,
  session: { id: number; organizationId: number | null; teamId: number | null },
  input: StageInput,
  orderIndex: number,
  requestKey: string,
  startImmediately: boolean,
) {
  const sessionProblems = await upsertSessionProblems(tx, session, actorUserId, input.groups)
  const stage = await tx.trainingSessionRound.create({
    data: {
      sessionId: session.id,
      name: input.name.trim(),
      orderIndex,
      requestKey,
      timeLimitSeconds: input.durationSeconds,
      scheduledStartAt: startImmediately ? null : parseScheduledStartAt(input.scheduledStartAt),
      problemIdVisible: input.visibility?.problemIdVisible ?? null,
      solutionReleasePolicy: input.visibility?.solutionReleasePolicy ?? null,
      includeAdminInRanking: input.visibility?.includeAdminInRanking ?? null,
    },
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
    await assertStageArrangementComplete(tx, stage.id)
    if (!confirmedCount) throw new TrainingEngineError(422, 'TRAINING_STAGE_CONFIRMED_MEMBER_REQUIRED', '至少需要一名已确认学生才能开始阶段')
    const now = new Date()
    await tx.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'RUNNING', startedAt: now, runningSince: now } })
    await tx.trainingSession.update({ where: { id: session.id }, data: { currentRoundId: stage.id } })
    await grantStageProblemAccess(tx, stage.id)
  }
  return stage
}
async function reconcileSessionParticipants(sessionId: number) {
  const participants = await prisma.trainingSessionParticipant.findMany({
    where: { sessionId, status: 'active', accessRevokedAt: null },
    select: { id: true },
  })
  for (const participant of participants) {
    await reconcileParticipantCurrentProblem(sessionId, participant.id)
  }
}
async function grantStageProblemAccess(tx: Prisma.TransactionClient, stageId: number) {
  const [members, assignments] = await Promise.all([
    tx.trainingRoundMember.findMany({
      where: { roundId: stageId, status: 'confirmed', participantId: { not: null } },
      select: { participantId: true, groupId: true },
    }),
    tx.trainingRoundProblemAssignment.findMany({
      where: { roundId: stageId, active: true },
      select: { groupId: true, sessionProblemId: true, SessionProblem: { select: { problemId: true } } },
    }),
  ])
  for (const problemId of [...new Set(assignments.map(item => item.SessionProblem.problemId))].sort((a, b) => a - b)) {
    await freezeActivityEvaluation(tx, { activityType: 'training_engine', referenceId: stageId, problemId })
  }
  const assignmentsByGroup = new Map<number, number[]>()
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
async function notifyTrainingInvitees(sessionId: number) {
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

export async function listTrainingParticipantCandidates(userId: number, body: any) {
  return listCandidates(userId, body, body.sessionId)
}
export async function createTrainingSession(userId: number, body: any) {
  const existing = await prisma.trainingSession.findUnique({ where: { requestKey: String(body.idempotencyKey) } })
  if (existing) return summary(await loadSession(existing.id), true)
  const scope = await assertTrainingScopeManagement(userId, body)
  const title = boundedText(body.title, 200, '训练名称', 1)
  const description = body.description ? boundedText(body.description, 5000, '训练说明') : null
  const problemIdVisible = body.problemIdVisible !== false
  const solutionReleasePolicy = trainingSolutionPolicy(body.solutionReleasePolicy)
  const includeAdminInRanking = body.includeAdminInRanking === true
  const stage = body.stage as StageInput
  await validateStageInput(userId, scope, stage, Boolean(body.startImmediately))
  const created = await prisma.$transaction(async tx => {
    const session = await tx.trainingSession.create({
      data: { title, description, organizationId: scope.organizationId, teamId: scope.teamId, createdBy: String(userId), requestKey: String(body.idempotencyKey), problemIdVisible, solutionReleasePolicy, includeAdminInRanking },
    })
    // Creation only persists a pending stage. Starting is a separate guarded
    // command so the shared training-context data check can see the newly
    // created session/problem relation before any participant access is
    // granted.
    const firstStage = await materializeStage(tx, userId, session, stage, 0, `${body.idempotencyKey}:stage:0`, false)
    const revision = await tx.trainingSession.update({ where: { id: session.id }, data: { statusRevision: { increment: 1 } }, select: { statusRevision: true } })
    await appendEvent(tx, session.id, 'STAGE_CREATED', 'ALL', null, { stageId: firstStage.id })
    return { sessionId: session.id, stageId: firstStage.id, statusRevision: revision.statusRevision }
  })
  await notifyTrainingInvitees(created.sessionId)
  if (body.startImmediately) {
    await executeTrainingStageCommand(userId, created.sessionId, created.stageId, { type: 'START', expectedRevision: created.statusRevision })
  }
  await reconcileSessionParticipants(created.sessionId)
  return summary(await loadSession(created.sessionId), true)
}
export async function listTrainingSessions(userId: number, query: any, activeOrganizationId?: number | null) {
  const page = Math.max(1, Number(query.page || 1))
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize || 20)))
  const organizationId = query.organizationId || null
  const teamId = query.teamId || null
  if (organizationId && !await isOrganizationMember(userId, organizationId)) throw new TrainingEngineError(404, 'TRAINING_SCOPE_NOT_FOUND', '训练范围不存在')
  if (teamId && !await isTeamMember(userId, teamId)) throw new TrainingEngineError(404, 'TRAINING_SCOPE_NOT_FOUND', '训练范围不存在')
  const scopedOrganizationId = organizationId || activeOrganizationId || null
  const user = await globalRole(userId)
  const globalManager = Boolean(user?.status === 'active' && ['super_admin', 'platform_admin'].includes(user.role))
  const authorization = scopedOrganizationId ? await resolveOrganizationAuthorization(userId, scopedOrganizationId) : null
  const scopeManager = globalManager
    || (authorization ? organizationCapabilityScope(authorization, 'contest.manage') === 'all' : false)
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
    : { OR: [{ createdBy: String(userId) }, { Participants: { some: { userId, status: 'active', accessRevokedAt: null } } }] }
  const baseWhere: Prisma.TrainingSessionWhereInput = {
    AND: [
      scopeWhere,
      accessWhere,
      ...(query.keyword ? [{ title: { contains: String(query.keyword), mode: 'insensitive' as const } }] : []),
    ],
  }
  const requestedState = query.state
  const include = {
    Rounds: { orderBy: { orderIndex: 'asc' as const }, include: { Groups: { where: { status: 'active' }, include: { Members: true } }, Assignments: { where: { active: true }, include: { SessionProblem: { include: problemInclude } } } } },
    Team: { select: { name: true } },
    _count: { select: { Problems: true, Participants: true, Invitations: { where: { status: 'pending' } }, Rounds: true } },
  }
  const allStates = await prisma.trainingSession.findMany({
    where: baseWhere,
    orderBy: { updatedAt: 'desc' },
    select: { id: true, currentRoundId: true, updatedAt: true, Rounds: { select: { id: true, lifecycle: true } } },
  })
  const stateCounts = { ALL: allStates.length, IDLE: 0, RUNNING: 0, PAUSED: 0, PENDING: 0, NO_ACTIVE_STAGE: 0 }
  const matchedEntries: Array<{ id: number; rank: number; updatedAtMs: number }> = []
  for (const item of allStates) {
    const cState = containerState(item)
    const dState = displayState(item)
    if (cState === 'IDLE') stateCounts.IDLE++
    stateCounts[dState]++
    const matches = !requestedState || requestedState === 'ALL'
      ? true
      : requestedState === 'IDLE'
        ? cState === 'IDLE'
        : dState === requestedState
    if (matches) {
      matchedEntries.push({
        id: item.id,
        rank: DISPLAY_STATE_ORDER[dState],
        updatedAtMs: item.updatedAt instanceof Date ? item.updatedAt.getTime() : 0,
      })
    }
  }
  matchedEntries.sort((left, right) => left.rank - right.rank || right.updatedAtMs - left.updatedAtMs || right.id - left.id)
  const total = matchedEntries.length
  const pageIds = matchedEntries.slice((page - 1) * pageSize, page * pageSize).map(entry => entry.id)
  const rawItems = pageIds.length
    ? await prisma.trainingSession.findMany({ where: { id: { in: pageIds } }, include })
    : []
  const itemById = new Map(rawItems.map(item => [item.id, item]))
  const items = pageIds.flatMap(id => {
    const found = itemById.get(id)
    return found ? [found] : []
  })
  const invitationPageSize = 10
  const invitationWhere: Prisma.TrainingInvitationWhereInput = {
    inviteeUserId: userId,
    status: 'pending',
    expiresAt: { gt: new Date() },
    Inviter: { status: 'active' },
    Session: { AND: [scopeWhere, { OR: [
      { Organization: { Membership: { some: { userId, status: 'active' } } } },
      { organizationId: null, Team: { TeamMember: { some: { userId, status: 'active' } } } },
    ] }] },
  }
  const invitationTotal = await prisma.trainingInvitation.count({ where: invitationWhere })
  const invitationTotalPages = Math.ceil(invitationTotal / invitationPageSize)
  const invitationPage = Math.min(Math.max(1, Number(query.invitationPage || 1)), Math.max(1, invitationTotalPages))
  const invitations = await prisma.trainingInvitation.findMany({
    where: invitationWhere,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    skip: (invitationPage - 1) * invitationPageSize,
    take: invitationPageSize,
    select: { id: true, sessionId: true, expiresAt: true, Session: { select: { title: true } } },
  })
  return {
    items: items.map(item => summary(item, scopeManager || item.createdBy === String(userId))), stateCounts, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    invitations: {
      items: invitations.map(item => ({ id: item.id, sessionId: item.sessionId, expiresAt: item.expiresAt, title: item.Session.title })),
      page: invitationPage, pageSize: invitationPageSize, total: invitationTotal, totalPages: invitationTotalPages,
    },
  }
}
function visibleRounds(
  session: any,
  participantId: number | null,
  manager: boolean,
  accessGrants: Array<{ roundId: number; groupId: number; sessionProblemId: number }> = [],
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
export async function getTrainingWorkspace(userId: number, sessionId: number) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const participant = await prisma.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId, userId } } })
  const accessGrants = participant && !manager ? await prisma.trainingRoundProblemAccess.findMany({
    where: { participantId: participant.id, Round: { sessionId } },
    select: { roundId: true, groupId: true, sessionProblemId: true },
  }) : []
  const rounds = visibleRounds(session, participant?.id || null, manager, accessGrants)
  const currentMembership = participant ? await resolveCurrentRoundMembership(sessionId, participant.id) : null
  const effectiveProblems = manager || !participant
    ? session.Problems
    : await resolveEffectiveSessionProblems(sessionId, participant.id)
  const effectiveIds = new Set(effectiveProblems.map(problem => problem.id))
  const historicalIds = new Set<number>(rounds.flatMap((stage: any) => stage.Assignments.map((assignment: any) => assignment.sessionProblemId)))
  const visibleIds: Set<number> = manager ? new Set(session.Problems.map(problem => problem.id)) : historicalIds
  const visibleProblems = session.Problems.filter(problem => visibleIds.has(problem.id))
  const progress = participant ? await prisma.trainingSessionProblemProgress.findMany({ where: { participantId: participant.id, sessionProblemId: { in: [...visibleIds] } } }) : []
  const current = session.currentRoundId ? rounds.find((stage: any) => stage.id === session.currentRoundId) : null
  const currentStageProblemIds = new Set<number>(
    current ? current.Assignments.filter((item: any) => item.active).map((item: any) => item.sessionProblemId) : [],
  )
  const permissions = Object.fromEntries(visibleProblems.map(problem => {
    const currentVisible = manager ? currentStageProblemIds.has(problem.id) : effectiveIds.has(problem.id)
    return [problem.id, {
      canView: true,
      canSubmit: Boolean(currentVisible && current?.lifecycle === 'RUNNING' && trainingStageHasTime(current)),
      canEdit: Boolean(currentVisible),
      reason: currentVisible ? '当前阶段具有访问权' : '历史阶段只读',
    }]
  }))
  const recentSubmissionRows = (participant || manager) && visibleIds.size ? await prisma.submission.findMany({
    where: { trainingSessionId: sessionId, userId, trainingSessionProblemId: { in: [...visibleIds] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  }) : []
  const hiddenOiRoundIds = new Set(
    manager || !participant
      ? []
      : session.Rounds
        .filter(stage => stage.lifecycle !== 'ENDED' && stage.Groups.some(group =>
          group.status === 'active'
          && group.format === 'OI'
          && group.Members.some(member => member.participantId === participant.id && member.status === 'confirmed'),
        ))
        .map(stage => stage.id),
  )
  const seenRecentProblemIds = new Set<number>()
  const recentSubmissions = recentSubmissionRows.flatMap(submission => {
    const problemId = submission.trainingSessionProblemId
    if (!problemId || seenRecentProblemIds.has(problemId)) return []
    seenRecentProblemIds.add(problemId)
    const hideOi = Boolean(!manager && submission.trainingRoundId && hiddenOiRoundIds.has(submission.trainingRoundId))
    return [{
      id: submission.id,
      sessionProblemId: problemId,
      status: hideOi ? 'HIDDEN' : (submission.CurrentJudgeRun?.status || 'QUEUED'),
      result: hideOi ? null : (submission.CurrentJudgeRun?.result || null),
      score: hideOi ? null : (submission.CurrentJudgeRun?.score ?? null),
      createdAt: submission.createdAt,
    }]
  })
  const visibleOverlays = manager
    ? session.Overlays
    : currentMembership
      ? session.Overlays.filter(overlay => overlay.targetType === 'GROUP' && overlay.targetId === String(currentMembership.groupId))
      : []
  const publicRounds = rounds.map((stage: any) => publicTrainingRound(stage, session, manager))
  const visibleSourceProblemIds = new Set(rounds.flatMap((stage: any) => {
    const sourceVisible = manager || resolveTrainingVisibility(session, stage).problemIdVisible || stage.lifecycle === 'ENDED'
    return sourceVisible ? stage.Assignments.map((assignment: any) => assignment.sessionProblemId) : []
  }))
  const filtered = {
    ...session,
    Problems: visibleProblems.map(problem => {
      const publicProblem = publicTrainingProblem(problem)
      return manager || visibleSourceProblemIds.has(problem.id)
        ? publicProblem
        : { ...publicProblem, Problem: { ...publicProblem.Problem, platform: '', problemId: '' } }
    }),
    Rounds: publicRounds,
    Overlays: visibleOverlays,
  }
  return {
    session: { ...filtered, ...summary(session, manager), currentRound: filtered.currentRoundId ? publicRounds.find((item: any) => item.id === filtered.currentRoundId) || null : null },
    manager, participant: participant ? { ...participant, currentGroupId: currentMembership?.groupId || null } : null,
    effectiveProblems: effectiveProblems.map(problem => {
      const publicProblem = publicTrainingProblem(problem)
      return manager || visibleSourceProblemIds.has(problem.id)
        ? publicProblem
        : { ...publicProblem, Problem: { ...publicProblem.Problem, platform: '', problemId: '' } }
    }), progress, permissions, recentSubmissions,
  }
}
export async function getTrainingProblemContent(userId: number, sessionId: number, query: { stageId: number; groupId: number; sessionProblemId: number }) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const stage = session.Rounds.find(item => item.id === query.stageId)
  const group = stage?.Groups.find(item => item.id === query.groupId && item.status === 'active')
  const assignment = stage?.Assignments.find(item => item.groupId === query.groupId && item.sessionProblemId === query.sessionProblemId)
  const sessionProblem = session.Problems.find(item => item.id === query.sessionProblemId)
  if (!stage || !group || !assignment || !sessionProblem) {
    throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
  }
  if (!manager) {
    if (stage.lifecycle === 'PENDING') throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
    const participant = await prisma.trainingSessionParticipant.findUnique({
      where: { sessionId_userId: { sessionId, userId } },
      select: { id: true },
    })
    if (!participant) throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
    const [membership, grant] = await Promise.all([
      prisma.trainingRoundMember.findFirst({
        where: { roundId: stage.id, groupId: group.id, participantId: participant.id, status: 'confirmed' },
        select: { id: true },
      }),
      prisma.trainingRoundProblemAccess.findFirst({
        where: { roundId: stage.id, groupId: group.id, participantId: participant.id, sessionProblemId: sessionProblem.id },
        select: { id: true },
      }),
    ])
    if (!membership && !grant) throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
  }
  const snapshot = readTrainingContentSnapshot(sessionProblem.statementsSnapshot)
  const visibility = resolveTrainingVisibility(session, stage)
  const canViewSolutions = manager || canStudentViewTrainingSolutions(session, stage)
  const solutions = snapshot.solutions
    .filter(item => manager || (canViewSolutions && item.visibility === 'PUBLIC'))
    .map(({ visibility: _visibility, ...item }) => ({
      ...item,
      content: scopeTrainingMarkdown(item.content, sessionId, query),
    }))
  return {
    stageId: stage.id,
    groupId: group.id,
    sessionProblemId: sessionProblem.id,
    orderIndex: assignment.orderIndex,
    alias: assignment.alias || null,
    title: sessionProblem.titleSnapshot,
    source: visibility.problemIdVisible || stage.lifecycle === 'ENDED' || manager ? { platform: sessionProblem.Problem.platform, problemId: sessionProblem.Problem.problemId } : { platform: '', problemId: '' },
    limits: {
      timeMs: sessionProblem.Problem.timeLimit ?? null,
      memoryMb: sessionProblem.Problem.memoryLimit ?? null,
    },
    statements: snapshot.statements.map(({ visibility: _visibility, ...item }) => ({
      ...item,
      content: scopeTrainingMarkdown(item.content, sessionId, query),
    })),
    solutions,
    attachments: snapshot.attachments,
    canViewSolutions,
  }
}

export async function getTrainingGroupContent(
  userId: number,
  sessionId: number,
  query: { stageId: number; groupId: number },
) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const stage = session.Rounds.find(item => item.id === query.stageId)
  const group = stage?.Groups.find(item => item.id === query.groupId && item.status === 'active')
  if (!stage || !group || (!manager && stage.lifecycle === 'PENDING')) {
    throw new TrainingEngineError(404, 'TRAINING_GROUP_CONTENT_NOT_FOUND', '训练内容不存在')
  }
  if (!manager) {
    const participant = await prisma.trainingSessionParticipant.findUnique({
      where: { sessionId_userId: { sessionId, userId } },
      select: { id: true },
    })
    if (!participant) throw new TrainingEngineError(404, 'TRAINING_GROUP_CONTENT_NOT_FOUND', '训练内容不存在')
    const [membership, grant] = await Promise.all([
      prisma.trainingRoundMember.findFirst({
        where: { roundId: stage.id, groupId: group.id, participantId: participant.id, status: 'confirmed' },
        select: { id: true },
      }),
      prisma.trainingRoundProblemAccess.findFirst({
        where: { roundId: stage.id, groupId: group.id, participantId: participant.id },
        select: { id: true },
      }),
    ])
    if (!membership && !grant) throw new TrainingEngineError(404, 'TRAINING_GROUP_CONTENT_NOT_FOUND', '训练内容不存在')
  }
  const assignments = stage.Assignments
    .filter(item => item.groupId === group.id && item.active)
    .sort((left, right) => left.orderIndex - right.orderIndex)
  const visibility = resolveTrainingVisibility(session, stage)
  const canViewSolutions = manager || canStudentViewTrainingSolutions(session, stage)
  const items = assignments.flatMap(assignment => {
    const sessionProblem = session.Problems.find(item => item.id === assignment.sessionProblemId)
    if (!sessionProblem) return []
    const scopedQuery = {
      stageId: stage.id,
      groupId: group.id,
      sessionProblemId: sessionProblem.id,
    }
    const snapshot = readTrainingContentSnapshot(sessionProblem.statementsSnapshot)
    return [{
      stageId: stage.id,
      groupId: group.id,
      sessionProblemId: sessionProblem.id,
      orderIndex: assignment.orderIndex,
      alias: assignment.alias || null,
      title: sessionProblem.titleSnapshot,
      source: visibility.problemIdVisible || stage.lifecycle === 'ENDED' || manager ? {
        platform: sessionProblem.Problem.platform,
        problemId: sessionProblem.Problem.problemId,
      } : { platform: '', problemId: '' },
      limits: {
        timeMs: sessionProblem.Problem.timeLimit ?? null,
        memoryMb: sessionProblem.Problem.memoryLimit ?? null,
      },
      statements: snapshot.statements.map(({ visibility: _visibility, ...item }) => ({
        ...item,
        content: scopeTrainingMarkdown(item.content, sessionId, scopedQuery),
      })),
      solutions: snapshot.solutions
        .filter(item => manager || (canViewSolutions && item.visibility === 'PUBLIC'))
        .map(({ visibility: _visibility, ...item }) => ({
          ...item,
          content: scopeTrainingMarkdown(item.content, sessionId, scopedQuery),
        })),
      attachments: snapshot.attachments,
      canViewSolutions,
    }]
  })
  return { stageId: stage.id, groupId: group.id, items }
}

export async function downloadTrainingProblemFile(
  userId: number,
  sessionId: number,
  fileId: string,
  query: { stageId: number; groupId: number; sessionProblemId: number },
) {
  const numericFileId = trainingFileId(fileId)
  const content = await getTrainingProblemContent(userId, sessionId, query)
  const expectedUrl = `/api/files/${fileId}/download`
  const scopedMarker = `/problem-files/${encodeURIComponent(fileId)}?`
  const inline = [...content.statements, ...content.solutions].some(item =>
    item.fileUrl === expectedUrl || item.content?.includes(scopedMarker))
  const attachment = content.attachments.some(item => item.fileUrl === expectedUrl)
  if (!inline && !attachment) {
    throw new TrainingEngineError(404, 'TRAINING_PROBLEM_FILE_NOT_FOUND', '训练题目文件不存在')
  }
  return {
    ...await fileService.download(numericFileId),
    disposition: attachment ? 'attachment' as const : 'inline' as const,
  }
}

export async function createTrainingStage(userId: number, sessionId: number, body: any) {
  const managed = await assertManage(userId, sessionId)
  const existing = await prisma.trainingSessionRound.findUnique({ where: { requestKey: String(body.idempotencyKey) } })
  if (existing) return getTrainingWorkspace(userId, sessionId)
  const input = body.stage as StageInput
  await validateStageInput(userId, managed, input, Boolean(body.startImmediately))
  const created = await prisma.$transaction(async tx => {
    const locked = await lockTrainingSession(tx, sessionId, body.expectedRevision)
    if (body.startImmediately && locked.currentRoundId) throw new TrainingEngineError(409, 'TRAINING_STAGE_ALREADY_RUNNING', '已有进行中或暂停中的阶段')
    const last = await tx.trainingSessionRound.findFirst({ where: { sessionId }, orderBy: { orderIndex: 'desc' } })
    const stage = await materializeStage(tx, userId, locked, input, (last?.orderIndex ?? -1) + 1, String(body.idempotencyKey), false)
    const revision = await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } }, select: { statusRevision: true } })
    await appendEvent(tx, sessionId, 'STAGE_CREATED', 'ALL', null, { stageId: stage.id })
    return { stageId: stage.id, statusRevision: revision.statusRevision }
  })
  await notifyTrainingInvitees(sessionId)
  if (body.startImmediately) {
    await executeTrainingStageCommand(userId, sessionId, created.stageId, { type: 'START', expectedRevision: created.statusRevision })
  }
  return getTrainingWorkspace(userId, sessionId)
}

export async function updateTrainingVisibility(userId: number, sessionId: number, body: any) {
  await assertManage(userId, sessionId)
  const problemIdVisible = body.problemIdVisible !== false
  const solutionReleasePolicy = trainingSolutionPolicy(body.solutionReleasePolicy)
  const includeAdminInRanking = body.includeAdminInRanking === true
  await prisma.$transaction(async tx => {
    const locked = await lockTrainingSession(tx, sessionId, body.expectedRevision)
    await tx.trainingSession.update({
      where: { id: sessionId },
      data: { problemIdVisible, solutionReleasePolicy, includeAdminInRanking, statusRevision: { increment: 1 } },
    })
    await appendEvent(tx, sessionId, 'VISIBILITY_UPDATED', 'ALL', null, {
      problemIdVisible,
      solutionReleasePolicy,
      includeAdminInRanking,
      previousRevision: locked.statusRevision,
    })
  })
  return getTrainingWorkspace(userId, sessionId)
}

export async function updateTrainingStage(userId: number, sessionId: number, stageId: number, body: any) {
  const managed = await assertManage(userId, sessionId)
  const input = body.stage as StageInput
  await validateStageInput(userId, managed, input)
  await prisma.$transaction(async tx => {
    await lockTrainingSession(tx, sessionId, body.expectedRevision)
    const stage = await tx.trainingSessionRound.findFirst({ where: { id: stageId, sessionId }, include: { Groups: true } })
    if (!stage || stage.lifecycle === 'ENDED') throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_EDITABLE', '已结束阶段不能修改')
    if (stage.lifecycle !== 'PENDING') await validateStageInput(userId, managed, input, true)
    if (stage.lifecycle !== 'PENDING' && stage.timeLimitSeconds !== input.durationSeconds) {
      const elapsed = stage.lifecycle === 'RUNNING' ? runningElapsed(stage, new Date()) : stage.activeElapsedSeconds
      if (input.durationSeconds <= elapsed) {
        throw new TrainingEngineError(422, 'TRAINING_STAGE_DURATION_TOO_SHORT', '结束时间必须晚于当前时间')
      }
    }
    const problems = await upsertSessionProblems(tx, managed, userId, input.groups)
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
              changedBy: String(userId),
            },
          })
        }
      }
    }
    await tx.trainingSessionRound.update({
      where: { id: stageId },
      data: stage.lifecycle === 'PENDING'
        ? {
          name: input.name.trim(),
          timeLimitSeconds: input.durationSeconds,
          scheduledStartAt: input.scheduledStartAt === undefined ? stage.scheduledStartAt : parseScheduledStartAt(input.scheduledStartAt),
          problemIdVisible: input.visibility?.problemIdVisible ?? null,
          solutionReleasePolicy: input.visibility?.solutionReleasePolicy ?? null,
          includeAdminInRanking: input.visibility?.includeAdminInRanking ?? null,
        }
        : {
          name: input.name.trim(),
          timeLimitSeconds: input.durationSeconds,
          problemIdVisible: input.visibility?.problemIdVisible === undefined ? stage.problemIdVisible : input.visibility.problemIdVisible,
          solutionReleasePolicy: input.visibility?.solutionReleasePolicy === undefined ? stage.solutionReleasePolicy : input.visibility.solutionReleasePolicy,
          includeAdminInRanking: input.visibility?.includeAdminInRanking === undefined ? stage.includeAdminInRanking : input.visibility.includeAdminInRanking,
        },
    })
    if (stage.lifecycle === 'RUNNING') await grantStageProblemAccess(tx, stageId)
    const activeFocuses = await tx.trainingSessionOverlay.findMany({
      where: { sessionId, type: 'FOCUS_PROBLEM', status: 'active', targetType: 'GROUP', targetId: { not: null } },
      select: { targetId: true, sessionProblemId: true, createdBy: true },
    })
    for (const focus of activeFocuses) {
      if (!focus.targetId || !stage.Groups.some(group => String(group.id) === focus.targetId)) continue
      const stillAssigned = await tx.trainingRoundProblemAssignment.findFirst({
        where: { roundId: stageId, groupId: Number(focus.targetId), sessionProblemId: focus.sessionProblemId || 0, active: true },
        select: { id: true },
      })
      if (!stillAssigned) {
        await endGroupFocus(tx, sessionId, stageId, Number(focus.targetId))
      } else if (focus.sessionProblemId) {
        await startGroupFocus(tx, {
          sessionId,
          stageId,
          groupId: Number(focus.targetId),
          sessionProblemId: focus.sessionProblemId,
          actorUserId: focus.createdBy,
        })
      }
    }
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    await appendEvent(tx, sessionId, 'STAGE_UPDATED', 'ALL', null, { stageId })
  })
  await notifyTrainingInvitees(sessionId)
  await reconcileSessionParticipants(sessionId)
  return getTrainingWorkspace(userId, sessionId)
}
export async function deleteTrainingStage(userId: number, sessionId: number, stageId: number, body: any) {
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
async function restoreGroupAfterFocus(tx: Prisma.TransactionClient, sessionId: number, stageId: number, groupId: number) {
  const [members, assignments] = await Promise.all([
    tx.trainingRoundMember.findMany({
      where: { roundId: stageId, groupId, status: 'confirmed', participantId: { not: null }, Participant: { status: 'active', accessRevokedAt: null } },
      select: { participantId: true },
    }),
    tx.trainingRoundProblemAssignment.findMany({
      where: { roundId: stageId, groupId, active: true },
      orderBy: { orderIndex: 'asc' },
      select: { sessionProblemId: true },
    }),
  ])
  const allowed = new Set(assignments.map(item => item.sessionProblemId))
  for (const member of members) {
    const participant = await tx.trainingSessionParticipant.findUnique({
      where: { id: member.participantId! },
      select: { returnSessionProblemId: true },
    })
    const restored = participant?.returnSessionProblemId && allowed.has(participant.returnSessionProblemId)
      ? participant.returnSessionProblemId
      : assignments[0]?.sessionProblemId || null
    await tx.trainingSessionParticipant.update({
      where: { id: member.participantId! },
      data: { currentSessionProblemId: restored, returnSessionProblemId: null },
    })
  }
}

async function endGroupFocus(tx: Prisma.TransactionClient, sessionId: number, stageId: number, groupId: number) {
  await tx.trainingSessionOverlay.updateMany({
    where: { sessionId, type: 'FOCUS_PROBLEM', status: 'active', targetType: 'GROUP', targetId: String(groupId) },
    data: { status: 'ended', endedAt: new Date() },
  })
  await restoreGroupAfterFocus(tx, sessionId, stageId, groupId)
}

async function startGroupFocus(tx: Prisma.TransactionClient, input: {
  sessionId: number
  stageId: number
  groupId: number
  sessionProblemId: number
  actorUserId: string
}) {
  await endGroupFocus(tx, input.sessionId, input.stageId, input.groupId)
  await tx.trainingSessionOverlay.create({
    data: {
      sessionId: input.sessionId,
      type: 'FOCUS_PROBLEM',
      targetType: 'GROUP',
      targetId: String(input.groupId),
      sessionProblemId: input.sessionProblemId,
      payload: asJson({ stageId: input.stageId }),
      createdBy: input.actorUserId,
    },
  })
  const members = await tx.trainingRoundMember.findMany({
    where: {
      roundId: input.stageId,
      groupId: input.groupId,
      status: 'confirmed',
      participantId: { not: null },
      Participant: { status: 'active', accessRevokedAt: null },
    },
    select: { participantId: true },
  })
  for (const member of members) {
    const participant = await tx.trainingSessionParticipant.findUnique({
      where: { id: member.participantId! },
      select: { currentSessionProblemId: true, returnSessionProblemId: true },
    })
    await tx.trainingSessionParticipant.update({
      where: { id: member.participantId! },
      data: {
        returnSessionProblemId: participant?.returnSessionProblemId || participant?.currentSessionProblemId || null,
        currentSessionProblemId: input.sessionProblemId,
      },
    })
  }
  return members.length
}

async function endStageFocus(tx: Prisma.TransactionClient, sessionId: number, stageId: number) {
  const groups = await tx.trainingSessionGroup.findMany({ where: { roundId: stageId, status: 'active' }, select: { id: true } })
  for (const group of groups) await endGroupFocus(tx, sessionId, stageId, group.id)
}

export async function executeTrainingStageCommand(userId: number, sessionId: number, stageId: number, body: any) {
  await assertManage(userId, sessionId)
  if (body.type === 'START') await assertTrainingStageDataReady(userId, sessionId, stageId)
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
      await assertStageArrangementComplete(tx, stageId)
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
      const nextStageId = Number(body.payload?.nextStageId || 0)
      const nextInOrder = await tx.trainingSessionRound.findFirst({
        where: { sessionId, orderIndex: { gt: stage.orderIndex } },
        orderBy: { orderIndex: 'asc' },
        include: { Members: { where: { status: 'confirmed' } } },
      })
      if (!nextInOrder || nextInOrder.id !== nextStageId || nextInOrder.lifecycle !== 'PENDING') {
        throw new TrainingEngineError(409, 'TRAINING_NEXT_STAGE_INVALID', '下一阶段不存在、顺序不正确或已经开始')
      }
      // Check before ending the current stage so a failed preflight never
      // leaves the session without an active stage.
      await assertTrainingStageDataReady(userId, sessionId, nextInOrder.id)
      await assertStageArrangementComplete(tx, nextInOrder.id)
      if (!nextInOrder.Members.length) {
        throw new TrainingEngineError(422, 'TRAINING_STAGE_CONFIRMED_MEMBER_REQUIRED', '下一阶段至少需要一名已确认学生')
      }
      await endStageFocus(tx, sessionId, stageId)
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
      await endStageFocus(tx, sessionId, stageId)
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
export async function executeTrainingFocusCommand(userId: number, sessionId: number, body: any) {
  const session = await assertManage(userId, sessionId)
  const stage = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : null
  const stageId = Number(body.stageId)
  if (!stage || stage.id !== stageId || !['RUNNING', 'PAUSED'].includes(stage.lifecycle)) {
    throw new TrainingEngineError(409, 'TRAINING_STAGE_NOT_ACTIVE', '只能操作当前运行中或暂停中的阶段')
  }
  const activeGroups = stage.Groups.filter(item => item.status === 'active')
  if (body.type === 'SYNC_GROUP_FOCUSES') {
    const rawItems: Array<{ groupId: string; sessionProblemId: string | null }> = Array.isArray(body.items) ? body.items : []
    const activeGroupIds = new Set(activeGroups.map(group => group.id))
    const normalized = rawItems.map(item => {
      const groupId = Number(item.groupId)
      if (!activeGroupIds.has(groupId)) throw new TrainingEngineError(404, 'TRAINING_GROUP_NOT_FOUND', '目标分组不存在')
      const problemId = item.sessionProblemId ? Number(item.sessionProblemId) : null
      if (problemId !== null) {
        const allowed = resolveFocusProblemIdsFromSnapshot(activeGroups.map(group => group.id), stage.Assignments, 'GROUP', groupId)
        if (!allowed.includes(problemId)) throw new TrainingEngineError(422, 'TRAINING_FOCUS_PROBLEM_NOT_SHARED', '聚焦题目不属于目标分组')
      }
      return { groupId, sessionProblemId: problemId }
    })
    await prisma.$transaction(async tx => {
      await lockTrainingSession(tx, sessionId, body.expectedRevision)
      for (const item of normalized) {
        if (item.sessionProblemId !== null) {
          await startGroupFocus(tx, {
            sessionId,
            stageId: stage.id,
            groupId: item.groupId,
            sessionProblemId: item.sessionProblemId,
            actorUserId: String(userId),
          })
          await appendEvent(tx, sessionId, 'FOCUS_PROBLEM', 'GROUP', String(item.groupId), {
            stageId: stage.id,
            sessionProblemId: item.sessionProblemId,
          })
        } else {
          await endGroupFocus(tx, sessionId, stage.id, item.groupId)
          await appendEvent(tx, sessionId, 'END_FOCUS', 'GROUP', String(item.groupId), {
            stageId: stage.id,
            sessionProblemId: null,
          })
        }
      }
      await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
    })
    return getTrainingWorkspace(userId, sessionId)
  }
  const targetGroupId = body.targetId == null ? null : Number(body.targetId)
  const targetGroups = body.targetType === 'ALL'
    ? activeGroups
    : activeGroups.filter(item => item.id === targetGroupId)
  if (!targetGroups.length) throw new TrainingEngineError(404, 'TRAINING_GROUP_NOT_FOUND', '目标分组不存在')
  const sessionProblemId = body.sessionProblemId ? Number(body.sessionProblemId) : null
  if (body.type === 'FOCUS_PROBLEM') {
    if (!sessionProblemId) throw new TrainingEngineError(422, 'TRAINING_FOCUS_PROBLEM_REQUIRED', '请选择聚焦题目')
    const allowedProblemIds = resolveFocusProblemIdsFromSnapshot(
      activeGroups.map(group => group.id),
      stage.Assignments,
      body.targetType,
      targetGroupId,
    )
    if (!allowedProblemIds.includes(sessionProblemId)) {
      throw new TrainingEngineError(422, 'TRAINING_FOCUS_PROBLEM_NOT_SHARED', body.targetType === 'ALL'
        ? '本阶段各组没有共同题目，请选择一个分组进行聚焦。'
        : '聚焦题目不属于目标分组')
    }
  }
  await prisma.$transaction(async tx => {
    await lockTrainingSession(tx, sessionId, body.expectedRevision)
    for (const group of targetGroups) {
      if (body.type === 'FOCUS_PROBLEM') {
        await startGroupFocus(tx, {
          sessionId,
          stageId: stage.id,
          groupId: group.id,
          sessionProblemId: sessionProblemId!,
          actorUserId: String(userId),
        })
      } else {
        await endGroupFocus(tx, sessionId, stage.id, group.id)
      }
      await appendEvent(tx, sessionId, body.type, 'GROUP', String(group.id), {
        stageId: stage.id,
        sessionProblemId,
      })
    }
    await tx.trainingSession.update({ where: { id: sessionId }, data: { statusRevision: { increment: 1 } } })
  })
  return getTrainingWorkspace(userId, sessionId)
}
export async function actOnTrainingInvitation(userId: number, invitationId: string, body: any) {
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
      await appendEvent(tx, invitation.sessionId, 'INVITATION_REJECTED', 'USER', String(userId))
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
    await appendEvent(tx, invitation.sessionId, 'INVITATION_ACCEPTED', 'USER', String(userId))
    return result
  })
}
function standardTrainingIo(body: any) {
  try {
    return requireStandardSubmissionIo(body)
  } catch (error) {
    if (error instanceof SubmissionIoError) throw new TrainingEngineError(422, error.code, error.message)
    throw error
  }
}

export async function saveTrainingDraft(userId: number, sessionId: number, sessionProblemId: number, body: any) {
  const session = await assertAccess(userId, sessionId)
  const problem = session.Problems.find(item => item.id === sessionProblemId)
  if (!problem) throw new TrainingEngineError(404, 'TRAINING_PROBLEM_NOT_FOUND', '训练题目不存在')
  if (!await canManageSession(userId, session)) {
    const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
    if (!(await resolveEffectiveSessionProblems(sessionId, participant.id)).some(item => item.id === sessionProblemId)) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在你的训练题集中')
  }
  const code = String(body.code || '')
  const io = standardTrainingIo(body)
  if (Buffer.byteLength(code, 'utf8') > 1024 * 1024) throw new TrainingEngineError(422, 'TRAINING_DRAFT_TOO_LARGE', '代码不能超过 1 MiB')
  const key = { sessionId_userId_sessionProblemId: { sessionId, userId: String(userId), sessionProblemId } }
  const existing = await prisma.trainingSessionProblemDraft.findUnique({ where: key })
  if (body.expectedRevision && existing && existing.revision !== Number(body.expectedRevision)) throw new TrainingEngineError(409, 'TRAINING_DRAFT_CONFLICT', '草稿已被其他页面更新')
  return prisma.trainingSessionProblemDraft.upsert({
    where: key,
    update: { language: body.language, code, inputFilename: io.inputFilename, outputFilename: io.outputFilename, editorFocused: Boolean(body.editorFocused), revision: { increment: 1 } },
    create: { sessionId, userId: String(userId), sessionProblemId, language: body.language, code, inputFilename: io.inputFilename, outputFilename: io.outputFilename, editorFocused: Boolean(body.editorFocused) },
  })
}
export async function getTrainingDraft(userId: number, sessionId: number, sessionProblemId: number) {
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
  const draft = await prisma.trainingSessionProblemDraft.findUnique({ where: { sessionId_userId_sessionProblemId: { sessionId, userId: String(userId), sessionProblemId } } })
  return draft ? { ...draft, inputFilename: null, outputFilename: null } : null
}
export async function recordHeartbeat(userId: number, sessionId: number, body: any) {
  const session = await assertAccess(userId, sessionId)
  const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
  const sessionProblemId = Number(body.sessionProblemId)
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
export async function submitTrainingSolution(userId: number, sessionId: number, body: any) {
  const session = await assertAccess(userId, sessionId)
  assertTrainingSubmissionWindow(session)
  const manager = await canManageSession(userId, session)
  const sessionProblemId = Number(body.sessionProblemId)
  let sessionProblem: { id: number; problemId: number; Problem: { id: number; platform: string; problemId: string; allowedLanguages: string | null } } | undefined
  if (manager) {
    const currentStage = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : null
    const assigned = currentStage?.Assignments.some(item => item.active && item.sessionProblemId === sessionProblemId)
    if (assigned) {
      sessionProblem = (await prisma.trainingSessionProblem.findFirst({
        where: { id: sessionProblemId, sessionId },
        select: { id: true, problemId: true, Problem: { select: { id: true, platform: true, problemId: true, allowedLanguages: true } } },
      })) ?? undefined
    }
    if (!sessionProblem) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在本阶段训练题集中')
  } else {
    const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId, userId } } })
    sessionProblem = (await resolveEffectiveSessionProblems(sessionId, participant.id)).find(problem => problem.id === sessionProblemId)
    if (!sessionProblem) throw new TrainingEngineError(403, 'TRAINING_PROBLEM_NOT_EFFECTIVE', '该题当前不在你的训练题集中')
  }
  const language = boundedText(body.language, 30, '语言', 1)
  const code = String(body.code || '')
  if (!code.trim() || Buffer.byteLength(code, 'utf8') > 1024 * 1024) throw new TrainingEngineError(422, 'INVALID_SUBMISSION_CODE', '代码不能为空且不能超过 1 MiB')
  const io = standardTrainingIo(body)
  // Training is one consumer of the shared evaluation-data contract.  The
  // session/problem relation and participant access were checked above; the
  // status lookup now rechecks the actual data identity selected for this
  // training context instead of relying on the page's cached green state.
  const identity = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { username: true, role: true } })
  const dataGate = evaluateProblemDataSubmission(await getProblemDataStatus({
    userId,
    username: identity.username,
    accountRole: identity.role as JwtPayload['accountRole'],
  }, sessionProblem.Problem.id, { usage: 'training', activityId: sessionId }))
  if (!dataGate.ok) {
    const waiting = dataGate.transient
    throw new TrainingEngineError(
      waiting ? 409 : 422,
      waiting ? 'TRAINING_DATA_UNAVAILABLE' : 'TRAINING_PROBLEM_NOT_READY',
      waiting ? '训练评测数据正在检查或切换，请稍后再提交' : dataGate.message,
      { problemId: sessionProblem.Problem.id, reasonCodes: dataGate.reasonCodes },
    )
  }
  // Training falls back to STABLE only when no EVOLVING slot exists.  Match
  // the language gate to the same choice instead of always requiring an
  // EVOLVING-capable Judge.
  const evaluationSlots = await prisma.problemTestSetSlot.findMany({
    where: { problemId: sessionProblem.Problem.id },
    select: { slot: true, judgeConfig: true },
  })
  const frozen = await readActivityEvaluation(prisma, { activityType: 'training_engine', referenceId: session.currentRoundId!, problemId: sessionProblem.problemId })
  const evaluationSlot = frozen || evaluationSlots.find(item => item.slot === 'EVOLVING') || evaluationSlots.find(item => item.slot === 'STABLE')
  const languageGate = await assertJudgeLanguage(
    sessionProblem.Problem.id,
    frozen ? frozen.allowedLanguages : sessionProblem.Problem.allowedLanguages,
    language,
    evaluationSlot?.slot ?? 'STABLE',
    evaluationSlot?.judgeConfig,
  )
  if (!languageGate.ok) throw new TrainingEngineError(422, languageGate.code, languageGate.message)
  const submission = await createQueuedSubmissionWithRun({
    userId, workspaceScope: session.organizationId ? 'campus' : 'personal', organizationId: session.organizationId,
    oj: sessionProblem.Problem.platform, problemId: sessionProblem.Problem.problemId, language, code,
    codeLength: Buffer.byteLength(code, 'utf8'), submitMethod: 'local', problemInternalId: String(sessionProblem.problemId),
    submitScope: 'training_engine', trainingSessionId: sessionId, trainingSessionProblemId: sessionProblemId,
    trainingRoundId: session.currentRoundId, ...io, isGlobalVisible: false,
  }, { requestedBy: String(userId) })
  await prisma.submission.update({ where: { id: submission.id }, data: { trainingElapsedSeconds: cumulativeTrainingElapsed(session) } })
  return submission
}
export async function syncTrainingEngineSubmission(input: { id: number; userId: number; trainingSessionId: number | null; trainingSessionProblemId: number | null; result: string | null; score: number | null }) {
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
    await tx.trainingSessionScoreEvent.create({ data: { sessionId: String(input.trainingSessionId!), participantId: participant.id, sessionProblemId: input.trainingSessionProblemId!, submissionId: input.id, score, verdict: input.result } })
    await appendEvent(tx, input.trainingSessionId!, 'SUBMISSION_JUDGED', 'USER', String(input.userId), { sessionProblemId: input.trainingSessionProblemId, result: input.result, score })
  })
}

type TrainingRankingSubmission = {
  id: number
  userId: number
  trainingSessionProblemId: number | null
  trainingRoundId?: number | null
  trainingElapsedSeconds: number | null
  language?: string
  createdAt: Date
  CurrentJudgeRun?: { status?: string | null; result?: string | null; score?: number | null } | null
}
export function calculateTrainingRankingMetrics(input: { format: string; effectiveProblemIds: Iterable<number>; submissions: TrainingRankingSubmission[]; userId: number }) {
  const effective = new Set(input.effectiveProblemIds)
  const base = { completed: 0, total: effective.size, score: 0, attempts: 0, penaltyMinutes: 0 }
  const history = (problemId: number) => input.submissions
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

function normalizedScore(submission: TrainingRankingSubmission) {
  return Math.max(0, Math.min(100, Number(submission.CurrentJudgeRun?.score ?? (isAccepted(submission.CurrentJudgeRun?.result) ? 100 : 0))))
}

export function calculateTrainingProblemCell(input: {
  format: string
  stageId: number
  problemId: number
  submissions: TrainingRankingSubmission[]
  userId: number
}) {
  const all = input.submissions
    .filter(item => item.userId === input.userId && item.trainingSessionProblemId === input.problemId)
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id - right.id)
  const finalized = all.filter(item => item.CurrentJudgeRun?.status === 'FINALIZED')
  const latest = all.at(-1)
  const stageSubmissionCount = all.filter(item => item.trainingRoundId === input.stageId).length
  let counted: TrainingRankingSubmission | undefined
  let attempts: number | undefined
  let acceptedAtMinutes: number | null | undefined
  if (input.format === 'IOI') {
    counted = finalized.reduce<TrainingRankingSubmission | undefined>((best, item) => {
      if (!best || normalizedScore(item) > normalizedScore(best)) return item
      return best
    }, undefined)
  } else if (input.format === 'ACM') {
    const acceptedIndex = finalized.findIndex(item => isAccepted(item.CurrentJudgeRun?.result))
    if (acceptedIndex >= 0) {
      counted = finalized[acceptedIndex]
      const wrongBefore = finalized.slice(0, acceptedIndex).filter(item => isPenaltyVerdict(item.CurrentJudgeRun?.result)).length
      attempts = wrongBefore + 1
      acceptedAtMinutes = Math.floor(Math.max(0, counted.trainingElapsedSeconds || 0) / 60)
    } else {
      counted = finalized.at(-1)
      attempts = finalized.filter(item => isPenaltyVerdict(item.CurrentJudgeRun?.result)).length
      acceptedAtMinutes = null
    }
  } else {
    counted = finalized.at(-1)
  }
  const score = counted ? normalizedScore(counted) : null
  const full = input.format === 'ACM' ? Boolean(counted && isAccepted(counted.CurrentJudgeRun?.result)) : score === 100
  const state = !all.length
    ? 'NO_SUBMISSION' as const
    : !counted
      ? 'JUDGING' as const
      : full
        ? 'FULL' as const
        : input.format !== 'ACM' && Number(score || 0) > 0
          ? 'PARTIAL' as const
          : 'FAILED' as const
  return {
    sessionProblemId: input.problemId,
    state,
    score,
    countedResult: counted?.CurrentJudgeRun?.result || null,
    countedSubmissionId: counted?.id || null,
    latestResult: latest?.CurrentJudgeRun?.result || null,
    latestStatus: latest?.CurrentJudgeRun?.status || (latest ? 'QUEUED' : null),
    latestSubmissionId: latest?.id || null,
    totalSubmissionCount: all.length,
    stageSubmissionCount,
    carriedFromPreviousStage: Boolean(counted && counted.trainingRoundId !== input.stageId),
    ...(input.format === 'ACM' ? { attempts, acceptedAtMinutes } : {}),
  }
}

function shouldHideTrainingOiResults(manager: boolean, format: string, lifecycle: string): boolean {
  return !manager && format === 'OI' && lifecycle !== 'ENDED'
}

async function rankingRows(
  userId: number,
  sessionId: number,
  requestedStageId?: number,
  requestedGroupId?: number,
  options: { keyword?: string; page?: number; pageSize?: number } = {},
) {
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
  const assignments = stage.Assignments
    .filter(item => item.groupId === group.id && item.active)
    .sort((left, right) => left.orderIndex - right.orderIndex)
  const problemIds = assignments.map(item => item.sessionProblemId)
  const allowedStageIds = session.Rounds.filter(item => item.orderIndex <= stage.orderIndex).map(item => item.id)
  if (shouldHideTrainingOiResults(manager, group.format, stage.lifecycle)) {
    const viewerSubmissions = problemIds.length ? await prisma.submission.findMany({
      where: {
        trainingSessionId: sessionId,
        trainingRoundId: { in: allowedStageIds },
        userId,
        trainingSessionProblemId: { in: problemIds },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, trainingRoundId: true, trainingSessionProblemId: true },
    }) : []
    const viewerCells = problemIds.map(problemId => {
      const relevant = viewerSubmissions.filter(item => item.trainingSessionProblemId === problemId)
      const stageSubmissions = relevant.filter(item => item.trainingRoundId === stage.id)
      const latest = relevant[relevant.length - 1]
      return {
        sessionProblemId: problemId,
        state: relevant.length > 0 ? 'JUDGING' as const : 'NO_SUBMISSION' as const,
        score: null,
        countedResult: null,
        countedSubmissionId: null,
        latestResult: null,
        latestStatus: relevant.length > 0 ? 'SUBMITTED' : null,
        latestSubmissionId: latest?.id ?? null,
        totalSubmissionCount: relevant.length,
        stageSubmissionCount: stageSubmissions.length,
        carriedFromPreviousStage: relevant.length > 0 && stageSubmissions.length === 0,
      }
    })
    return {
      stageId: stage.id,
      stageName: stage.name,
      format: group.format,
      hidden: true,
      hiddenMessage: 'OI 赛制阶段进行中不公开排名与成绩，阶段结束后可查看。',
      scope: 'group' as const,
      groupId: group.id,
      groupName: group.name,
      problems: assignments.map(assignment => ({
        sessionProblemId: assignment.sessionProblemId,
        orderIndex: assignment.orderIndex,
        alias: assignment.alias || null,
        title: assignment.SessionProblem.titleSnapshot,
        stageSubmittedCount: 0,
        stageNotSubmittedCount: 0,
        currentFullCount: 0,
        averageScore: null,
      })),
      viewerCells,
      entries: [],
      page: 1,
      pageSize: Math.min(100, Math.max(1, Number(options.pageSize) || 50)),
      total: 0,
      pageCount: 0,
      matchedCount: 0,
      currentUserRank: null,
      canViewOtherSubmissions: false,
    }
  }
  const excludedManagerIds = await excludedTrainingManagerIds({ ...session, includeAdminInRanking: resolveTrainingVisibility(session, stage).includeAdminInRanking })
  const members = group.Members.filter(member => member.status === 'confirmed' && member.Participant && (manager || !excludedManagerIds.has(member.Participant.userId)))
  const submissions = await prisma.submission.findMany({
    where: { trainingSessionId: sessionId, trainingRoundId: { in: allowedStageIds }, userId: { in: members.map(member => member.Participant!.userId) }, trainingSessionProblemId: { in: problemIds } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  })
  const firstAcceptedByProblem = new Map<number, number>()
  if (group.format === 'ACM') {
    for (const submission of submissions) {
      const pid = submission.trainingSessionProblemId
      if (!pid || firstAcceptedByProblem.has(pid)) continue
      if (submission.CurrentJudgeRun?.status === 'FINALIZED' && isAccepted(submission.CurrentJudgeRun?.result)) {
        firstAcceptedByProblem.set(pid, submission.id)
      }
    }
  }
  const names = await participantDisplayNames(session, members.map(member => member.Participant!.userId))
  const rows = members.map(member => {
    const memberUserId = member.Participant!.userId
    const cells = problemIds.map(problemId => {
      const cell = calculateTrainingProblemCell({
        format: group.format,
        stageId: stage.id,
        problemId,
        submissions,
        userId: memberUserId,
      })
      return group.format === 'ACM'
        ? { ...cell, isFirstAccepted: Boolean(cell.state === 'FULL' && cell.countedSubmissionId && cell.countedSubmissionId === firstAcceptedByProblem.get(problemId)) }
        : cell
    })
    return {
      user: names.get(memberUserId)!,
      ...calculateTrainingRankingMetrics({ format: group.format, effectiveProblemIds: problemIds, submissions, userId: memberUserId }),
      cells,
    }
  })
  rows.sort((a, b) => group.format === 'ACM'
    ? b.completed - a.completed || a.penaltyMinutes - b.penaltyMinutes || a.user.username.localeCompare(b.user.username)
    : b.score - a.score || b.completed - a.completed || a.user.username.localeCompare(b.user.username))
  const rankedEntries = rows.map((row, index) => ({ rank: index + 1, ...row }))
  const keyword = String(options.keyword || '').trim().toLocaleLowerCase('zh-CN')
  const matchedEntries = keyword
    ? rankedEntries.filter(entry =>
      entry.user.displayName.toLocaleLowerCase('zh-CN').includes(keyword)
      || entry.user.username.toLocaleLowerCase('zh-CN').includes(keyword))
    : rankedEntries
  const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 50))
  const pageCount = Math.ceil(matchedEntries.length / pageSize)
  const page = Math.min(Math.max(1, Number(options.page) || 1), Math.max(1, pageCount))
  const pagedEntries = matchedEntries.slice((page - 1) * pageSize, page * pageSize)
  const problems = assignments.map(assignment => {
    const stageNotSubmittedCount = rankedEntries
      .filter(entry => (entry.cells.find(cell => cell.sessionProblemId === assignment.sessionProblemId)?.stageSubmissionCount || 0) === 0)
      .length
    const problemCells = rankedEntries
      .map(entry => entry.cells.find(cell => cell.sessionProblemId === assignment.sessionProblemId))
    const currentFullCount = problemCells.filter(cell => cell?.state === 'FULL').length
    const scoreTotal = problemCells.reduce((total, cell) => total + (cell?.score ?? 0), 0)
    return {
      sessionProblemId: assignment.sessionProblemId,
      orderIndex: assignment.orderIndex,
      alias: assignment.alias || null,
      title: assignment.SessionProblem.titleSnapshot,
      stageSubmittedCount: members.length - stageNotSubmittedCount,
      stageNotSubmittedCount,
      currentFullCount,
      averageScore: manager && members.length ? Math.round((scoreTotal / members.length) * 10) / 10 : null,
    }
  })
  return {
    stageId: stage.id,
    stageName: stage.name,
    format: group.format,
    hidden: false,
    hiddenMessage: null,
    scope: 'group' as const,
    groupId: group.id,
    groupName: group.name,
    problems,
    viewerCells: rankedEntries.find(entry => entry.user.id === userId)?.cells ?? null,
    entries: pagedEntries,
    page,
    pageSize,
    total: rankedEntries.length,
    pageCount,
    matchedCount: matchedEntries.length,
    currentUserRank: rankedEntries.find(entry => entry.user.id === userId)?.rank || null,
    canViewOtherSubmissions: manager,
  }
}
export async function getTrainingPeerProgress(
  userId: number,
  sessionId: number,
  stageOrQuery?: number | { stageId?: number; groupId?: number; keyword?: string; page?: number; pageSize?: number },
  legacyGroupId?: number,
) {
  const query = typeof stageOrQuery === 'object' && stageOrQuery !== null
    ? stageOrQuery
    : { stageId: stageOrQuery, groupId: legacyGroupId }
  return rankingRows(userId, sessionId, query.stageId, query.groupId, query)
}

type TrainingSubmissionQuery = {
  stageId: number
  groupId: number
  sessionProblemId?: number
  userId?: number
  keyword?: string
  result?: string
  language?: string
  historyScope?: 'stage' | 'through-stage'
  page?: number
  pageSize?: number
}

async function resolveTrainingSubmissionScope(userId: number, sessionId: number, query: TrainingSubmissionQuery) {
  const session = await assertAccess(userId, sessionId)
  const manager = await canManageSession(userId, session)
  const stage = session.Rounds.find(item => item.id === query.stageId)
  const group = stage?.Groups.find(item => item.id === query.groupId && item.status === 'active')
  if (!stage || !group) throw new TrainingEngineError(404, 'TRAINING_PROGRESS_SCOPE_NOT_FOUND', '当前阶段或分组不存在')
  const members = group.Members.filter(item => item.status === 'confirmed' && item.Participant)
  if (!manager && !members.some(item => item.Participant?.userId === userId)) {
    throw new TrainingEngineError(403, 'TRAINING_SUBMISSIONS_FORBIDDEN', '只能查看自己参加分组的评测记录')
  }
  const assignments = stage.Assignments
    .filter(item => item.groupId === group.id && item.active)
    .sort((left, right) => left.orderIndex - right.orderIndex)
  if (query.sessionProblemId && !assignments.some(item => item.sessionProblemId === query.sessionProblemId)) {
    throw new TrainingEngineError(404, 'TRAINING_PROGRESS_SCOPE_NOT_FOUND', '当前分组中不存在这道题')
  }
  const managerIds = manager
    ? await excludedTrainingManagerIds({ ...session, includeAdminInRanking: false })
    : new Set<number>()
  const targetUserId = manager ? query.userId : userId
  if (targetUserId && !members.some(item => item.Participant?.userId === targetUserId) && !(manager && managerIds.has(targetUserId))) {
    throw new TrainingEngineError(404, 'TRAINING_PROGRESS_SCOPE_NOT_FOUND', '当前分组中不存在这名学生')
  }
  return { session, manager, managerIds, stage, group, members, assignments, targetUserId }
}

export async function getTrainingSubmissions(userId: number, sessionId: number, query: TrainingSubmissionQuery) {
  const scope = await resolveTrainingSubmissionScope(userId, sessionId, query)
  const historyScope = query.historyScope === 'stage' ? 'stage' as const : 'through-stage' as const
  const allowedStages = historyScope === 'through-stage'
    ? scope.session.Rounds.filter(item => item.orderIndex <= scope.stage.orderIndex)
    : [scope.stage]
  const allowedStageIds = allowedStages.map(item => item.id)
  const stageNames = new Map(allowedStages.map(item => [item.id, item.name]))
  const assignmentMap = new Map(scope.assignments.map(item => [item.sessionProblemId, item]))
  const memberUserIds = scope.members.map(item => item.Participant!.userId)
  const candidateUserIds = scope.manager
    ? [...new Set([...memberUserIds, ...scope.managerIds])]
    : memberUserIds
  const names = await participantDisplayNames(scope.session, candidateUserIds)
  const keyword = String(query.keyword || '').trim().toLocaleLowerCase('zh-CN')
  const keywordUserIds = keyword
    ? candidateUserIds.filter(id => {
      const user = names.get(id)
      return Boolean(user && (
        user.displayName.toLocaleLowerCase('zh-CN').includes(keyword)
        || user.username.toLocaleLowerCase('zh-CN').includes(keyword)
      ))
    })
    : candidateUserIds
  const visibleUserIds = scope.targetUserId ? [scope.targetUserId] : keywordUserIds
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50))
  const requestedPage = Math.max(1, Number(query.page) || 1)
  const where: Prisma.SubmissionWhereInput = {
    trainingSessionId: sessionId,
    trainingRoundId: { in: allowedStageIds },
    trainingSessionProblemId: query.sessionProblemId
      ? query.sessionProblemId
      : { in: [...assignmentMap.keys()] },
    userId: { in: visibleUserIds },
  }
  const hideOiResults = shouldHideTrainingOiResults(scope.manager, scope.group.format, scope.stage.lifecycle)
  if (query.language) where.language = query.language
  if (query.result && !hideOiResults) Object.assign(where, currentJudgeResultWhere(query.result))
  const total = visibleUserIds.length ? await prisma.submission.count({ where }) : 0
  const pageCount = Math.ceil(total / pageSize)
  const page = Math.min(requestedPage, Math.max(1, pageCount))
  const rows = total ? await prisma.submission.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    include: { CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT } },
  }) : []
  const returnedUserIds = [...new Set(rows.map(item => item.userId))]
  const returnedProblemIds = [...new Set(rows.map(item => item.trainingSessionProblemId).filter((id): id is number => Boolean(id)))]
  const histories = returnedUserIds.length && returnedProblemIds.length ? await prisma.submission.findMany({
    where: {
      trainingSessionId: sessionId,
      trainingRoundId: { in: allowedStageIds },
      userId: { in: returnedUserIds },
      trainingSessionProblemId: { in: returnedProblemIds },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { CurrentJudgeRun: { select: { status: true, result: true, score: true } } },
  }) : []
  const counted = new Set<number>()
  for (const rowUserId of returnedUserIds) {
    for (const problemId of returnedProblemIds) {
      const cell = calculateTrainingProblemCell({
        format: scope.group.format,
        stageId: scope.stage.id,
        problemId,
        submissions: histories,
        userId: rowUserId,
      })
      if (cell.countedSubmissionId) counted.add(cell.countedSubmissionId)
    }
  }
  const capabilities = {
    canViewOtherUsers: scope.manager,
    canFilterResult: !hideOiResults,
    canViewResult: !hideOiResults,
    canViewScore: !hideOiResults,
    canViewPerformance: !hideOiResults,
  }
  return {
    scope: {
      stageId: scope.stage.id,
      stageName: scope.stage.name,
      groupId: scope.group.id,
      groupName: scope.group.name,
      historyScope,
    },
    capabilities,
    submissions: rows.flatMap(item => {
      const problemId = item.trainingSessionProblemId
      const problem = problemId ? assignmentMap.get(problemId) : null
      const user = names.get(item.userId)
      if (!problem || !user || !item.trainingRoundId) return []
      return [{
        id: item.id,
        stageId: item.trainingRoundId,
        stageName: stageNames.get(item.trainingRoundId) || '历史阶段',
        inViewedStage: item.trainingRoundId === scope.stage.id,
        problem: {
          sessionProblemId: problem.sessionProblemId,
          orderIndex: problem.orderIndex,
          alias: problem.alias || null,
          title: problem.SessionProblem.titleSnapshot,
        },
        user,
        status: hideOiResults ? 'HIDDEN' : (item.CurrentJudgeRun?.status || 'QUEUED'),
        result: hideOiResults ? null : (item.CurrentJudgeRun?.result || null),
        score: hideOiResults ? null : (item.CurrentJudgeRun?.score ?? null),
        timeUsed: hideOiResults ? null : (item.CurrentJudgeRun?.timeUsed ?? null),
        memoryUsed: hideOiResults ? null : (item.CurrentJudgeRun?.memoryUsed ?? null),
        language: item.language,
        createdAt: item.createdAt,
        counted: hideOiResults ? false : counted.has(item.id),
        canViewDetail: scope.manager || item.userId === userId,
      }]
    }),
    page,
    pageSize,
    total,
    pageCount,
  }
}

export async function getTrainingProblemSubmissions(userId: number, sessionId: number, query: TrainingSubmissionQuery & {
  userId: number
  sessionProblemId: number
}) {
  const data = await getTrainingSubmissions(userId, sessionId, {
    ...query,
    historyScope: query.historyScope || 'through-stage',
  })
  const target = data.submissions[0]?.user
    || (await participantDisplayNames(await assertAccess(userId, sessionId), [data.capabilities.canViewOtherUsers ? query.userId : userId])).values().next().value
  const scope = await resolveTrainingSubmissionScope(userId, sessionId, query)
  const assignment = scope.assignments.find(item => item.sessionProblemId === query.sessionProblemId)!
  return {
    ...data,
    user: target,
    problem: {
      sessionProblemId: assignment.sessionProblemId,
      alias: assignment.alias || null,
      title: assignment.SessionProblem.titleSnapshot,
    },
  }
}

export async function getTrainingProblemNonSubmitters(userId: number, sessionId: number, query: {
  stageId: number
  groupId: number
  sessionProblemId: number
  keyword?: string
  page?: number
  pageSize?: number
}) {
  const scope = await resolveTrainingSubmissionScope(userId, sessionId, query)
  if (!scope.manager) throw new TrainingEngineError(403, 'TRAINING_PROGRESS_FORBIDDEN', '无权查看未提交学生名单')
  const memberUserIds = scope.members.map(item => item.Participant!.userId)
  const submitted = await prisma.submission.findMany({
    where: {
      trainingSessionId: sessionId,
      trainingRoundId: scope.stage.id,
      trainingSessionProblemId: query.sessionProblemId,
      userId: { in: memberUserIds },
    },
    distinct: ['userId'],
    select: { userId: true },
  })
  const submittedIds = new Set(submitted.map(item => item.userId))
  const names = await participantDisplayNames(scope.session, memberUserIds)
  const keyword = String(query.keyword || '').trim().toLocaleLowerCase('zh-CN')
  const users = memberUserIds
    .filter(id => !submittedIds.has(id))
    .map(id => names.get(id))
    .filter((user): user is NonNullable<typeof user> => Boolean(user))
    .filter(user => !keyword
      || user.displayName.toLocaleLowerCase('zh-CN').includes(keyword)
      || user.username.toLocaleLowerCase('zh-CN').includes(keyword))
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50))
  const pageCount = Math.ceil(users.length / pageSize)
  const page = Math.min(Math.max(1, Number(query.page) || 1), Math.max(1, pageCount))
  return {
    stageId: scope.stage.id,
    groupId: scope.group.id,
    sessionProblemId: query.sessionProblemId,
    users: users.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total: users.length,
    pageCount,
  }
}
export async function getCoachDashboard(userId: number, sessionId: number) {
  const session = await assertManage(userId, sessionId)
  const stage = session.currentRoundId ? session.Rounds.find(item => item.id === session.currentRoundId) : null
  if (!stage) return { session: summary(session, true), participants: [], summary: { total: 0, working: 0, completed: 0 } }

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
  return { session: summary(session, true), participants: rows, summary: { total: rows.length, working: rows.filter(item => item.completed < item.total).length, completed: rows.filter(item => item.total > 0 && item.completed === item.total).length } }
}
export async function getTrainingReport(
  userId: number,
  sessionId: number,
  query: { stageId?: number; groupId?: number; keyword?: string; page?: number; pageSize?: number } = {},
) {
  const session = await assertManage(userId, sessionId)
  const groupChanges = await prisma.trainingSessionGroupChange.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } })
  const groups = session.Rounds.flatMap(stage => stage.Groups.filter(group => group.status === 'active').map(group => ({
    stageId: stage.id,
    stageName: stage.name,
    lifecycle: stage.lifecycle,
    groupId: group.id,
    groupName: group.name,
    format: group.format,
    participantCount: group.Members.filter(member => member.status === 'confirmed' && member.Participant).length,
    problemCount: stage.Assignments.filter(item => item.groupId === group.id && item.active).length,
  })))
  // 汇总列出全部阶段/组，逐人明细独立分页，不把第一页当成整份报告。
  const selected = query.stageId || query.groupId
    ? groups.find(group => group.stageId === query.stageId && group.groupId === query.groupId)
    : groups.find(group => group.stageId === groups[groups.length - 1]?.stageId)
  if ((query.stageId || query.groupId) && !selected) throw new TrainingEngineError(404, 'TRAINING_GROUP_NOT_FOUND', '报告分组不存在')
  const ranking = selected ? await rankingRows(userId, sessionId, selected.stageId, selected.groupId, query) : null
  return { session: summary(session, true), rounds: session.Rounds.map((stage: any) => publicTrainingRound(stage, session, true)), groups, groupChanges, ranking }
}
export async function listTrainingEvents(userId: number, sessionId: number, after: number) {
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
    if (event.targetType === 'USER' && event.targetId !== String(userId)) return false
    if (event.targetType === 'GROUP' && (!event.targetId || !groupIds.has(Number(event.targetId)))) return false
    const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown>
      : null
    const stageId = payload && typeof payload.stageId === 'number' ? payload.stageId : null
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
  const scheduledStages = await prisma.trainingSessionRound.findMany({
    where: {
      lifecycle: 'PENDING',
      scheduledStartAt: { lte: now },
      Session: { currentRoundId: null },
    },
    orderBy: [{ scheduledStartAt: 'asc' }, { orderIndex: 'asc' }],
    include: {
      Groups: { where: { status: 'active' }, include: { Members: { where: { status: 'confirmed', participantId: { not: null } } } } },
      Assignments: { where: { active: true } },
    },
  })
  for (const stage of scheduledStages) {
    const hasConfirmedMember = stage.Groups.some(group => group.Members.length > 0)
    const everyGroupHasProblem = stage.Groups.length > 0 && stage.Groups.every(group => stage.Assignments.some(assignment => assignment.groupId === group.id))
    if (!hasConfirmedMember || !everyGroupHasProblem) continue
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`training-session:${stage.sessionId}`}, 0)) IS NULL AS locked`
      const [session, current] = await Promise.all([
        tx.trainingSession.findUnique({ where: { id: stage.sessionId }, select: { id: true, currentRoundId: true } }),
        tx.trainingSessionRound.findUnique({ where: { id: stage.id } }),
      ])
      if (!session || session.currentRoundId !== null || !current || current.lifecycle !== 'PENDING' || !current.scheduledStartAt || current.scheduledStartAt > now) return
      await tx.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'RUNNING', startedAt: now, runningSince: now, scheduledStartAt: null } })
      await tx.trainingRoundMember.updateMany({ where: { roundId: stage.id, status: 'confirmed' }, data: { activeFrom: now } })
      await tx.trainingSession.update({ where: { id: stage.sessionId }, data: { currentRoundId: stage.id, statusRevision: { increment: 1 } } })
      await grantStageProblemAccess(tx, stage.id)
      await appendEvent(tx, stage.sessionId, 'STAGE_STARTED', 'ALL', null, { stageId: stage.id, scheduled: true })
    })
  }
  return ended
}
