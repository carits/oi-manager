import {
  OjFetcherContracts,
  ProblemContracts,
  type EndpointQuery,
} from '@oi-manager/contracts'
import { apiClient } from '@/lib/apiClient'

type OjJobQuery = EndpointQuery<typeof OjFetcherContracts.listJobs>
type ProblemListQuery = EndpointQuery<typeof ProblemContracts.listAdmin>
type PlatformAdmissionListQuery = EndpointQuery<typeof ProblemContracts.listPlatformAdmissions>

function withQuery(path: string, query: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const encoded = params.toString()
  return encoded ? `${path}?${encoded}` : path
}

export const listOjFetchJobs = (query: OjJobQuery) =>
  apiClient.queryContract(
    OjFetcherContracts.listJobs,
    withQuery('/api/oj-fetcher/jobs', query),
  )

export const getOjPlatformConfig = (platform: string) =>
  apiClient.queryContract(
    OjFetcherContracts.getPlatformConfig,
    `/api/oj-fetcher/platforms/${encodeURIComponent(platform)}/config`,
  )

export const getOjFetcherSettings = () =>
  apiClient.queryContract(OjFetcherContracts.getSettings, '/api/oj-fetcher/settings')

export const updateOjPlatformConfig = (
  platform: string,
  cookies: Record<string, string>,
) => apiClient.mutateContract(
  OjFetcherContracts.updatePlatformConfig,
  `/api/oj-fetcher/platforms/${encodeURIComponent(platform)}/config`,
  { cookies },
)

export const createOjFetchBatch = (platform: string, problemIds: string[]) =>
  apiClient.mutateContract(
    OjFetcherContracts.createBatch,
    '/api/oj-fetcher/jobs/batch',
    { platform, problemIds },
  )

export const retryOjFetchJob = (jobId: string) =>
  apiClient.mutateContract(
    OjFetcherContracts.retryJob,
    `/api/oj-fetcher/jobs/${encodeURIComponent(jobId)}/retry`,
    {},
  )

export const completeManualOjFetchJob = (
  jobId: string,
  input: {
    title: string
    content: string
    language?: 'zh' | 'en' | null
    timeLimit?: number
    memoryLimit?: number
    sourceUrl?: string
  },
) =>
  apiClient.mutateContract(
    OjFetcherContracts.completeManualStatement,
    '/api/oj-fetcher/jobs/' + encodeURIComponent(jobId) + '/manual-statement',
    input,
  )

export const deleteOjFetchJob = (jobId: string) =>
  apiClient.mutateContract(
    OjFetcherContracts.deleteJob,
    `/api/oj-fetcher/jobs/${encodeURIComponent(jobId)}`,
    {},
  )

export const listProblems = (query: ProblemListQuery) =>
  apiClient.queryContract(
    ProblemContracts.listAdmin,
    withQuery('/api/problems', ProblemContracts.listAdmin.query.parse(query)),
  )

export const listPlatformManagedProblems = listProblems

export const listPlatformAdmissions = (query: PlatformAdmissionListQuery) =>
  apiClient.queryContract(
    ProblemContracts.listPlatformAdmissions,
    withQuery('/api/platform-admissions', query),
  )

export const precheckPlatformAdmission = (sourceProblemId: number) =>
  apiClient.queryContract(
    ProblemContracts.precheckPlatformAdmission,
    withQuery('/api/platform-admissions/precheck', { sourceProblemId }),
  )

export const createPlatformAdmission = (
  input: number | {
    sourceProblemId: number
    requestReason?: string
    authorName?: string
    contributors?: string
    organizationCredit?: string
    authorizationConfirmed?: boolean
  },
  legacyRequestReason?: string,
) => {
  const payload = typeof input === 'number'
    ? { sourceProblemId: input, ...(legacyRequestReason?.trim() ? { requestReason: legacyRequestReason.trim() } : {}) }
    : {
      sourceProblemId: input.sourceProblemId,
      ...(input.requestReason?.trim() ? { requestReason: input.requestReason.trim() } : {}),
      ...(input.authorName?.trim() ? { authorName: input.authorName.trim() } : {}),
      ...(input.contributors?.trim() ? { contributors: input.contributors.trim() } : {}),
      ...(input.organizationCredit?.trim() ? { organizationCredit: input.organizationCredit.trim() } : {}),
      ...(input.authorizationConfirmed !== undefined ? { authorizationConfirmed: input.authorizationConfirmed } : {}),
    }
  return apiClient.mutateContract(ProblemContracts.createPlatformAdmission, '/api/platform-admissions', payload)
}

export const reviewPlatformAdmission = (id: string, body: { decision: 'advance' | 'request_changes' | 'reject'; note?: string; expectedRevision: number }) =>
  apiClient.mutateContract(ProblemContracts.reviewPlatformAdmission, `/api/platform-admissions/${encodeURIComponent(id)}/review`, body)

export const qualifyPlatformAdmission = (id: string, expectedRevision: number) =>
  apiClient.mutateContract(ProblemContracts.qualifyPlatformAdmission, `/api/platform-admissions/${encodeURIComponent(id)}/qualify`, { expectedRevision })

export const approvePlatformAdmission = (id: string, expectedRevision: number) =>
  apiClient.mutateContract(ProblemContracts.approvePlatformAdmission, `/api/platform-admissions/${encodeURIComponent(id)}/approve`, { expectedRevision })

export const archivePlatformManagedProblem = (problemId: string) =>
  apiClient.mutateContract(
    ProblemContracts.archive,
    `/api/problems/${encodeURIComponent(problemId)}`,
    {},
  )

export const submitPlatformAdmission = (
  id: string,
  expectedRevision: number,
  input?: string | {
    requestReason?: string
    authorName?: string
    contributors?: string
    organizationCredit?: string
    authorizationConfirmed?: boolean
  },
) => {
  const payload = typeof input === 'string'
    ? { expectedRevision, requestReason: input }
    : {
      expectedRevision,
      ...(input?.requestReason !== undefined ? { requestReason: input.requestReason } : {}),
      ...(input?.authorName !== undefined ? { authorName: input.authorName } : {}),
      ...(input?.contributors !== undefined ? { contributors: input.contributors } : {}),
      ...(input?.organizationCredit !== undefined ? { organizationCredit: input.organizationCredit } : {}),
      ...(input?.authorizationConfirmed !== undefined ? { authorizationConfirmed: input.authorizationConfirmed } : {}),
    }
  return apiClient.mutateContract(ProblemContracts.submitPlatformAdmission, `/api/platform-admissions/${encodeURIComponent(id)}/submit`, payload)
}
export const withdrawPlatformAdmission = (id: string, expectedRevision: number) =>
  apiClient.mutateContract(ProblemContracts.withdrawPlatformAdmission, `/api/platform-admissions/${encodeURIComponent(id)}/withdraw`, { expectedRevision })

export const getPlatformAdmission=(id:string)=>apiClient.queryContract(ProblemContracts.getPlatformAdmission,'/api/platform-admissions/'+encodeURIComponent(id))
