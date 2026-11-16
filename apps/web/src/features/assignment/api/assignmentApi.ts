import {
  AssignmentContracts,
  AssignmentProgressQuerySchema,
  type AssignmentProgressData,
  type CreateAssignmentBody,
  type ManualCompletionBody,
  type AssignmentBatchCorrectionBody,
} from '@oi-manager/contracts'
import apiClient, { organizationClient } from '@/lib/apiClient'

export function createAssignmentBatchCorrection(assignmentId: string, body: AssignmentBatchCorrectionBody) {
  return apiClient.mutateContract(AssignmentContracts.batchCorrection, `/api/assignments/${encodeURIComponent(assignmentId)}/corrections/batch`, body)
}


export function createAssignment(organizationId: string, body: CreateAssignmentBody) {
  return organizationClient(organizationId).mutateContract(
    AssignmentContracts.create,
    '/api/assignments',
    body,
  )
}

export async function getAssignmentProgress(
  assignmentId: string,
  input: Partial<{ page: number; pageSize: number; q: string; problemId: string; state: string }> = {},
): Promise<AssignmentProgressData> {
  const query = AssignmentProgressQuerySchema.parse(input)
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  return apiClient.queryContract(
    AssignmentContracts.progress,
    `/api/assignments/${encodeURIComponent(assignmentId)}/progress?${params}`,
  )
}


export function updateAssignmentDraft<T = unknown>(assignmentId: string, body: unknown) {
  return apiClient.mutate<T>(`/api/assignments/${encodeURIComponent(assignmentId)}`, 'PATCH', body)
}

export function updateAssignmentEditor<T = unknown>(assignmentId: string, body: unknown) {
  return apiClient.mutate<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/editor`, 'PATCH', body)
}

export function publishAssignment<T = unknown>(assignmentId: string, expectedRevision: number) {
  return apiClient.post<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/publish`, { expectedRevision })
}

export function replaceAssignmentProblems<T = unknown>(assignmentId: string, body: unknown) {
  return apiClient.mutate<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/problems`, 'PUT', body)
}

export function replaceAssignmentRoster<T = unknown>(assignmentId: string, body: unknown) {
  return apiClient.mutate<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/roster`, 'PUT', body)
}

export function validateAssignmentDraft<T = unknown>(assignmentId: string) {
  return apiClient.post<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/validate`)
}

export function cancelAssignment<T = unknown>(assignmentId: string, expectedRevision: number) {
  return apiClient.post<T>(`/api/assignments/${encodeURIComponent(assignmentId)}/cancel`, { expectedRevision })
}

export function setAssignmentManualCompletion(
  assignmentId: string,
  progressId: string,
  body: ManualCompletionBody,
) {
  return apiClient.mutateContract(
    AssignmentContracts.manualCompletion,
    `/api/assignments/${encodeURIComponent(assignmentId)}/progress/${encodeURIComponent(progressId)}/manual-completion`,
    body,
  )
}

export function getAssignmentSubmissionActivity(assignmentId: string, signal?: AbortSignal) {
  return apiClient.queryContract(
    AssignmentContracts.submissionActivity,
    `/api/assignments/${encodeURIComponent(assignmentId)}/submission-activity`,
    { signal, retry: false },
  )
}

export function listAssignmentSubmissions(assignmentId: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params.set(key, String(value))
  return apiClient.queryContract(
    AssignmentContracts.submissions,
    `/api/assignments/${encodeURIComponent(assignmentId)}/submissions?${params}`,
    { signal },
  )
}

export function getAssignmentProblemLanguages(assignmentId: string, problemId: string, signal?: AbortSignal) {
  return apiClient.queryContract(
    AssignmentContracts.languages,
    `/api/assignments/${encodeURIComponent(assignmentId)}/problems/${encodeURIComponent(problemId)}/languages`,
    { signal },
  )
}
