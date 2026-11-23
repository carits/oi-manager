import { Router } from 'express'
import { ProblemContributorContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import {
  ProblemContributorAccessError,
  getProblemJudgeProgramCapabilities,
  decideProblemJudgeProgramReview,
  requireProblemCapability,
  listProblemJudgeProgramReviews,
  submitProblemJudgeProgramReview,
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
