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


export interface ProblemListPickerEntry {
  id: string
  problemId: string
  alias?: string | null
  Problem?: { platform?: string; problemId?: string; title?: string }
}

export interface ProblemListPickerDetail {
  Sections?: Array<{ Entries?: ProblemListPickerEntry[]; ProblemListEntry?: ProblemListPickerEntry[] }>
  sections?: Array<{ Entries?: ProblemListPickerEntry[]; ProblemListEntry?: ProblemListPickerEntry[] }>
  ProblemListSection?: Array<{ Entries?: ProblemListPickerEntry[]; ProblemListEntry?: ProblemListPickerEntry[] }>
}

export function getProblemListPickerDetail(listId: string) {
  return apiClient.get<ProblemListPickerDetail>(`/api/problem-lists/${encodeURIComponent(listId)}`)
}

export function getProblemListDetail<T>(listId: string) {
  return apiClient.get<T>(`/api/problem-lists/${encodeURIComponent(listId)}`)
}

export function getProblemListEntryProblem<T>(listId: string, entryId: string) {
  return apiClient.get<T>(`/api/problem-lists/${encodeURIComponent(listId)}/entries/${encodeURIComponent(entryId)}/problem`)
}
