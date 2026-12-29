import { Router, type Response } from 'express'
import { ProblemTransferBatchContracts as contracts } from '@oi-manager/contracts'
import { authenticate, type AuthRequest } from '../../middleware/auth'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'
import { asyncHandler } from '../../lib/asyncHandler'
import { TransferError } from './problem-transfer-manifest'
import { listGrantInbox, batchDetail, createBatch, listBatches, updateBatch } from './problem-transfer-batch.service'

export const problemTransferBatchRouter = Router()
problemTransferBatchRouter.use(authenticate)
function endpoint(handler: (req: AuthRequest, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req: AuthRequest, res: Response) => {
    if (process.env.OI_PROBLEM_TRANSFERS_ENABLED !== '1')
      return res.status(404).json({ success: false, code: 'BATCH_DISABLED', message: '批量转移尚未开放' })
    // 保留历史查询、取消与撤销。平台收录走独立审核服务。
    if (req.method === 'POST' && !/\/(cancel|revoke)$/.test(req.route.path)) {
      return res.status(410).json({ success: false, code: 'TRANSFER_RETIRED', message: '题目转移已停止，请在活动内直接选题' })
    }
    try {
      await handler(req, res)
    } catch (error) {
      if (sendContractError(error, res)) return
      if (error instanceof TransferError)
        return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message })
      throw error
    }
  }, '批量操作暂时不可用')
}
problemTransferBatchRouter.get(
  '/grant-inbox',
  endpoint(async (req, res) => {
    const { page, pageSize } = parseContractQuery(contracts.grantInbox, req.query)
    sendContractData(res, contracts.grantInbox, await listGrantInbox(req.user!, page, pageSize))
  }),
)
problemTransferBatchRouter.post(
  '/',
  endpoint(async (req, res) => {
    const data = await createBatch(req.user!, parseContractBody(contracts.create, req.body))
    sendContractData(res, contracts.create, data, 201)
  }),
)
problemTransferBatchRouter.get(
  '/',
  endpoint(async (req, res) => {
    const q = parseContractQuery(contracts.list, req.query)
    sendContractData(res, contracts.list, await listBatches(req.user!, q.page, q.pageSize))
  }),
)
problemTransferBatchRouter.get(
  '/:id',
  endpoint(async (req, res) => {
    const q = parseContractQuery(contracts.get, req.query)
    sendContractData(res, contracts.get, await batchDetail(req.user!, String(req.params.id), q.page, q.pageSize))
  }),
)
function batchAction(action: 'confirm' | 'retry' | 'cancel') {
  return endpoint(async (req, res) => {
    const body = parseContractBody(contracts.act, req.body)
    sendContractData(res, contracts.act, await updateBatch(req.user!, String(req.params.id), action, body.expectedRevision))
  })
}
problemTransferBatchRouter.post('/:id/confirm', batchAction('confirm'))
problemTransferBatchRouter.post('/:id/retry', batchAction('retry'))
problemTransferBatchRouter.post('/:id/cancel', batchAction('cancel'))
