import { Router, type Response } from 'express'
import { AuthSecurityError, clientNetwork, enforceAuthRate } from '../auth/auth-security.service'
import { OrganizationContracts } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import {
  batchApproveJoinApplications,
  cancelJoinApplication,
  createJoinApplication,
  createOrganizationInvitation,
  decideJoinApplication,
  getJoinApplication,
  JoinActor,
  listJoinApplications,
  listMyOrganizations,
  listOrganizationDirectory,
  listOrganizationInvitations,
  OrganizationJoinError,
  respondToInvitation,
  revokeOrganizationInvitation,
  updateJoinPolicy,
} from './organization-join.service'

import {
  createRegistrationInvitations, listRegistrationInvitations, redeemRegistrationInvitation,
  revokeRegistrationInvitation, OrganizationRegistrationError,
} from './organization-registration.service'

export const organizationJoinRouter = Router()

function actor(req: AuthRequest): JoinActor {
  return {
    userId: req.user!.userId, accountRole: req.user!.accountRole, organizationId: req.user!.organizationId,
    organizationMembershipId: req.user!.organizationMembershipId,
  }
}

function numericParam(value: string, name: string) {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new OrganizationJoinError(400, name + '无效', 'INVALID_NUMERIC_ID')
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed > 2147483647) {
    throw new OrganizationJoinError(400, name + '无效', 'INVALID_NUMERIC_ID')
  }
  return parsed
}

function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    try { await handler(req, res) }
    catch (cause) {
      if (sendContractError(cause, res)) return
      if (cause instanceof AuthSecurityError) return res.status(cause.statusCode).json({ success: false, code: cause.code, message: cause.message })
      if (cause instanceof OrganizationRegistrationError) return res.status(cause.statusCode).json({ success: false, code: cause.code, message: cause.message })
      if (cause instanceof OrganizationJoinError) return res.status(cause.statusCode).json({ success: false, code: cause.code, message: cause.message })
      throw cause
    }
  }, '组织加入操作失败')
}

organizationJoinRouter.get('/organizations', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(OrganizationContracts.directory, req.query)
  sendContractData(res, OrganizationContracts.directory, await listOrganizationDirectory(actor(req), query))
}))
organizationJoinRouter.get('/me/organizations', authenticate, endpoint(async (req, res) => {
  sendContractData(res, OrganizationContracts.mine, await listMyOrganizations(actor(req)))
}))
organizationJoinRouter.get('/me/organization-join-applications', authenticate, endpoint(async (req, res) => {
  const data = await listMyOrganizations(actor(req)); res.json({ success: true, data: data.applications })
}))
organizationJoinRouter.post('/organization-join-applications', authenticate, endpoint(async (req, res) => {
  sendContractData(res, OrganizationContracts.createJoinApplication, await createJoinApplication(actor(req), parseContractBody(OrganizationContracts.createJoinApplication, req.body)), 201)
}))
organizationJoinRouter.post('/organization-join-applications/:id/cancel', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.cancelJoinApplication, req.body || {})
  await cancelJoinApplication(actor(req), numericParam(req.params.id, '申请编号'))
  sendContractData(res, OrganizationContracts.cancelJoinApplication, { cancelled: true })
}))

organizationJoinRouter.get('/organizations/:organizationId/join-applications', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(OrganizationContracts.managedJoinApplications, req.query)
  sendContractData(res, OrganizationContracts.managedJoinApplications, await listJoinApplications(actor(req), numericParam(req.params.organizationId, '组织编号'), query))
}))
organizationJoinRouter.post('/organizations/:organizationId/join-applications/batch-approve', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.batchApproveJoinApplications, req.body || {})
  sendContractData(res, OrganizationContracts.batchApproveJoinApplications,
    await batchApproveJoinApplications(actor(req), numericParam(req.params.organizationId, '组织编号'), body.applicationIds))
}))

organizationJoinRouter.get('/organizations/:organizationId/join-applications/:id', authenticate, endpoint(async (req, res) => {
  res.json({ success: true, data: await getJoinApplication(actor(req), numericParam(req.params.organizationId, '组织编号'), numericParam(req.params.id, '申请编号')) })
}))
organizationJoinRouter.post('/organizations/:organizationId/join-applications/:id/approve', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.decideJoinApplication, req.body || {})
  sendContractData(res, OrganizationContracts.decideJoinApplication, await decideJoinApplication(actor(req), numericParam(req.params.organizationId, '组织编号'), numericParam(req.params.id, '申请编号'), 'approve', body))
}))
organizationJoinRouter.post('/organizations/:organizationId/join-applications/:id/reject', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.decideJoinApplication, req.body || {})
  sendContractData(res, OrganizationContracts.decideJoinApplication, await decideJoinApplication(actor(req), numericParam(req.params.organizationId, '组织编号'), numericParam(req.params.id, '申请编号'), 'reject', body))
}))

organizationJoinRouter.get('/organizations/:organizationId/invitations', authenticate, endpoint(async (req, res) => {
  const query = parseContractQuery(OrganizationContracts.managedInvitations, req.query)
  sendContractData(res, OrganizationContracts.managedInvitations, await listOrganizationInvitations(actor(req), numericParam(req.params.organizationId, '组织编号'), query))
}))
organizationJoinRouter.post('/organizations/:organizationId/invitations', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.createManagedInvitation, req.body || {})
  sendContractData(res, OrganizationContracts.createManagedInvitation, await createOrganizationInvitation(actor(req), numericParam(req.params.organizationId, '组织编号'), body), 201)
}))
organizationJoinRouter.post('/organizations/:organizationId/invitations/:id/revoke', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.revokeManagedInvitation, req.body || {})
  await revokeOrganizationInvitation(actor(req), numericParam(req.params.organizationId, '组织编号'), numericParam(req.params.id, '邀请编号'))
  sendContractData(res, OrganizationContracts.revokeManagedInvitation, { revoked: true })
}))
organizationJoinRouter.post('/organization-invitations/:id/accept', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.respondInvitation, req.body || {})
  sendContractData(res, OrganizationContracts.respondInvitation, await respondToInvitation(actor(req), numericParam(req.params.id, '邀请编号'), 'accept'))
}))
organizationJoinRouter.post('/organization-invitations/:id/decline', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.respondInvitation, req.body || {})
  sendContractData(res, OrganizationContracts.respondInvitation, await respondToInvitation(actor(req), numericParam(req.params.id, '邀请编号'), 'decline'))
}))
organizationJoinRouter.post('/organizations/:organizationId/registration-invitations', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.createRegistrationInvitations, req.body || {})
  const organizationId = numericParam(req.params.organizationId, '组织编号')
  sendContractData(res, OrganizationContracts.createRegistrationInvitations,
    await createRegistrationInvitations(actor(req), organizationId, body), 201)
}))
organizationJoinRouter.get('/organizations/:organizationId/registration-invitations', authenticate, endpoint(async (req, res) => {
  const organizationId = numericParam(req.params.organizationId, '组织编号')
  sendContractData(res, OrganizationContracts.listRegistrationInvitations,
    await listRegistrationInvitations(actor(req), organizationId))
}))
organizationJoinRouter.post('/organizations/:organizationId/registration-invitations/:id/revoke', authenticate, endpoint(async (req, res) => {
  parseContractBody(OrganizationContracts.revokeRegistrationInvitation, req.body || {})
  const organizationId = numericParam(req.params.organizationId, '组织编号')
  sendContractData(res, OrganizationContracts.revokeRegistrationInvitation,
    await revokeRegistrationInvitation(actor(req), organizationId, numericParam(req.params.id, '邀请码编号')))
}))
organizationJoinRouter.post('/organization-entries/:slug/redeem-invitation', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.redeemRegistrationInvitation, req.body || {})
  await enforceAuthRate('invitation-redeem-account', String(req.user!.userId), 30, 60 * 60_000)
  await enforceAuthRate('invitation-redeem-network', clientNetwork(req), 200, 60 * 60_000)
  sendContractData(res, OrganizationContracts.redeemRegistrationInvitation,
    await redeemRegistrationInvitation(actor(req), req.params.slug, body.invitationCode))
}))

organizationJoinRouter.patch('/organizations/:organizationId/join-policy', authenticate, endpoint(async (req, res) => {
  const body = parseContractBody(OrganizationContracts.updateJoinPolicy, req.body || {})
  sendContractData(res, OrganizationContracts.updateJoinPolicy, await updateJoinPolicy(actor(req), numericParam(req.params.organizationId, '组织编号'), body.joinPolicy))
}))
