import {
  AssignmentContracts,
  AssignmentProgressQuerySchema,
  type AssignmentProgressData,
  type CreateAssignmentBody,
  type ManualCompletionBody,
  type AssignmentBatchCorrectionBody,
  type AssignmentConsolidationBody,
} from '@oi-manager/contracts'
import apiClient, { organizationClient } from '@/lib/apiClient'

export function createAssignmentBatchCorrection(assignmentId: string, body: AssignmentBatchCorrectionBody) {
  return apiClient.mutateContract(AssignmentContracts.batchCorrection, `/api/assignments/${encodeURIComponent(assignmentId)}/corrections/batch`, body)
}

export function createAssignmentConsolidation(assignmentId: string, body: AssignmentConsolidationBody) {
  return apiClient.mutateContract(AssignmentContracts.consolidation, `/api/assignments/${encodeURIComponent(assignmentId)}/consolidation-draft`, body)
}

export function createAssignmentDraft(organizationId: string, body: CreateAssignmentBody) {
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

export function getAssignmentProblemLanguages(assignmentId: string, problemId: string, signal?: AbortSignal) {
  return apiClient.queryContract(
    AssignmentContracts.languages,
    `/api/assignments/${encodeURIComponent(assignmentId)}/problems/${encodeURIComponent(problemId)}/languages`,
    { signal },
  )
}
