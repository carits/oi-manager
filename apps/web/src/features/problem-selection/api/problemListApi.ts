import apiClient from '@/lib/apiClient'

export type AssignmentPreflightItem = {
  status: string
  problemCode: string
  title: string
  message: string
}

export function preflightProblemListAssignment(listId: string, options?: { signal?: AbortSignal }) {
  return apiClient.post<{ valid: boolean; items: AssignmentPreflightItem[] }>(`/api/problem-lists/${listId}/assignment-preflight`, {}, options)
}
