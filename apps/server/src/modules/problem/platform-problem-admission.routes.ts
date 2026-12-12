import { Router } from 'express'
import { ProblemContracts } from '@oi-manager/contracts'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { PlatformAdmissionError, approvePlatformAdmission, createPlatformAdmission, getPlatformAdmission, listPlatformAdmissions, precheckPlatformAdmission, qualifyPlatformAdmission, reviewPlatformAdmission, submitPlatformAdmission, withdrawPlatformAdmission } from './platform-problem-admission.service'

export const platformProblemAdmissionRouter = Router()
function endpoint(handler: (req: AuthRequest, res: any) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: any) => {
    try { await handler(req, res) }
    catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof PlatformAdmissionError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message, ...(error.data !== undefined ? { data: error.data } : {}) })
      throw error
    }
  }, '平台题收录操作失败')
}
function id(req: AuthRequest) { return String(req.params.id || '') }

platformProblemAdmissionRouter.post('/platform-admissions', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.createPlatformAdmission, req.body)
  sendContractData(res, ProblemContracts.createPlatformAdmission, await createPlatformAdmission(req.user!, body), 201)
}))
platformProblemAdmissionRouter.get('/platform-admissions', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(ProblemContracts.listPlatformAdmissions, req.query)
  sendContractData(res, ProblemContracts.listPlatformAdmissions, await listPlatformAdmissions(req.user!, query))
}))
platformProblemAdmissionRouter.get('/platform-admissions/precheck', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(ProblemContracts.precheckPlatformAdmission, req.query)
  sendContractData(res, ProblemContracts.precheckPlatformAdmission, await precheckPlatformAdmission(req.user!, query.sourceProblemId))
}))
platformProblemAdmissionRouter.get('/platform-admissions/:id', authenticate, endpoint(async (req, res) => {
  sendContractData(res, ProblemContracts.getPlatformAdmission, await getPlatformAdmission(req.user!, id(req)))
}))
platformProblemAdmissionRouter.post('/platform-admissions/:id/submit', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.submitPlatformAdmission, req.body || {})
  sendContractData(res, ProblemContracts.submitPlatformAdmission, await submitPlatformAdmission(req.user!, id(req), body.expectedRevision, body))
}))
platformProblemAdmissionRouter.post('/platform-admissions/:id/withdraw', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.withdrawPlatformAdmission, req.body || {})
  sendContractData(res, ProblemContracts.withdrawPlatformAdmission, await withdrawPlatformAdmission(req.user!, id(req), body.expectedRevision))
}))
platformProblemAdmissionRouter.post('/platform-admissions/:id/review', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.reviewPlatformAdmission, req.body || {})
  sendContractData(res, ProblemContracts.reviewPlatformAdmission, await reviewPlatformAdmission(req.user!, id(req), body))
}))
platformProblemAdmissionRouter.post('/platform-admissions/:id/qualify', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.qualifyPlatformAdmission, req.body || {})
  sendContractData(res, ProblemContracts.qualifyPlatformAdmission, await qualifyPlatformAdmission(req.user!, id(req), body.expectedRevision))
}))
platformProblemAdmissionRouter.post('/platform-admissions/:id/approve', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(ProblemContracts.approvePlatformAdmission, req.body || {})
  sendContractData(res, ProblemContracts.approvePlatformAdmission, await approvePlatformAdmission(req.user!, id(req), body.expectedRevision))
}))
