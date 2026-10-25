import { Router, type Response } from 'express'
import { ContextualLearningTagContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, sendContractData } from '../../lib/api-contract'
import { ContextualLearningTagError } from './contextual-learning-tags.access'
import { setContextTeachingTag, listContextualLearningTagHistory, proposeContextualLearningTag, readContextualLearningTags, reviewContextualLearningTag } from './contextual-learning-tags.service'

export const contextualLearningTagRouter = Router()
function handle(error: unknown, res: Response) {
  if (error instanceof ContextualLearningTagError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  throw error
}
contextualLearningTagRouter.post('/teaching-settings', authenticate, asyncHandler(async (req, res) => {
  try { sendContractData(res, ContextualLearningTagContracts.teachingSetting, await setContextTeachingTag(req.user!, parseContractBody(ContextualLearningTagContracts.teachingSetting, req.body))) }
  catch (error) { handle(error, res) }
}))
contextualLearningTagRouter.post('/read', authenticate, asyncHandler(async (req, res) => {
  try { const input = parseContractBody(ContextualLearningTagContracts.read, req.body); sendContractData(res, ContextualLearningTagContracts.read, await readContextualLearningTags(req.user!, input.scope)) } catch (error) { handle(error, res) }
}))
contextualLearningTagRouter.post('/proposals', authenticate, asyncHandler(async (req, res) => {
  try { sendContractData(res, ContextualLearningTagContracts.propose, await proposeContextualLearningTag(req.user!, parseContractBody(ContextualLearningTagContracts.propose, req.body)), 201) } catch (error) { handle(error, res) }
}))
contextualLearningTagRouter.post('/reviews', authenticate, asyncHandler(async (req, res) => {
  try { sendContractData(res, ContextualLearningTagContracts.review, await reviewContextualLearningTag(req.user!, parseContractBody(ContextualLearningTagContracts.review, req.body))) } catch (error) { handle(error, res) }
}))
contextualLearningTagRouter.post('/history', authenticate, asyncHandler(async (req, res) => {
  try { const input = parseContractBody(ContextualLearningTagContracts.history, req.body); sendContractData(res, ContextualLearningTagContracts.history, await listContextualLearningTagHistory(req.user!, input.scope)) } catch (error) { handle(error, res) }
}))
