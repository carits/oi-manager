import type { JwtPayload } from '@oi-manager/shared'
import { findContestForAccess } from '../contest-query.facade'
import { canAccessContest, canManageContest, requireContestStarted } from '../contest.helpers'
import { contestMatchesWorkspaceScope } from './contest-scope.service'

export class ContestMaterialError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message) }
}

export async function requireContestMaterialAccess(user: JwtPayload, contestId: number, manage = false) {
  const contest = (await findContestForAccess(contestId))?.contest
  if (!contest || !await contestMatchesWorkspaceScope(contestId, user) || !await canAccessContest(user.userId, contest)) {
    throw new ContestMaterialError(404, '比赛资料不存在')
  }
  const canManage = await canManageContest(user.userId, contest)
  if (manage && !canManage) throw new ContestMaterialError(403, '无权管理比赛资料')
  return { canManage, available: canManage || !await requireContestStarted(contest, user.userId) }
}
