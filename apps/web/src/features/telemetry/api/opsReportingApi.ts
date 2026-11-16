import { OpsReportingContracts, type OpsReportingTarget } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export function listOpsReportingTargets() {
  return apiClient.queryContract(OpsReportingContracts.listTargets, '/api/admin/ops-reporting-targets')
}

export function updateOpsReportingEndpoint(target: OpsReportingTarget, endpoint: string) {
  return apiClient.mutateContract(
    OpsReportingContracts.updateEndpoint,
    `/api/admin/ops-reporting-targets/${encodeURIComponent(target.environment)}/${encodeURIComponent(target.nodeId)}`,
    { endpoint, expectedRevision: target.revision },
  )
}

export function rotateOpsReportingToken(target: OpsReportingTarget, token: string) {
  return apiClient.mutateContract(
    OpsReportingContracts.rotateToken,
    `/api/admin/ops-reporting-targets/${encodeURIComponent(target.environment)}/${encodeURIComponent(target.nodeId)}/token`,
    { token, expectedRevision: target.revision },
  )
}
