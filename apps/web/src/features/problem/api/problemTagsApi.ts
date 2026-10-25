import { ProblemTagContracts } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

const base = (problemId: string) => `/api/problems/${encodeURIComponent(problemId)}/tags`
type AssignmentRole = 'PRIMARY' | 'SECONDARY' | 'REQUIRED' | 'ALTERNATIVE' | 'OPTIONAL'
type AssignmentSource = 'MANUAL' | 'IMPORTED' | 'AI_SUGGESTED'

export const listProblemTagTaxonomies = () =>
  apiClient.queryContract(ProblemTagContracts.listTaxonomies, '/api/problem-tags/taxonomies')

export const listProblemTagDictionary = (query = '', page = 1) =>
  apiClient.queryContract(ProblemTagContracts.listTags, `/api/problem-tags?page=${page}&pageSize=100&q=${encodeURIComponent(query)}`)

export const listProblemTags = (problemId: string) =>
  apiClient.queryContract(ProblemTagContracts.listProblemTags, base(problemId))

export const autoGenerateProblemTags = (problemId: string) =>
  apiClient.mutateContract(ProblemTagContracts.autoGenerate, `${base(problemId)}/auto-generate`, {})

export const proposeProblemTag = (problemId: string, body: {
  expectedUpdatedAt?: string
  tagId: number
  solutionVersionId?: number | null
  problemListEntryId?: string | null
  trainingRoundId?: number | null
  role: AssignmentRole
  source: AssignmentSource
  confidence?: number | null
  idempotencyKey?: string
  evidence: Record<string, unknown>
}) => apiClient.mutateContract(ProblemTagContracts.propose, `${base(problemId)}/proposals`, body)

export const updateProblemTagAssignment = (problemId: string, assignmentId: number, body: {
  role?: AssignmentRole
  source?: AssignmentSource
  confidence?: number | null
  evidence?: Record<string, unknown>
}) => apiClient.mutateContract(ProblemTagContracts.updateAssignment, `${base(problemId)}/${assignmentId}`, body)

export const deprecateProblemTag = (tagId: number, body: { reason: string; idempotencyKey: string }) =>
  apiClient.mutateContract(ProblemTagContracts.deprecateTag, '/api/problem-tags/' + tagId + '/deprecate', body)

export const mergeProblemTag = (tagId: number, body: { targetTagId: number; reason: string; idempotencyKey: string }) =>
  apiClient.mutateContract(ProblemTagContracts.mergeTag, '/api/problem-tags/' + tagId + '/merge', body)

export const listProblemTagEvaluations = (problemId: string) =>
  apiClient.queryContract(ProblemTagContracts.listEvaluations, `${base(problemId)}/evaluations`)

export const evaluateProblemTag = (problemId: string, assignmentId: number, body: {
  expectedUpdatedAt: string
  decision: 'APPROVED' | 'REQUEST_CHANGES' | 'REJECTED'
  checklist: Record<string, boolean>
  comment?: string
  reason?: string
  idempotencyKey: string
}) => apiClient.mutateContract(ProblemTagContracts.evaluate, `${base(problemId)}/${assignmentId}/evaluate`, body)
