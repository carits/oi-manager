import type { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { LearningTagFilterScopeSchema, type LearningTagFilterScope } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import { getResourceScope } from '../../middleware/auth'
import { getProblemListPermission } from '../problem-list/application/problem-list-access.service'
import { hasOrganizationCapability, hasTeamCapability } from '../authorization/capabilities'
import { getProblemSolution, SolutionDomainError } from '../solution/solution.service'
import { canModifyProblem } from './problem.authorization'
import { requireProblemCapability, ProblemContributorAccessError } from './problem-contributor-access'

export type ProblemTagScope = {
  problemId: number
  solutionVersionId?: number | null
  problemListEntryId?: string | null
  trainingRoundId?: number | null
}
export class ContextualLearningTagError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
export function contextTagFail(status: number, code: string, message: string): never {
  throw new ContextualLearningTagError(status, code, message)
}
function hidden(): never {
  return contextTagFail(404, 'TAG_CONTEXT_NOT_FOUND', '标签上下文不存在或不可访问')
}

async function requireTrainingTagContext(user: JwtPayload, trainingRoundId: number) {
  const round = await prisma.trainingSessionRound.findUnique({ where: { id: trainingRoundId }, include: { Session: { include: { Team: true } } } })
  if (!round) hidden()
  const session = round.Session
  const organizationId = session.organizationId ?? session.Team?.organizationId ?? null
  if (organizationId !== (user.organizationId ?? null) ||
    (organizationId !== null ? getResourceScope(user) !== 'campus' : getResourceScope(user) !== 'personal')) hidden()
  const canManage = session.createdBy === String(user.userId) || (session.teamId
    ? await hasTeamCapability(user.userId, session.teamId, 'contest.manage')
    : organizationId !== null && await hasOrganizationCapability(user.userId, organizationId, 'contest.manage', { resourceCreatedByUserId: Number(session.createdBy) }))
  return { round, canManage }
}
const activeLearningTag = { dimension: 'L', status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } } satisfies Prisma.ProblemTagWhereInput

export async function requireProblemTagScopeAccess(user: JwtPayload, scope: ProblemTagScope, access: 'view' | 'manage') {
  const { problemId } = scope
  const solutionVersionId = scope.solutionVersionId ?? null
  const problemListEntryId = scope.problemListEntryId ?? null
  const trainingRoundId = scope.trainingRoundId ?? null
  if (!Number.isSafeInteger(problemId) || problemId < 1 || problemId > 2147483647 ||
    [solutionVersionId, trainingRoundId].some(id => id !== null && (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)) ||
    (problemListEntryId !== null && (typeof problemListEntryId !== 'string' || !problemListEntryId.trim() || problemListEntryId.length > 200)) ||
    [solutionVersionId, problemListEntryId, trainingRoundId].filter(id => id !== null).length !== 1) {
    contextTagFail(422, 'TAG_CONTEXT_REQUIRED', '必须指定唯一有效教学上下文')
  }
  let canManage = false
  let canPropose = false
  let scopeKey: string
  if (problemListEntryId !== null) {
    const entry = await prisma.problemListEntry.findFirst({
      where: { id: problemListEntryId, problemId },
      include: { ProblemListSection: true, Problem: true },
    })
    if (!entry) hidden()
    const permission = await getProblemListPermission(entry.ProblemListSection.problemListId, user)
    if (!permission) hidden()
    const list = await prisma.problemList.findUnique({ where: { id: entry.ProblemListSection.problemListId } })
    if (!list || entry.Problem.status !== 'published' || (entry.Problem.libraryScope === 'school' &&
      (list.scope !== 'campus' || !list.organizationId || entry.Problem.organizationId !== list.organizationId))) hidden()
    canManage = permission === 'admin' || permission === 'edit'
    scopeKey = 'list:' + problemListEntryId
  } else if (trainingRoundId !== null) {
    const context = await requireTrainingTagContext(user, trainingRoundId)
    const { round } = context
    const session = round.Session
    canManage = context.canManage
    const problem = await prisma.trainingSessionProblem.findUnique({ where: { sessionId_problemId: { sessionId: session.id, problemId } } })
    if (!problem) hidden()
    const assignment = await prisma.trainingRoundProblemAssignment.findFirst({ where: { roundId: round.id, sessionProblemId: problem.id, active: true, Group: { status: 'active' } } })
    if (canManage) {
      if (!assignment) hidden()
    } else {
      if (round.lifecycle === 'PENDING') hidden()
      const participant = await prisma.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId: session.id, userId: user.userId } } })
      if (!participant || participant.status !== 'active' || participant.accessRevokedAt) hidden()
      const grant = await prisma.trainingRoundProblemAccess.findFirst({ where: { roundId: round.id, participantId: participant.id, sessionProblemId: problem.id } })
      const member = await prisma.trainingRoundMember.findFirst({ where: {
        roundId: round.id, participantId: participant.id, status: 'confirmed', Group: { status: 'active', Assignments: { some: { roundId: round.id, sessionProblemId: problem.id, active: true } } },
      } })
      if (!grant && !member) hidden()
    }
    scopeKey = 'training:' + trainingRoundId
  } else {
    const version = await prisma.problemSolutionVersion.findFirst({ where: { id: solutionVersionId!, Solution: { problemId, status: 'PUBLISHED' }, status: { in: ['PUBLISHED', 'SUPERSEDED'] } }, include: { Solution: { include: { Problem: true } } } })
    if (!version) hidden()
    // 复用题解读取策略，包括题库可见性、版本策略及 AC 后开放规则。
    try { await getProblemSolution(user, version.solutionId, version.id) }
    catch (error) {
      if (error instanceof SolutionDomainError && (error.statusCode === 403 || error.statusCode === 404)) hidden()
      throw error
    }
    canManage = canModifyProblem(user, version.Solution.Problem)
    canPropose = canManage || version.Solution.authorUserId === user.userId
    if (!canPropose) {
      try { await requireProblemCapability(user, String(problemId), 'tag.propose'); canPropose = true }
      catch (error) {
        if (!(error instanceof ProblemContributorAccessError) || ![403, 404].includes(error.statusCode)) throw error
      }
    }
    scopeKey = 'solution:' + solutionVersionId
  }
  if (access === 'manage' && !canManage) contextTagFail(403, 'TAG_CONTEXT_MANAGER_REQUIRED', '需要该教学上下文的管理权限')
  return { problemId, solutionVersionId, problemListEntryId, trainingRoundId, scopeKey, canManage, canPropose: solutionVersionId === null ? canManage : canPropose }
}

export async function buildLearningTagVisibilityWhere(user: JwtPayload, scope: ProblemTagScope): Promise<Prisma.ProblemTagAssignmentWhereInput> {
  const resolved = await requireProblemTagScopeAccess(user, scope, 'view')
  if (resolved.solutionVersionId !== null) contextTagFail(422, 'LEARNING_CONTEXT_REQUIRED', '学习用途筛选必须指定题单条目或训练阶段')
  const { canManage: _canManage, canPropose: _canPropose, ...where } = resolved
  return { ...where, status: 'APPROVED', Tag: activeLearningTag }
}

export async function buildLearningTagFilterWhere(user: JwtPayload, input: LearningTagFilterScope): Promise<Prisma.ProblemTagAssignmentWhereInput> {
  const parsed = LearningTagFilterScopeSchema.safeParse(input)
  if (!parsed.success) contextTagFail(422, 'LEARNING_FILTER_CONTEXT_REQUIRED', '学习用途筛选必须指定唯一题单或训练阶段')
  const scope = parsed.data
  let references: Prisma.ProblemTagAssignmentWhereInput[]
  if (scope.problemListId !== undefined) {
    const permission = await getProblemListPermission(scope.problemListId, user)
    if (!permission) hidden()
    const list = await prisma.problemList.findUnique({ where: { id: scope.problemListId } })
    if (!list) hidden()
    const entries = await prisma.problemListEntry.findMany({
      where: { ProblemListSection: { problemListId: scope.problemListId }, Problem: {
        status: 'published', OR: [{ libraryScope: 'platform' },
          ...(list.scope === 'campus' && list.organizationId ? [{ libraryScope: 'school', organizationId: list.organizationId }] : [])],
      } }, select: { id: true, problemId: true },
    })
    references = entries.map(entry => ({ problemId: entry.problemId, problemListEntryId: entry.id,
      solutionVersionId: null, trainingRoundId: null, scopeKey: 'list:' + entry.id }))
  } else {
    const { round, canManage } = await requireTrainingTagContext(user, scope.trainingRoundId!)
    let visibility: Prisma.TrainingSessionProblemWhereInput
    if (canManage) {
      visibility = { Assignments: { some: { roundId: round.id, active: true, Group: { status: 'active' } } } }
    } else {
      if (round.lifecycle === 'PENDING') hidden()
      const participant = await prisma.trainingSessionParticipant.findUnique({ where: { sessionId_userId: { sessionId: round.Session.id, userId: user.userId } } })
      if (!participant || participant.status !== 'active' || participant.accessRevokedAt) hidden()
      const membership = { roundId: round.id, participantId: participant.id, status: 'confirmed', Group: { status: 'active' } }
      const [member, grant] = await Promise.all([
        prisma.trainingRoundMember.findFirst({ where: membership, select: { id: true } }),
        prisma.trainingRoundProblemAccess.findFirst({ where: { roundId: round.id, participantId: participant.id }, select: { id: true } }),
      ])
      if (!member && !grant) hidden()
      visibility = { OR: [
        { Assignments: { some: { roundId: round.id, active: true, Group: { status: 'active', Members: { some: { roundId: round.id, participantId: participant.id, status: 'confirmed' } } } } } },
        { StageProblemAccess: { some: { roundId: round.id, participantId: participant.id } } },
      ] }
    }
    const problems = await prisma.trainingSessionProblem.findMany({ where: { sessionId: round.Session.id, ...visibility }, select: { problemId: true } })
    references = problems.map(problem => ({ problemId: problem.problemId, trainingRoundId: round.id,
      solutionVersionId: null, problemListEntryId: null, scopeKey: 'training:' + round.id }))
  }
  // 空题单/分组安全匹配零条；缺失或不可读上下文已在上方明确拒绝。
  return { status: 'APPROVED', Tag: activeLearningTag, OR: references }
}
