import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { requireAssignmentReadScope } from '../assignment/assignment.policy'
import { canAccessContest } from '../contest/contest.helpers'
import { canAccessTrainingSession } from '../training-engine/training-auth.service'

export type ProblemDataUsage = 'practice' | 'assignment' | 'training' | 'contest'
export type ProblemDataContext = { usage: ProblemDataUsage; activityId?: number; includeLanguages?: boolean }

export class ProblemDataContextError extends Error {
  constructor(
    public readonly statusCode: 400 | 404,
    public readonly code: 'DATA_ACTIVITY_REQUIRED' | 'DATA_ACTIVITY_NOT_FOUND' | 'DATA_ACTIVITY_FORBIDDEN',
    message: string,
  ) {
    super(message)
    this.name = 'ProblemDataContextError'
  }
}

/**
 * Resolve the activity identity before evaluating a dataset. `usage` is only
 * an intent label; it is never an authorization boundary.  The relation and
 * the participant/manager policy are checked here so a caller cannot switch
 * from one assignment, training, or contest by changing a query parameter.
 */
export async function assertProblemDataContext(user: JwtPayload, problemId: number, context: ProblemDataContext) {
  if (context.usage === 'practice') return
  if (!Number.isSafeInteger(context.activityId) || (context.activityId as number) <= 0) {
    throw new ProblemDataContextError(400, 'DATA_ACTIVITY_REQUIRED', '该评测请求必须携带具体活动身份')
  }
  const activityId = context.activityId as number

  if (context.usage === 'assignment') {
    const relation = await prisma.assignmentProblem.findFirst({
      where: { assignmentId: activityId, problemId, removedAt: null },
      select: { assignmentId: true },
    })
    if (!relation) throw new ProblemDataContextError(404, 'DATA_ACTIVITY_NOT_FOUND', '活动中不存在这道题')
    try {
      await requireAssignmentReadScope(user.userId, activityId)
    } catch {
      throw new ProblemDataContextError(404, 'DATA_ACTIVITY_FORBIDDEN', '当前用户不能访问该活动')
    }
    return
  }

  if (context.usage === 'training') {
    const relation = await prisma.trainingSessionProblem.findFirst({
      where: { sessionId: activityId, problemId },
      select: { sessionId: true },
    })
    const session = await prisma.trainingSession.findUnique({
      where: { id: activityId },
      select: { id: true, teamId: true, organizationId: true, createdBy: true },
    })
    if (!relation || !session) throw new ProblemDataContextError(404, 'DATA_ACTIVITY_NOT_FOUND', '活动中不存在这道题')
    if (!await canAccessTrainingSession(user.userId, session)) {
      throw new ProblemDataContextError(404, 'DATA_ACTIVITY_FORBIDDEN', '当前用户不能访问该活动')
    }
    return
  }

  const relation = await prisma.contestProblem.findFirst({
    where: { contestId: activityId, canonicalProblemId: problemId },
    select: { contestId: true },
  })
  const contest = await prisma.contest.findUnique({
    where: { id: activityId },
    select: { id: true, teamId: true, organizationId: true, createdBy: true, scope: true },
  })
  if (!relation || !contest) throw new ProblemDataContextError(404, 'DATA_ACTIVITY_NOT_FOUND', '活动中不存在这道题')
  if (!await canAccessContest(user.userId, contest)) {
    throw new ProblemDataContextError(404, 'DATA_ACTIVITY_FORBIDDEN', '当前用户不能访问该活动')
  }
}
