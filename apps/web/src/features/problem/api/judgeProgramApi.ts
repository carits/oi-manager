import { ProblemContracts, ProblemContributorContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

const problemPath = (problemId: string) => `/api/problems/${encodeURIComponent(problemId)}`
const programPath = (problemId: string, programId: number | string) =>
  `${problemPath(problemId)}/judge-programs/${encodeURIComponent(String(programId))}`
const versionPath = (problemId: string, programId: number | string, versionId: number | string) =>
  `${programPath(problemId, programId)}/versions/${encodeURIComponent(String(versionId))}`

export const getJudgeProgramCapabilities = (problemId: string) =>
  apiClient.queryContract(ProblemContributorContracts.capabilities, `${problemPath(problemId)}/judge-program-capabilities`)

export const listJudgeProgramReviews = (problemId: string) =>
  apiClient.queryContract(ProblemContributorContracts.listReviews, `${problemPath(problemId)}/judge-program-reviews`)

export const submitJudgeProgramReview = (problemId: string, programId: number | string, versionId: number | string) =>
  apiClient.mutateContract(ProblemContributorContracts.submitReview, `${problemPath(problemId)}/judge-programs/${encodeURIComponent(String(programId))}/versions/${encodeURIComponent(String(versionId))}/review`, {})

export const decideJudgeProgramReview = (problemId: string, reviewId: number | string, decision: 'approve' | 'reject', note: string) =>
  apiClient.mutateContract(ProblemContributorContracts.decideReview, `${problemPath(problemId)}/judge-program-reviews/${encodeURIComponent(String(reviewId))}/${decision}`, { note })

export const listJudgeProgramDrafts = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listJudgeProgramDrafts,
    `${problemPath(problemId)}/judge-program-drafts`,
  )

export const saveJudgeProgramDraft = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.saveJudgeProgramDraft>,
) => apiClient.mutateContract(
  ProblemContracts.saveJudgeProgramDraft,
  `${problemPath(problemId)}/judge-program-drafts`,
  body,
)

export const updateJudgeProgramDraft = (
  problemId: string,
  draftId: string,
  body: EndpointBody<typeof ProblemContracts.updateJudgeProgramDraft>,
) => apiClient.mutateContract(
  ProblemContracts.updateJudgeProgramDraft,
  `${problemPath(problemId)}/judge-program-drafts/${encodeURIComponent(draftId)}`,
  body,
)

export const deleteJudgeProgramDraft = (problemId: string, draftId: string) =>
  apiClient.mutateContract(
    ProblemContracts.deleteJudgeProgramDraft,
    `${problemPath(problemId)}/judge-program-drafts/${encodeURIComponent(draftId)}`,
    {},
  )

export const listJudgePrograms = (problemId: string, page = 1, programId?: string) =>
  apiClient.queryContract(
    ProblemContracts.listJudgePrograms,
    `${problemPath(problemId)}/judge-programs?page=${page}${programId ? `&programId=${encodeURIComponent(programId)}` : ''}`,
  )

export const listJudgeProgramAuditLogs = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listJudgeProgramAuditLogs,
    `${problemPath(problemId)}/judge-program-audit-logs`,
  )

export const createJudgeProgram = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.createJudgeProgram>,
) => apiClient.mutateContract(
  ProblemContracts.createJudgeProgram,
  `${problemPath(problemId)}/judge-programs`,
  body,
)

export const createJudgeProgramVersion = (
  problemId: string,
  programId: number | string,
  body: EndpointBody<typeof ProblemContracts.createJudgeProgramVersion>,
) => apiClient.mutateContract(
  ProblemContracts.createJudgeProgramVersion,
  `${programPath(problemId, programId)}/versions`,
  body,
)

export const cloneJudgeProgramVersionAsCandidate = (
  problemId: string,
  programId: number | string,
  versionId: number | string,
  requestId?: string,
) => apiClient.mutateContract(
  ProblemContracts.cloneJudgeProgramVersion,
  `${versionPath(problemId, programId, versionId)}/clone`,
  { requestId },
)

export const createJudgeProgramFixtureSet = (
  problemId: string,
  programId: number | string,
  body: EndpointBody<typeof ProblemContracts.createJudgeProgramFixtureSet>,
) => apiClient.mutateContract(
  ProblemContracts.createJudgeProgramFixtureSet,
  `${programPath(problemId, programId)}/fixture-sets`,
  body,
)

export const listJudgeProgramFixtureSets = (problemId: string, programId: number | string) =>
  apiClient.queryContract(
    ProblemContracts.listJudgeProgramFixtureSets,
    `${programPath(problemId, programId)}/fixture-sets`,
  )

export const compileJudgeProgramVersion = (
  problemId: string,
  programId: number | string,
  versionId: number | string,
  requestId?: string,
) => apiClient.mutateContract(
  ProblemContracts.compileJudgeProgramVersion,
  `${versionPath(problemId, programId, versionId)}/compile`,
  { requestId },
)

export const preflightJudgeProgramVersion = (
  problemId: string,
  programId: number | string,
  versionId: number | string,
  body: EndpointBody<typeof ProblemContracts.preflightJudgeProgramVersion>,
) => apiClient.mutateContract(
  ProblemContracts.preflightJudgeProgramVersion,
  `${versionPath(problemId, programId, versionId)}/preflight`,
  body,
)

export const getJudgeProgramVerification = (
  problemId: string,
  programId: number | string,
  versionId: number | string,
  requestId?: number | string,
) => apiClient.queryContract(
  ProblemContracts.getJudgeProgramVerification,
  `${versionPath(problemId, programId, versionId)}/verification${requestId ? `?requestId=${encodeURIComponent(String(requestId))}` : ''}`,
)

export const updateJudgeProgram = (
  problemId: string,
  programId: number | string,
  body: EndpointBody<typeof ProblemContracts.updateJudgeProgram>,
) => apiClient.mutateContract(
  ProblemContracts.updateJudgeProgram,
  programPath(problemId, programId),
  body,
)

export const switchPrimaryStandard = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.switchPrimaryStandard>,
) => apiClient.mutateContract(
  ProblemContracts.switchPrimaryStandard,
  `${problemPath(problemId)}/primary-standard/switch`,
  body,
)

export const listStandardCrossChecks = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listStandardCrossChecks,
    `${problemPath(problemId)}/cross-check-standards`,
  )

export const setStandardCrossChecks = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.setStandardCrossChecks>,
) => apiClient.mutateContract(
  ProblemContracts.setStandardCrossChecks,
  `${problemPath(problemId)}/cross-check-standards`,
  body,
)

export const createValidatorSpec = (
  problemId: string,
  body: EndpointBody<typeof ProblemContracts.createValidatorSpec>,
) => apiClient.mutateContract(
  ProblemContracts.createValidatorSpec,
  `${problemPath(problemId)}/validator-specs`,
  body,
)

export const listValidatorSpecs = (problemId: string) =>
  apiClient.queryContract(
    ProblemContracts.listValidatorSpecs,
    `${problemPath(problemId)}/validator-specs`,
  )

export const activateValidatorSpec = (problemId: string, specId: string) =>
  apiClient.mutateContract(
    ProblemContracts.activateValidatorSpec,
    `${problemPath(problemId)}/validator-specs/${encodeURIComponent(specId)}/activate`,
    {},
  )

export const materializeValidatorSpec = (problemId: string, specId: string) =>
  apiClient.mutateContract(
    ProblemContracts.materializeValidatorSpec,
    `${problemPath(problemId)}/validator-specs/${encodeURIComponent(specId)}/materialize`,
    {},
  )
