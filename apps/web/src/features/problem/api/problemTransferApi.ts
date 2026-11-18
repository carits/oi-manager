import {
  ProblemTransferContracts,
  ProblemTransferBatchContracts,
  type TransferBatchInput,
  type EndpointBody,
  type ProblemTransferAction,
  type ProblemTransferIntent,
  type ProblemTransferCreate,
} from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

const endpoint = '/api/problem-transfers'

export const previewTransfer = (intent: ProblemTransferIntent) =>
  apiClient.mutateContract(ProblemTransferContracts.preview, endpoint + '/preview', intent)
export const createTransfer = (input: ProblemTransferCreate) =>
  apiClient.mutateContract(ProblemTransferContracts.create, endpoint, input)
export const recoverTransfer = (requestId: string) =>
  apiClient.queryContract(ProblemTransferContracts.get, endpoint + '/by-request/' + encodeURIComponent(requestId))
export const applyTransferAction = (id: string, action: ProblemTransferAction, revision: number) =>
  apiClient.mutateContract(ProblemTransferContracts.act, endpoint + '/' + encodeURIComponent(id) + '/' + action, {
    expectedRevision: revision,
  })

const batches = '/api/problem-transfer-batches'
export const readBatchPage = (batchId: string, page: number, pageSize: number) =>
  apiClient.queryContract(
    ProblemTransferBatchContracts.get,
    batches + '/' + encodeURIComponent(batchId) + '?page=' + page + '&pageSize=' + pageSize,
  )
export const startBatch = (input: TransferBatchInput) =>
  apiClient.mutateContract(ProblemTransferBatchContracts.create, batches, input)
export const applyBatchAction = (
  batchId: string,
  action: 'confirm' | 'retry' | 'cancel',
  expectedRevision: number,
) =>
  apiClient.mutateContract(
    ProblemTransferBatchContracts.act,
    batches + '/' + encodeURIComponent(batchId) + '/' + action,
    { expectedRevision },
  )
const grants = (problemId: number) => '/api/problems/' + problemId + '/export-grants'
export const requestExportGrant = (
  problemId: number,
  input: EndpointBody<typeof ProblemTransferContracts.grant>,
) => apiClient.mutateContract(ProblemTransferContracts.grant, grants(problemId), input)
export const decideExportGrant = (problemId: number, grantId: string, action: 'review' | 'revoke') =>
  apiClient.mutateContract(
    action === 'review' ? ProblemTransferContracts.reviewGrant : ProblemTransferContracts.revokeGrant,
    grants(problemId) + '/' + encodeURIComponent(grantId) + '/' + action,
    undefined,
  )
