import { Router } from 'express'
import { authenticate } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import {
  createSolutionProfile,
  ProblemQualityError,
  getProblemQuality,
  getQualityJob,
  getSlotQuality,
  listSolutionProfiles,
  listReferenceSubmissions,
  listProblemQualityAssessments,
  listQualityJobs,
  requestQualityEvaluation,
  runAutomatedProblemQualityAssessment,
  submitExpertProblemQualityReview,
  updateSolutionProfile,
} from './problem.quality.service'
import { ProblemQualityContracts } from '@oi-manager/contracts'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'

export const problemQualityRouter = Router()

function sendQualityError(error: unknown, res: any) {
  if (sendContractError(error, res)) return res
  if (!(error instanceof ProblemQualityError)) throw error
  return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
}

problemQualityRouter.get('/:id/quality', authenticate, asyncHandler(async (req, res) => {
  try { sendContractData(res, ProblemQualityContracts.dashboard, await getProblemQuality(req.user!, Number(req.params.id))) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/test-set-slots/:slot/quality', authenticate, asyncHandler(async (req, res) => {
  const slot = String(req.params.slot || '').toUpperCase()
  if (slot !== 'STABLE' && slot !== 'EVOLVING') return res.status(422).json({ success: false, code: 'TEST_SET_SLOT_INVALID', message: '数据槽必须是 Stable 或 Evolving' })
  try { res.json({ success: true, data: await getSlotQuality(req.user!, Number(req.params.id), slot) }) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.post('/:id/quality-evaluation-jobs', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemQualityContracts.requestEvaluation, req.body)
    sendContractData(res, ProblemQualityContracts.requestEvaluation, await requestQualityEvaluation(req.user!, Number(req.params.id), body), 202)
  }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/quality-evaluation-jobs', authenticate, asyncHandler(async (req, res) => {
  try { res.json({ success: true, data: await listQualityJobs(req.user!, Number(req.params.id)) }) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/quality-evaluation-jobs/:jobId', authenticate, asyncHandler(async (req, res) => {
  try { sendContractData(res, ProblemQualityContracts.evaluation, await getQualityJob(req.user!, Number(req.params.id), Number(req.params.jobId))) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/reference-submissions', authenticate, asyncHandler(async (req, res) => {
  try {
    const query = parseContractQuery(ProblemQualityContracts.referenceSubmissions, req.query)
    sendContractData(res, ProblemQualityContracts.referenceSubmissions, await listReferenceSubmissions(req.user!, Number(req.params.id), query.page, query.q))
  } catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/solution-profiles', authenticate, asyncHandler(async (req, res) => {
  try { res.json({ success: true, data: await listSolutionProfiles(req.user!, Number(req.params.id)) }) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.post('/:id/solution-profiles', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemQualityContracts.createSolutionProfile, req.body)
    sendContractData(res, ProblemQualityContracts.createSolutionProfile, await createSolutionProfile(req.user!, Number(req.params.id), body), 201)
  }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.patch('/:id/solution-profiles/:profileId', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemQualityContracts.updateSolutionProfile, req.body)
    sendContractData(res, ProblemQualityContracts.updateSolutionProfile, await updateSolutionProfile(req.user!, Number(req.params.id), req.params.profileId, body))
  }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.get('/:id/problem-quality-assessments', authenticate, asyncHandler(async (req, res) => {
  try { res.json({ success: true, data: await listProblemQualityAssessments(req.user!, Number(req.params.id)) }) }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.post('/:id/problem-quality-assessments/automated', authenticate, asyncHandler(async (req, res) => {
  try {
    parseContractBody(ProblemQualityContracts.runAutomated, req.body || {})
    sendContractData(res, ProblemQualityContracts.runAutomated, await runAutomatedProblemQualityAssessment(req.user!, Number(req.params.id)))
  }
  catch (error) { return sendQualityError(error, res) }
}))

problemQualityRouter.post('/:id/problem-quality-assessments/:assessmentId/expert-review', authenticate, asyncHandler(async (req, res) => {
  try {
    const body = parseContractBody(ProblemQualityContracts.submitExpert, req.body)
    sendContractData(res, ProblemQualityContracts.submitExpert, await submitExpertProblemQualityReview(req.user!, Number(req.params.id), req.params.assessmentId, body))
  }
  catch (error) { return sendQualityError(error, res) }
}))
