import { ProblemSelectionContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export function resolveProblemSelection(
  body: EndpointBody<typeof ProblemSelectionContracts.resolve>,
  options: { signal?: AbortSignal } = {},
) {
  return apiClient.mutateContract(ProblemSelectionContracts.resolve, '/api/problem-selection/resolve', body, options)
}

export function getProblemReadiness(
  body: EndpointBody<typeof ProblemSelectionContracts.readiness>,
  options: { signal?: AbortSignal } = {},
) {
  return apiClient.mutateContract(ProblemSelectionContracts.readiness, '/api/problem-selection/readiness', body, options)
}
