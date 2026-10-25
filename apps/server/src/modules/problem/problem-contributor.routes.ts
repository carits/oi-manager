import { Router } from 'express'
import { ProblemContributorContracts } from '@oi-manager/contracts'
import { parseContractQuery, sendContractData } from '../../lib/api-contract'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import {
  ProblemContributorAccessError,
  createProblemContributorGrant,
  getProblemJudgeProgramCapabilities,
  decideProblemJudgeProgramReview,
  listMyProblemContributorGrants,
  findProblemContributorTarget,
  listProblemContributorGrants,
  requireProblemCapability,
  listProblemContributorGrantAuditLogs,
  listProblemJudgeProgramReviews,
  revokeProblemContributorGrant,
  submitProblemJudgeProgramReview,
  updateProblemContributorGrant,
} from './problem-contributor-access'

export const problemContributorRouter = Router()

function integer(value: unknown, name: string) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new ProblemContributorAccessError(400, 'INVALID_INPUT', name + '无效')
  return parsed
}

function sendError(error: unknown, res: any) {
  if (error instanceof ProblemContributorAccessError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  throw error
}

problemContributorRouter.get('/contributor-grants/mine', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await listMyProblemContributorGrants(req.user!) }) }
  catch (error) { return sendError(error, res) }
}))

problemContributorRouter.get('/:id/contributor-grants/target', authenticate, asyncHandler(async (req, res) => {
  try {
    const input = parseContractQuery(ProblemContributorContracts.target, req.query)
    const target = await findProblemContributorTarget(req.user!, req.params.id, input.username)
    return sendContractData(res, ProblemContributorContracts.target, target)
  } catch (error) { return sendError(error, res) }
}))
problemContributorRouter.get('/:id/contributor-grants', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await listProblemContributorGrants(req.user!, req.params.id) }) }
  catch (error) { return sendError(error, res) }
}))

problemContributorRouter.get('/:id/contributor-grants/audit-logs', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await listProblemContributorGrantAuditLogs(req.user!, req.params.id) }) }
  catch (error) { return sendError(error, res) }
}))

problemContributorRouter.post('/:id/contributor-grants', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = req.body || {}
    if (!['data_contributor', 'asset_contributor'].includes(body.preset)) throw new ProblemContributorAccessError(422, 'GRANT_PRESET_INVALID', '授权预设无效')
    const data = await createProblemContributorGrant({
      user: req.user!, problemId: req.params.id, targetUserId: integer(body.targetUserId, '目标用户'),
      preset: body.preset, attributionOrganizationId: body.attributionOrganizationId == null ? null : integer(body.attributionOrganizationId, '归因组织'),
      expiresAt: body.expiresAt ?? null, note: body.note ?? null,
    })
    return res.status(201).json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))

problemContributorRouter.patch('/:id/contributor-grants/:grantId', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = req.body || {}
    if (body.preset !== undefined && !['data_contributor', 'asset_contributor'].includes(body.preset)) throw new ProblemContributorAccessError(422, 'GRANT_PRESET_INVALID', '授权预设无效')
    const data = await updateProblemContributorGrant({
      user: req.user!, problemId: req.params.id, grantId: integer(req.params.grantId, '授权'), revision: integer(body.revision, '授权版本'),
      preset: body.preset, expiresAt: body.expiresAt, note: body.note,
    })
    return res.json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))

problemContributorRouter.post('/:id/contributor-grants/:grantId/revoke', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = req.body || {}
    const data = await revokeProblemContributorGrant(req.user!, req.params.id, integer(req.params.grantId, '授权'), integer(body.revision, '授权版本'), String(body.reason || ''))
    return res.json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))

problemContributorRouter.get('/:id/judge-program-capabilities', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await getProblemJudgeProgramCapabilities(req.user!, req.params.id) }) }
  catch (error) { return sendError(error, res) }
}))

problemContributorRouter.get('/:id/judge-program-reviews', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await listProblemJudgeProgramReviews(req.user!, req.params.id) }) }
  catch (error) { return sendError(error, res) }
}))

problemContributorRouter.post('/:id/judge-programs/:programId/versions/:versionId/review', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await submitProblemJudgeProgramReview(req.user!, req.params.id, req.params.programId, req.params.versionId)
    return res.status(201).json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))

problemContributorRouter.post('/:id/judge-program-reviews/:reviewId/approve', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await decideProblemJudgeProgramReview(req.user!, req.params.id, integer(req.params.reviewId, '审核'), 'approved', String(req.body?.note || ''))
    return res.json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))

problemContributorRouter.post('/:id/judge-program-reviews/:reviewId/reject', authenticate, asyncHandler(async (req, res) => {
  try {
    const data = await decideProblemJudgeProgramReview(req.user!, req.params.id, integer(req.params.reviewId, '审核'), 'rejected', String(req.body?.note || ''))
    return res.json({ success: true, data })
  } catch (error) { return sendError(error, res) }
}))
