import { Router } from 'express'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import {
  ProblemContributorAccessError,
  getProblemJudgeProgramCapabilities,
} from './problem-contributor-access'

export const problemContributorRouter = Router()

function sendError(error: unknown, res: any) {
  if (error instanceof ProblemContributorAccessError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  throw error
}

problemContributorRouter.get('/:id/judge-program-capabilities', authenticate, asyncHandler(async (req, res) => {
  try { return res.json({ success: true, data: await getProblemJudgeProgramCapabilities(req.user!, req.params.id) }) }
  catch (error) { return sendError(error, res) }
}))

