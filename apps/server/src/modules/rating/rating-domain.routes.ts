import { Router, type Response } from 'express'
import { ContestRatingContracts, RatingAccountContracts, RatingLeaderboardContracts } from '@oi-manager/contracts'
import { authenticate, isPersonalContext, type AuthRequest } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContestId, resolveContestRouteIdentity } from '../contest/contest.helpers'
import { contestMatchesWorkspaceScope } from '../contest/application/contest-scope.service'
import { ContestRatingError, finalizeContestRating, getContestRating, getContestRatingConfig, getRatingParticipation, rebuildContestRating, setFinalSubmission, updateContestRatingConfig, updateRatingParticipantDisposition, updateRatingParticipation } from './application/contest-rating.service'
import { getMyRatingAccounts, getRatingHistory, getRatingLeaderboard } from './application/rating-query.service'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'

export const ratingDomainRouter = Router()

function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    try { await handler(req, res) } catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof ContestRatingError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      throw error
    }
  })
}

ratingDomainRouter.get('/ratings/me', authenticate, endpoint(async (req, res) => sendContractData(res, RatingAccountContracts.mine, await getMyRatingAccounts(Number(req.user!.userId)))))
ratingDomainRouter.get('/ratings/global/:track', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(RatingLeaderboardContracts.global, req.query)
  sendContractData(res, RatingLeaderboardContracts.global, await getRatingLeaderboard({ scope: 'GLOBAL', track: req.params.track, query, requestingUserId: Number(req.user!.userId) }))
}))
ratingDomainRouter.get('/ratings/organizations/:organizationId/:track', authenticate, endpoint(async (req, res) => {
  if (isPersonalContext(req.user!) || String(req.user!.organizationId) !== req.params.organizationId) {
    return res.status(403).json({ success: false, code: 'ORGANIZATION_RATING_ACCESS_DENIED', message: '当前组织上下文无效' })
  }
  const query = parseContractQuery(RatingLeaderboardContracts.organization, req.query)
  return sendContractData(res, RatingLeaderboardContracts.organization, await getRatingLeaderboard({ scope: 'ORGANIZATION', organizationId: Number(req.params.organizationId), track: req.params.track, query, requestingUserId: Number(req.user!.userId) }))
}))
ratingDomainRouter.get('/ratings/users/:userId/history', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(RatingAccountContracts.history, req.query)
  sendContractData(res, RatingAccountContracts.history, await getRatingHistory({ userId: Number(req.params.userId), requestingUserId: Number(req.user!.userId), scope: query.scope, organizationId: query.organizationId == null ? undefined : Number(query.organizationId), track: query.track, query }))
}))

function contestRouteId(url: string): string | null {
  const match = /^\/contests\/([^/?]+)/.exec(url)
  return match?.[1] || null
}

function resolvedContestId(req: AuthRequest): number {
  return req.contestId ?? parseContestId(req.params.id)
}

// The rating router is mounted separately from the contest router.
ratingDomainRouter.use('/contests', authenticate)

ratingDomainRouter.use(async (req: AuthRequest, res, next) => {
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
    return res.status(404).json({ success: false, code: 'CONTEST_NOT_FOUND', message: '比赛不存在' })
  }

  req.contestId = identity.id
  next()
})

ratingDomainRouter.get('/contests/:id/rating-config', endpoint(async (req, res) => res.json({ success: true, data: await getContestRatingConfig(resolvedContestId(req), String(req.user!.userId)) })))
ratingDomainRouter.put('/contests/:id/rating-config', endpoint(async (req, res) => res.json({ success: true, data: await updateContestRatingConfig(resolvedContestId(req), String(req.user!.userId), req.body) })))
ratingDomainRouter.get('/contests/:id/rating-participation', endpoint(async (req, res) => sendContractData(res, ContestRatingContracts.participation, await getRatingParticipation(resolvedContestId(req), String(req.user!.userId)))))
ratingDomainRouter.put('/contests/:id/rating-participation', endpoint(async (req, res) => {
  const body = parseContractBody(ContestRatingContracts.updateParticipation, req.body)
  return sendContractData(res, ContestRatingContracts.updateParticipation, await updateRatingParticipation(resolvedContestId(req), String(req.user!.userId), body))
}))
ratingDomainRouter.get('/contests/:id/rating', endpoint(async (req, res) => sendContractData(res, ContestRatingContracts.detail, await getContestRating(resolvedContestId(req), String(req.user!.userId)))))
ratingDomainRouter.post('/contests/:id/finalize', endpoint(async (req, res) => {
  parseContractBody(ContestRatingContracts.finalize, req.body)
  return sendContractData(res, ContestRatingContracts.finalize, await finalizeContestRating(resolvedContestId(req), String(req.user!.userId)))
}))
ratingDomainRouter.post('/contests/:id/rating/rebuild', endpoint(async (req, res) => {
  parseContractBody(ContestRatingContracts.rebuild, req.body)
  return sendContractData(res, ContestRatingContracts.rebuild, await rebuildContestRating(resolvedContestId(req), String(req.user!.userId)))
}))
ratingDomainRouter.post('/contests/:id/problems/:contestProblemId/final-submission/:submissionId', endpoint(async (req, res) => res.json({ success: true, data: await setFinalSubmission(resolvedContestId(req), req.params.contestProblemId, Number(req.params.submissionId), String(req.user!.userId)) })))

ratingDomainRouter.patch('/contests/:id/rating-participants/:userId', endpoint(async (req, res) => {
  res.json({ success: true, data: await updateRatingParticipantDisposition(resolvedContestId(req), req.params.userId, String(req.user!.userId), req.body) })
}))
