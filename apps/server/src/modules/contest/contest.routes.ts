import { Router } from 'express'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { contestCrudRouter } from './contest.crud.routes'
import { contestProblemsRouter } from './contest.problems.routes'
import { contestNotesRouter } from './contest.notes.routes'
import { contestSubmissionsRouter } from './contest.submissions.routes'
import { contestRankingRouter } from './contest.ranking.routes'
import { contestMiscRouter } from './contest.misc.routes'
import { contestMaterialRouter } from './contest.material.routes'
import { contestRecordRouter } from './contest.record.routes'
import { contestContentRouter } from './contest.content.routes'
import { contestStatementManagementRouter } from './contest.statement-management.routes'
import { contestHackSyncRouter } from './contest.hack-sync.routes'
import { contestMatchesWorkspaceScope } from './application/contest-scope.service'
import { resolveContestRouteIdentity } from './contest.helpers'

export const contestRouter = Router()

function contestRouteId(url: string): string | null {
  const match = /^\/contests\/([^/?]+)/.exec(url)
  return match?.[1] || null
}

// Resolve the contest identity before child routers consume /contests/:id.
contestRouter.use((req, res, next) => {
  if (!contestRouteId(req.url)) return next()
  return authenticate(req, res, next)
})

contestRouter.use(async (req: AuthRequest, res, next) => {
  const routeId = contestRouteId(req.url)
  if (!routeId || !req.user) return next()

  if (!/^[1-9]\d{0,9}$/.test(routeId) || Number(routeId) > 2147483647) {
    const retired = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(routeId)
    return res.status(retired ? 410 : 400).json({
      success: false,
      code: retired ? 'CONTEST_ID_RETIRED' : 'CONTEST_ID_INVALID',
      message: retired ? '旧比赛地址已停用' : '比赛 ID 无效',
    })
  }

  const identity = await resolveContestRouteIdentity(routeId)
  if (!identity || !await contestMatchesWorkspaceScope(identity.id, req.user)) {
    return res.status(404).json({ success: false, message: '比赛不存在' })
  }

  req.contestId = identity.id
  next()
})

contestRouter.use(contestCrudRouter)
contestRouter.use(contestContentRouter)
contestRouter.use(contestStatementManagementRouter)
contestRouter.use(contestHackSyncRouter)
contestRouter.use(contestProblemsRouter)
contestRouter.use(contestNotesRouter)
contestRouter.use(contestRecordRouter)
contestRouter.use(contestSubmissionsRouter)
contestRouter.use(contestRankingRouter)
contestRouter.use(contestMiscRouter)
contestRouter.use(contestMaterialRouter)
