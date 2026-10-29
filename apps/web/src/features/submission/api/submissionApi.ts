import { SubmissionContracts, type SubmissionCreateInput } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

export type SubmissionActivityRef = { kind: 'contest' | 'training' | 'assignment'; id: string }

export function getSubmissionDetail(submissionId: number, activity?: SubmissionActivityRef, signal?: AbortSignal) {
  const endpoint = activity?.kind === 'contest'
    ? `/api/contests/${encodeURIComponent(activity.id)}/submissions/${submissionId}`
    : activity?.kind === 'training'
      ? `/api/training-sessions/${encodeURIComponent(activity.id)}/submissions/${submissionId}`
      : activity?.kind === 'assignment'
        ? `/api/submissions/${submissionId}?assignmentId=${encodeURIComponent(activity.id)}`
      : `/api/submissions/${submissionId}`
  return apiClient.queryContract(SubmissionContracts.detail, endpoint, { signal })
}

export const submitProblem = (body: SubmissionCreateInput, idempotencyKey: string) =>
  apiClient.mutateContract(
    SubmissionContracts.create,
    '/api/submit',
    body,
    { headers: { 'Idempotency-Key': idempotencyKey } },
  )
