import { Router, type Response } from 'express'
import { ProblemTransferContracts as C } from '@oi-manager/contracts'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { asyncHandler } from '../../lib/asyncHandler'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { actOnTransfer, createTransfer, listTransfers, previewTransfer, transferDetail } from './problem-transfer.service'
import { decideExportGrant, requestExportGrant, listExportGrants } from './problem-transfer-grants'
import { TransferError } from './problem-transfer-manifest'
import { TransferDependencyError } from './problem-transfer-guards'

export const problemTransferRouter = Router()
function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    // 保留历史查询、取消与撤销。平台收录走独立审核服务。
    if (req.method === 'POST' && !/\/(cancel|revoke)$/.test(req.route.path)) {
      return res.status(410).json({ success: false, code: 'TRANSFER_RETIRED', message: '题目转移已停止，请在活动内直接选题' })
    }
    try {
      await handler(req, res)
    } catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof TransferError || error instanceof TransferDependencyError)
        return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      throw error
    }
  }, '题库转移操作失败')
}
const id = (req: AuthRequest) => String(req.params.id)
problemTransferRouter.post(
  '/problem-transfers/preview',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(res, C.preview, await previewTransfer(req.user!, parseContractBody(C.preview, req.body)))
  }),
)
problemTransferRouter.post(
  '/problem-transfers',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(res, C.create, await createTransfer(req.user!, parseContractBody(C.create, req.body)), 201)
  }),
)
problemTransferRouter.get(
  '/problem-transfers',
  authenticate,
  endpoint(async (req, res) => {
    const q = parseContractQuery(C.list, req.query)
    sendContractData(res, C.list, await listTransfers(req.user!, q.page, q.pageSize, q.queue))
  }),
)
problemTransferRouter.get(
  '/problem-transfers/by-request/:id',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(res, C.get, await transferDetail(req.user!, id(req), true))
  }),
)
problemTransferRouter.get(
  '/problem-transfers/:id',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(res, C.get, await transferDetail(req.user!, id(req)))
  }),
)
problemTransferRouter.post(
  '/problem-transfers/:id/accept',
  authenticate,
  endpoint(async (req, res) => {
    const body = parseContractBody(C.act, req.body)
    sendContractData(res, C.act, await actOnTransfer(req.user!, id(req), 'accept', body.expectedRevision))
  }),
)
problemTransferRouter.post(
  '/problem-transfers/:id/approve',
  authenticate,
  endpoint(async (req, res) => {
    const body = parseContractBody(C.act, req.body)
    sendContractData(res, C.act, await actOnTransfer(req.user!, id(req), 'approve', body.expectedRevision))
  }),
)
problemTransferRouter.post(
  '/problem-transfers/:id/retry',
  authenticate,
  endpoint(async (req, res) => {
    const body = parseContractBody(C.act, req.body)
    sendContractData(res, C.act, await actOnTransfer(req.user!, id(req), 'retry', body.expectedRevision))
  }),
)
problemTransferRouter.post(
  '/problem-transfers/:id/cancel',
  authenticate,
  endpoint(async (req, res) => {
    const body = parseContractBody(C.act, req.body)
    sendContractData(res, C.act, await actOnTransfer(req.user!, id(req), 'cancel', body.expectedRevision))
  }),
)
problemTransferRouter.post(
  '/problem-transfers/:id/commit',
  authenticate,
  endpoint(async (req, res) => {
    const body = parseContractBody(C.act, req.body)
    sendContractData(res, C.act, await actOnTransfer(req.user!, id(req), 'commit', body.expectedRevision))
  }),
)
problemTransferRouter.get(
  '/problems/:id/export-grants',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(res, C.grants, await listExportGrants(req.user!, Number(id(req))))
  }),
)
problemTransferRouter.post(
  '/problems/:id/export-grants',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(
      res,
      C.grant,
      await requestExportGrant(req.user!, Number(id(req)), parseContractBody(C.grant, req.body)),
      201,
    )
  }),
)
problemTransferRouter.post(
  '/problems/:id/export-grants/:grantId/review',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(
      res,
      C.reviewGrant,
      await decideExportGrant(req.user!, Number(id(req)), String(req.params.grantId), 'review'),
    )
  }),
)
problemTransferRouter.post(
  '/problems/:id/export-grants/:grantId/revoke',
  authenticate,
  endpoint(async (req, res) => {
    sendContractData(
      res,
      C.revokeGrant,
      await decideExportGrant(req.user!, Number(id(req)), String(req.params.grantId), 'revoke'),
    )
  }),
)
