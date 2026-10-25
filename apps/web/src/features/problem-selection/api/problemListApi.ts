import { ProblemListContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export function preflightProblemListAssignment(
  listId: string, body: EndpointBody<typeof ProblemListContracts.assignmentPreflight> = {},
  options?: { signal?: AbortSignal },
) {
  return apiClient.mutateContract(ProblemListContracts.assignmentPreflight, `/api/problem-lists/${listId}/assignment-preflight`, body, options)
}

export function createProblemListAssignment(listId: string, body: EndpointBody<typeof ProblemListContracts.createAssignment>) {
  return apiClient.mutateContract(ProblemListContracts.createAssignment, `/api/problem-lists/${listId}/create-assignment`, body)
}
