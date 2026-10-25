import { ProblemContributorContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'
const path = (id: string) => `/api/problems/${encodeURIComponent(id)}/contributor-grants`
export const listMyCollaborations = () => apiClient.queryContract(ProblemContributorContracts.listMine, '/api/problems/contributor-grants/mine', { accountScoped: true })
export const listCollaborators = (id: string) => apiClient.queryContract(ProblemContributorContracts.list, path(id))
export const findCollaborationTarget = (id: string, username: string) => apiClient.queryContract(ProblemContributorContracts.target, `${path(id)}/target?username=${encodeURIComponent(username)}`)
export async function grantCollaboration(id: string, body: EndpointBody<typeof ProblemContributorContracts.create>) {
  const result = await apiClient.mutateContract(ProblemContributorContracts.create, path(id), body)
  if (!result.ok) throw result.error
  return result.data
}
export async function revokeCollaboration(id: string, grantId: number, revision: number) {
  const result = await apiClient.mutateContract(ProblemContributorContracts.revoke, `${path(id)}/${grantId}/revoke`, { revision, reason: '题目维护者撤销协作授权' })
  if (!result.ok) throw result.error
  return result.data
}
