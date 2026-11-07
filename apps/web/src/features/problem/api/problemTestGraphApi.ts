import {
  ProblemContracts,
  type ProblemTestGraphPairInput,
  type ProblemTestGraphSaveInput,
} from '@oi-manager/contracts'
import { apiClient } from '@/lib/apiClient'

const problemPath = (problemId: string) =>
  `/api/problems/${encodeURIComponent(problemId)}`

export const getProblemTestSetSlots = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.listTestSetSlots, `${problemPath(problemId)}/test-set-slots`)

export const getProblemPromotion = (problemId: string, jobId: string) =>
  apiClient.queryContract(ProblemContracts.getTestSetPromotionJob, `${problemPath(problemId)}/test-set-promotion-jobs/${encodeURIComponent(jobId)}`)

export const listProblemPromotions = (problemId: string) =>
  apiClient.queryContract(ProblemContracts.listTestSetPromotionJobs, `${problemPath(problemId)}/test-set-promotion-jobs`)

export const captureProblemPromotion = (problemId: string, requestId: string) =>
  apiClient.mutateContract(ProblemContracts.captureTestSetPromotion, `${problemPath(problemId)}/test-set-promotion-jobs`, { requestId })

export const completeProblemPromotion = (problemId: string, jobId: string, qualitySnapshotId: string) =>
  apiClient.mutateContract(ProblemContracts.completeTestSetPromotion, `${problemPath(problemId)}/test-set-promotion-jobs/${encodeURIComponent(jobId)}/complete`, { qualitySnapshotId })

export const getProblemTestGraph = (problemId: string, slot?: 'STABLE' | 'EVOLVING') =>
  apiClient.queryContract(
    ProblemContracts.getTestGraph,
    `${problemPath(problemId)}/test-graph${slot ? `?slot=${slot}` : ''}`,
  )

export const saveProblemTestGraph = (
  problemId: string,
  body: ProblemTestGraphSaveInput,
) => apiClient.mutateContract(
  ProblemContracts.saveTestGraph,
  `${problemPath(problemId)}/test-graph`,
  body,
)

export const registerProblemTestGraphTestcases = (
  problemId: string,
  pairs: ProblemTestGraphPairInput[],
  source: 'official' | 'sample' = 'official',
) => apiClient.mutateContract(
  ProblemContracts.registerTestGraphTestcases,
  `${problemPath(problemId)}/test-graph/testcases`,
  { pairs, source },
)

export const setProblemTestGraphTestcaseProtection = (
  problemId: string,
  testcaseId: string,
  body: { isProtected: boolean; reason?: string },
) => apiClient.mutateContract(
  ProblemContracts.setTestcaseProtection,
  `${problemPath(problemId)}/test-graph/testcases/${encodeURIComponent(testcaseId)}/protection`,
  body,
)
