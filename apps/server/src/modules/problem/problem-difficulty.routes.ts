import { Router } from 'express'
import { ProblemDifficultyContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, sendContractData } from '../../lib/api-contract'
import { ProblemDifficultyError, readDifficultyStandard, readProblemDifficulty, evaluateProblemDifficulty, listDifficultyEvaluations, publishDifficultyStandard } from './problem-difficulty.service'
export const problemDifficultyRouter = Router()
export const problemDifficultyProblemRouter = Router()
function id(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new ProblemDifficultyError(400, 'INVALID_INPUT', '题目编号无效')
  return Number(value)
}
function handle(error: unknown, res: import('express').Response) {
  if (error instanceof ProblemDifficultyError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  if (typeof error === 'object' && error !== null && 'code' in error && ['P2002', 'P2025'].includes(String(error.code))) return res.status(409).json({ success: false, code: 'DIFFICULTY_CONFLICT', message: '评定已更新，请保留输入并核对原记录' })
  throw error
}
problemDifficultyRouter.get('/standard', authenticate, asyncHandler(async (_req, res) => { try { sendContractData(res, ProblemDifficultyContracts.standard, await readDifficultyStandard()) } catch (error) { handle(error, res) } }))
problemDifficultyRouter.post('/standard/publish', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemDifficultyContracts.publish, await publishDifficultyStandard(req.user!, parseContractBody(ProblemDifficultyContracts.publish, req.body))) } catch (error) { handle(error, res) } }))
problemDifficultyProblemRouter.get('/:id/difficulty', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemDifficultyContracts.read, await readProblemDifficulty(req.user!, id(req.params.id))) } catch (error) { handle(error, res) } }))
problemDifficultyProblemRouter.get('/:id/difficulty/evaluations', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemDifficultyContracts.history, await listDifficultyEvaluations(req.user!, id(req.params.id))) } catch (error) { handle(error, res) } }))
problemDifficultyProblemRouter.post('/:id/difficulty/evaluations', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemDifficultyContracts.evaluate, await evaluateProblemDifficulty(req.user!, id(req.params.id), parseContractBody(ProblemDifficultyContracts.evaluate, req.body))) } catch (error) { handle(error, res) } }))
