import { TrainingContracts } from '@oi-manager/contracts'
import type { EndpointBody } from '@oi-manager/contracts'
import { apiClient } from '@/lib/apiClient'

const sessionPath = (sessionId: string) => `/api/training-sessions/${encodeURIComponent(sessionId)}`
const stagePath = (sessionId: string, stageId: string) => `${sessionPath(sessionId)}/stages/${encodeURIComponent(stageId)}`

export const getTrainingWorkspace = (sessionId: string) =>
  apiClient.queryContract(TrainingContracts.getWorkspace, sessionPath(sessionId))

export const listTrainingSessions = (query: Record<string, string | undefined>) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value)
  return apiClient.queryContract(TrainingContracts.listSessions, `/api/training-sessions?${params}`)
}

export const createTrainingSession = (body: EndpointBody<typeof TrainingContracts.createSession>) =>
  apiClient.mutateContract(TrainingContracts.createSession, '/api/training-sessions', body)

export const listTrainingParticipantCandidates = (body: EndpointBody<typeof TrainingContracts.listParticipantCandidates>) =>
  apiClient.mutateContract(TrainingContracts.listParticipantCandidates, '/api/training-sessions/participant-candidates', body)

export const createTrainingStage = (sessionId: string, body: EndpointBody<typeof TrainingContracts.createStage>) =>
  apiClient.mutateContract(TrainingContracts.createStage, `${sessionPath(sessionId)}/stages`, body)

export const updateTrainingStage = (sessionId: string, stageId: string, body: EndpointBody<typeof TrainingContracts.updateStage>) =>
  apiClient.mutateContract(TrainingContracts.updateStage, stagePath(sessionId, stageId), body)

export const deleteTrainingStage = (sessionId: string, stageId: string, body: EndpointBody<typeof TrainingContracts.deleteStage>) =>
  apiClient.mutateContract(TrainingContracts.deleteStage, stagePath(sessionId, stageId), body)

export const executeTrainingStageCommand = (sessionId: string, stageId: string, body: EndpointBody<typeof TrainingContracts.stageCommand>) =>
  apiClient.mutateContract(TrainingContracts.stageCommand, `${stagePath(sessionId, stageId)}/commands`, body)

export const executeTrainingFocusCommand = (sessionId: string, body: EndpointBody<typeof TrainingContracts.focusCommand>) =>
  apiClient.mutateContract(TrainingContracts.focusCommand, `${sessionPath(sessionId)}/focus-commands`, body)

type TrainingProblemScope = { stageId: string; groupId: string; sessionProblemId: string }

export const getTrainingGroupContent = (
  sessionId: string,
  query: { stageId: string; groupId: string },
) => {
  const params = new URLSearchParams(query)
  return apiClient.queryContract(TrainingContracts.getGroupContent, `${sessionPath(sessionId)}/group-content?${params}`)
}

export const getTrainingProblemContent = (
  sessionId: string,
  query: TrainingProblemScope,
) => {
  const params = new URLSearchParams(query)
  return apiClient.queryContract(TrainingContracts.getProblemContent, `${sessionPath(sessionId)}/problem-content?${params}`)
}

export const trainingProblemFileUrl = (
  sessionId: string,
  fileId: string,
  query: TrainingProblemScope,
) => {
  const params = new URLSearchParams(query)
  return `${sessionPath(sessionId)}/problem-files/${encodeURIComponent(fileId)}?${params}`
}

export const downloadTrainingProblemFile = (
  sessionId: string,
  fileId: string,
  query: TrainingProblemScope,
) => apiClient.download(trainingProblemFileUrl(sessionId, fileId, query))

export const actOnTrainingInvitation = (invitationId: string, body: EndpointBody<typeof TrainingContracts.actOnInvitation>) =>
  apiClient.mutateContract(TrainingContracts.actOnInvitation, `/api/training-invitations/${encodeURIComponent(invitationId)}/actions`, body)

export const sendTrainingHeartbeat = (sessionId: string, body: EndpointBody<typeof TrainingContracts.heartbeat>) =>
  apiClient.mutateContract(TrainingContracts.heartbeat, `${sessionPath(sessionId)}/heartbeat`, body)

export const getTrainingDraft = (sessionId: string, sessionProblemId: string) =>
  apiClient.queryContract(TrainingContracts.getDraft, `${sessionPath(sessionId)}/drafts/${encodeURIComponent(sessionProblemId)}`)

export const saveTrainingDraft = (sessionId: string, sessionProblemId: string, body: EndpointBody<typeof TrainingContracts.saveDraft>, options: { keepalive?: boolean } = {}) =>
  apiClient.mutateContract(TrainingContracts.saveDraft, `${sessionPath(sessionId)}/drafts/${encodeURIComponent(sessionProblemId)}`, body, options)

export const submitTrainingSolution = (sessionId: string, body: EndpointBody<typeof TrainingContracts.submit>) =>
  apiClient.mutateContract(TrainingContracts.submit, `${sessionPath(sessionId)}/submit`, body)

export const getTrainingCoachDashboard = (sessionId: string) =>
  apiClient.queryContract(TrainingContracts.getCoachDashboard, `${sessionPath(sessionId)}/coach-dashboard`)

export const getTrainingReport = (sessionId: string) =>
  apiClient.queryContract(TrainingContracts.getReport, `${sessionPath(sessionId)}/report`)

type TrainingSubmissionQuery = {
  stageId: string
  groupId: string
  sessionProblemId?: string
  userId?: string
  keyword?: string
  result?: string
  language?: string
  historyScope?: 'stage' | 'through-stage'
  page?: number
  pageSize?: number
}

function trainingQueryParams(query: Record<string, string | number | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  return params
}

export const getTrainingSubmissions = (sessionId: string, query: TrainingSubmissionQuery) =>
  apiClient.queryContract(
    TrainingContracts.getSubmissions,
    `${sessionPath(sessionId)}/submissions?${trainingQueryParams(query)}`,
  )

export const getTrainingProblemSubmissions = (
  sessionId: string,
  query: TrainingSubmissionQuery & { userId: string; sessionProblemId: string },
) => apiClient.queryContract(
  TrainingContracts.getProblemSubmissions,
  `${sessionPath(sessionId)}/problem-submissions?${trainingQueryParams(query)}`,
)

export const getTrainingProblemNonSubmitters = (
  sessionId: string,
  query: { stageId: string; groupId: string; sessionProblemId: string; keyword?: string; page?: number; pageSize?: number },
) => apiClient.queryContract(
  TrainingContracts.getProblemNonSubmitters,
  `${sessionPath(sessionId)}/problem-non-submitters?${trainingQueryParams(query)}`,
)

export const getTrainingPeerProgress = (
  sessionId: string,
  stageId: string,
  groupId: string,
  options: { keyword?: string; page?: number; pageSize?: number } = {},
) => apiClient.queryContract(
  TrainingContracts.getPeerProgress,
  `${sessionPath(sessionId)}/peer-progress?${trainingQueryParams({ stageId, groupId, ...options })}`,
)

export const trainingEventStreamUrl = (sessionId: string, organizationId?: string | null) => {
  const query = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : ''
  return `${sessionPath(sessionId)}/events${query}`
}

export const getTrainingProblemDetail = <T>(problemId: string) =>
  apiClient.get<T>(`/api/problems/${encodeURIComponent(problemId)}`)

export const listManagedTrainingTeams = <T>(query: URLSearchParams) =>
  apiClient.get<T>(`/api/teams?${query}`)

export type TrainingManagedTeam = {
  id: string
  name: string
  avatar?: string | null
  _count?: { members: number }
}

type ManagedTeamPayload = TrainingManagedTeam[] | {
  items?: TrainingManagedTeam[]
  data?: TrainingManagedTeam[]
  totalPages?: number
}

const normalizeManagedTeams = (payload?: ManagedTeamPayload) =>
  Array.isArray(payload) ? payload : payload?.items || payload?.data || []

export async function listAllManagedTrainingTeams(organizationId?: string) {
  const base = new URLSearchParams({ view: 'managed', page: '1', pageSize: '100' })
  if (organizationId) base.set('organizationId', organizationId)
  const first = await listManagedTrainingTeams<ManagedTeamPayload>(base)
  if (!first.success || !first.data) throw new Error(first.message || '可管理团队加载失败')
  const totalPages = Array.isArray(first.data) ? 1 : first.data.totalPages || 1
  const remaining = await Promise.all(Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) => {
    const params = new URLSearchParams(base)
    params.set('page', String(index + 2))
    return listManagedTrainingTeams<ManagedTeamPayload>(params)
  }))
  const failed = remaining.find(result => !result.success)
  if (failed) throw new Error(failed.message || '部分团队加载失败')
  return [first, ...remaining].flatMap(result => normalizeManagedTeams(result.data))
}
