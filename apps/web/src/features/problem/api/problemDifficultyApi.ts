import { ProblemDifficultyContracts, type EndpointBody } from '@oi-manager/contracts'
import apiClient from '@/lib/apiClient'

const base = (id: string) => `/api/problems/${encodeURIComponent(id)}/difficulty`
export const readProblemDifficulty = (id: string) => apiClient.queryContract(ProblemDifficultyContracts.read, base(id))
export const readDifficultyStandard = () => apiClient.queryContract(ProblemDifficultyContracts.standard, '/api/problem-difficulty/standard')
export const readDifficultyHistory = (id: string) => apiClient.queryContract(ProblemDifficultyContracts.history, `${base(id)}/evaluations`)
export type DifficultyEvaluation = EndpointBody<typeof ProblemDifficultyContracts.evaluate>
export const evaluateProblemDifficulty = (id: string, body: DifficultyEvaluation) =>
  apiClient.mutateContract(ProblemDifficultyContracts.evaluate, `${base(id)}/evaluations`, body)
