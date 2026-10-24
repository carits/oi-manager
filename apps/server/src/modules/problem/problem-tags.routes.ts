import { Router } from 'express'
import { ProblemTagContracts } from '@oi-manager/contracts'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData } from '../../lib/api-contract'
import { createProblemTag, deprecateProblemTag, evaluateProblemTag, listProblemTagReviewQueue, mergeProblemTag, listProblemTagEvaluations, listProblemTags, listProblemTagsForProblem, listProblemTagTaxonomies, proposeProblemTag, updateProblemTag, updateProblemTagAssignment, ProblemTagError } from './problem-tags.service'

export const problemTagRouter = Router()
export const problemTagProblemRouter = Router()
function integer(value: unknown, name: string) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new ProblemTagError(400, 'INVALID_INPUT', name + '无效')
  return parsed
}
function handle(error: unknown, res: any) {
  if (error instanceof ProblemTagError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  throw error
}
problemTagRouter.get('/taxonomies', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.listTaxonomies, await listProblemTagTaxonomies(req.user!)) } catch (error) { handle(error, res) } }))
problemTagRouter.get('/review-queue', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.reviewQueue, await listProblemTagReviewQueue(req.user!, parseContractQuery(ProblemTagContracts.reviewQueue, req.query))) } catch (error) { handle(error, res) } }))
problemTagRouter.get('/', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.listTags, await listProblemTags(req.user!, parseContractQuery(ProblemTagContracts.listTags, req.query))) } catch (error) { handle(error, res) } }))
problemTagRouter.post('/', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.createTag, await createProblemTag(req.user!, parseContractBody(ProblemTagContracts.createTag, req.body)), 201) } catch (error) { handle(error, res) } }))
problemTagRouter.post('/:id/deprecate', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.deprecateTag, await deprecateProblemTag(req.user!, integer(req.params.id, '标签'), parseContractBody(ProblemTagContracts.deprecateTag, req.body))) } catch (error) { handle(error, res) } }))
problemTagRouter.post('/:id/merge', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.mergeTag, await mergeProblemTag(req.user!, integer(req.params.id, '标签'), parseContractBody(ProblemTagContracts.mergeTag, req.body))) } catch (error) { handle(error, res) } }))
problemTagRouter.patch('/:id', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.updateTag, await updateProblemTag(req.user!, integer(req.params.id, '标签'), parseContractBody(ProblemTagContracts.updateTag, req.body))) } catch (error) { handle(error, res) } }))
problemTagProblemRouter.get('/:id/tags', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.listProblemTags, await listProblemTagsForProblem(req.user!, integer(req.params.id, '题目'))) } catch (error) { handle(error, res) } }))
problemTagProblemRouter.post('/:id/tags/proposals', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.propose, await proposeProblemTag(req.user!, integer(req.params.id, '题目'), parseContractBody(ProblemTagContracts.propose, req.body)), 201) } catch (error) { handle(error, res) } }))
problemTagProblemRouter.patch('/:id/tags/:assignmentId', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.updateAssignment, await updateProblemTagAssignment(req.user!, integer(req.params.id, '题目'), integer(req.params.assignmentId, '标签关联'), parseContractBody(ProblemTagContracts.updateAssignment, req.body))) } catch (error) { handle(error, res) } }))
problemTagProblemRouter.post('/:id/tags/:assignmentId/evaluate', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.evaluate, await evaluateProblemTag(req.user!, integer(req.params.id, '题目'), integer(req.params.assignmentId, '标签关联'), parseContractBody(ProblemTagContracts.evaluate, req.body))) } catch (error) { handle(error, res) } }))
problemTagProblemRouter.get('/:id/tags/evaluations', authenticate, asyncHandler(async (req, res) => { try { sendContractData(res, ProblemTagContracts.listEvaluations, await listProblemTagEvaluations(req.user!, integer(req.params.id, '题目'))) } catch (error) { handle(error, res) } }))
