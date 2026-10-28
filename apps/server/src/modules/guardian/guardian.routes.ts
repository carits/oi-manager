import { Router, type Response } from 'express'
import { GuardianContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { GuardianApplicationError, decideGuardianLink, getGuardianOverview, listGuardianLinks, listOrganizationGuardianLinks, requestGuardianLink } from './guardian.service'

export const guardianRouter = Router()
function id(value: string) { if (!/^\d+$/.test(value)) throw new GuardianApplicationError(400, 'GUARDIAN_ID_INVALID', '编号无效'); return Number(value) }
function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    try { await handler(req, res) }
    catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof GuardianApplicationError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      throw error
    }
  }, '监护关系操作失败')
}

guardianRouter.get('/links', authenticate, endpoint(async (req, res) => {
  parseContractQuery(GuardianContracts.links, req.query)
  sendContractData(res, GuardianContracts.links, await listGuardianLinks(req.user!.userId))
}))
guardianRouter.get('/organization-links', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(GuardianContracts.managerLinks, req.query)
  sendContractData(res, GuardianContracts.managerLinks, await listOrganizationGuardianLinks(req.user!.userId, query.organizationId))
}))
guardianRouter.post('/links', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(GuardianContracts.request, req.body || {})
  sendContractData(res, GuardianContracts.request, await requestGuardianLink(req.user!.userId, body), 201)
}))
guardianRouter.patch('/links/:id', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(GuardianContracts.decide, req.body || {})
  sendContractData(res, GuardianContracts.decide, await decideGuardianLink(req.user!.userId, id(req.params.id), body))
}))
guardianRouter.get('/links/:id/overview', authenticate, endpoint(async (req, res) => {
  parseContractQuery(GuardianContracts.overview, req.query)
  sendContractData(res, GuardianContracts.overview, await getGuardianOverview(req.user!.userId, id(req.params.id)))
}))
