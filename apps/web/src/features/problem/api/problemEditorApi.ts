import {
  ProblemContracts,
  type ProblemCreateInput,
  type ProblemEditorMutation,
  type ProblemVisibility,
} from '@oi-manager/contracts'
import { apiClient } from '@/lib/apiClient'

const problemPath = (problemId: string) =>
  `/api/problems/${encodeURIComponent(problemId)}`

export const createProblem = (body: ProblemCreateInput) =>
  apiClient.mutateContract(ProblemContracts.create, '/api/problems', body)

export const archiveProblem = (problemId: string) =>
  apiClient.mutateContract(ProblemContracts.archive, problemPath(problemId), {})

export const getProblemEditorDetail = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.getEditorDetail, problemPath(problemId))

export const updateProblem = (problemId: string, body: ProblemEditorMutation) =>
  apiClient.mutateContract(ProblemContracts.update, problemPath(problemId), body)

export const updateProblemVisibility = (
  problemId: string,
  body: { visibility: ProblemVisibility; expectedUpdatedAt: string },
) => apiClient.mutateContract(ProblemContracts.updateVisibility, `${problemPath(problemId)}/visibility`, body)

export const listProblemAccessGrants = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.listAccessGrants, `${problemPath(problemId)}/access-grants`)

export const grantProblemAccess = (
  problemId: string,
  body: { organizationId: number; note?: string },
) => apiClient.mutateContract(ProblemContracts.grantAccess, `${problemPath(problemId)}/access-grants`, body)

export const revokeProblemAccess = (problemId: string, organizationId: number) =>
  apiClient.mutateContract(
    ProblemContracts.revokeAccess,
    `${problemPath(problemId)}/access-grants/${encodeURIComponent(String(organizationId))}`,
    undefined,
  )
