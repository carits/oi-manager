import { Router } from 'express'
import { ProblemSelectionContracts } from '@oi-manager/contracts'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { ApiContractError, parseContractBody, sendContractData } from '../../lib/api-contract'
import { resolveProblemSelection } from './problem-selection.service'
import { getProblemReadinessBatch } from './problem-readiness.service'

export const problemSelectionRouter = Router()

problemSelectionRouter.post('/problem-selection/resolve', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  let body
  try {
    body = parseContractBody(ProblemSelectionContracts.resolve, req.body)
  } catch (error) {
    if (error instanceof ApiContractError && error.statusCode === 422) {
      return res.status(422).json({ success: false, code: 'INVALID_PROBLEM_SELECTION', message: '题号解析请求不合法', details: error.issues })
    }
    throw error
  }
  return sendContractData(res, ProblemSelectionContracts.resolve, await resolveProblemSelection(req.user!, body))
}, '解析题号失败'))

problemSelectionRouter.post('/problem-selection/readiness', authenticate, asyncHandler(async (req: AuthRequest, res) => {
  let body
  try {
    body = parseContractBody(ProblemSelectionContracts.readiness, req.body)
  } catch (error) {
    if (error instanceof ApiContractError && error.statusCode === 422) {
      return res.status(422).json({ success: false, code: 'INVALID_PROBLEM_SELECTION', message: '题目就绪检查请求不合法', details: error.issues })
    }
    throw error
  }
  const items = await getProblemReadinessBatch(req.user!, body.problemIds)
  return sendContractData(res, ProblemSelectionContracts.readiness, { items })
}, '检查题目就绪状态失败'))
