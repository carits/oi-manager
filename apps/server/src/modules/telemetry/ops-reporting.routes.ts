import { Router } from 'express'
import type { Request, Response } from 'express'
import { OpsReportingContracts, OpsReportingInternalSchemas } from '@oi-manager/contracts'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, sendContractData } from '../../lib/api-contract'
import { authenticate, authorize, type AuthRequest } from '../../middleware/auth'
import {
  OpsReportingError,
  acknowledgeOpsReporting,
  bootstrapOpsReporting,
  getOpsReportingDesired,
  listOpsReportingTargets,
  rotateOpsReportingToken,
  secureCompareMachineToken,
  updateOpsReportingEndpoint,
} from './ops-reporting.service'

export const opsReportingRouter = Router()

function targetParams(req: AuthRequest) {
  return { environment: String(req.params.environment), nodeId: String(req.params.nodeId) }
}

function handleKnownError(error: unknown, res: Response) {
  if (!(error instanceof OpsReportingError)) return false
  res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
  return true
}

function parseInternal(schema: { safeParse: (input: unknown) => { success: boolean; data?: unknown } }, input: unknown, code: string, message: string) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const error = new OpsReportingError(422, code, message)
    throw error
  }
  return parsed.data
}

opsReportingRouter.get('/admin/ops-reporting-targets', authenticate, authorize('super_admin'), asyncHandler(async (_req, res) => {
  sendContractData(res, OpsReportingContracts.listTargets, await listOpsReportingTargets())
}))

opsReportingRouter.put('/admin/ops-reporting-targets/:environment/:nodeId', authenticate, authorize('super_admin'), asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(OpsReportingContracts.updateEndpoint, req.body)
    sendContractData(res, OpsReportingContracts.updateEndpoint, await updateOpsReportingEndpoint({
      ...targetParams(req), ...body, actorUserId: Number(req.user!.userId),
    }))
  } catch (error) { if (!handleKnownError(error, res)) throw error }
}))

opsReportingRouter.post('/admin/ops-reporting-targets/:environment/:nodeId/token', authenticate, authorize('super_admin'), asyncHandler(async (req: AuthRequest, res) => {
  try {
    const body = parseContractBody(OpsReportingContracts.rotateToken, req.body)
    sendContractData(res, OpsReportingContracts.rotateToken, await rotateOpsReportingToken({
      ...targetParams(req), ...body, actorUserId: Number(req.user!.userId),
    }))
  } catch (error) { if (!handleKnownError(error, res)) throw error }
}))

function internalRequest(req: Request, res: Response): boolean {
  const remote = String(req.socket?.remoteAddress || req.ip || '')
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
  if (!loopback || !secureCompareMachineToken(req.get('x-oi-ops-sync-token'))) {
    res.status(403).json({ success: false, code: 'OPS_REPORTING_INTERNAL_FORBIDDEN', message: '仅允许受控同步器访问' })
    return false
  }
  return true
}

opsReportingRouter.get('/internal/ops-reporting/desired', asyncHandler(async (req, res) => {
  if (!internalRequest(req, res)) return
  try {
    const input = parseInternal(OpsReportingInternalSchemas.identity, { environment: req.query.environment, nodeId: req.query.nodeId }, 'OPS_REPORTING_TARGET_INVALID', '环境或节点标识无效')
    res.json({ success: true, data: await getOpsReportingDesired(input) })
  } catch (error) { if (!handleKnownError(error, res)) throw error }
}))

opsReportingRouter.post('/internal/ops-reporting/ack', asyncHandler(async (req, res) => {
  if (!internalRequest(req, res)) return
  try {
    const body = parseInternal(OpsReportingInternalSchemas.ack, req.body, 'OPS_REPORTING_ACK_INVALID', '同步结果无效')
    res.json({ success: true, data: await acknowledgeOpsReporting(body) })
  } catch (error) { if (!handleKnownError(error, res)) throw error }
}))

opsReportingRouter.post('/internal/ops-reporting/bootstrap', asyncHandler(async (req, res) => {
  if (!internalRequest(req, res)) return
  try {
    const body = parseInternal(OpsReportingInternalSchemas.bootstrap, req.body, 'OPS_REPORTING_BOOTSTRAP_INVALID', '初始运维配置无效')
    res.status(201).json({ success: true, data: await bootstrapOpsReporting(body) })
  } catch (error) { if (!handleKnownError(error, res)) throw error }
}))
