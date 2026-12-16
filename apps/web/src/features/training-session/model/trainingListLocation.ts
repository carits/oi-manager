import type { TrainingListStatus } from './trainingListScope'

export interface TrainingListLocation {
  status: TrainingListStatus
  keyword: string
  page: number
  teamId: string
}

const statuses = new Set<string>(['ALL', 'RUNNING', 'PAUSED', 'PENDING', 'NO_ACTIVE_STAGE'])

function normalizeStatus(raw: string | null): TrainingListStatus {
  if (raw === 'IDLE') return 'NO_ACTIVE_STAGE'
  return statuses.has(raw || '') ? raw as TrainingListStatus : 'ALL'
}

export function readTrainingListLocation(params: URLSearchParams, prefix = ''): TrainingListLocation {
  const status = params.get(`${prefix}status`)
  const page = Number(params.get(`${prefix}page`) || '1')
  return {
    status: normalizeStatus(status),
    keyword: (params.get(`${prefix}q`) || '').slice(0, 200),
    page: Number.isSafeInteger(page) && page > 0 && page <= 100000 ? page : 1,
    teamId: params.get(`${prefix}teamId`) || '',
  }
}

export function updateTrainingListLocation(params: URLSearchParams, patch: Partial<TrainingListLocation>, prefix = ''): URLSearchParams {
  const current = readTrainingListLocation(params, prefix)
  const next = { ...current, ...patch }
  if (patch.page === undefined && (patch.status !== undefined || patch.keyword !== undefined || patch.teamId !== undefined)) next.page = 1
  const result = new URLSearchParams(params)
  const entries: Array<[string, string, string]> = [
    ['status', next.status, 'ALL'],
    ['q', next.keyword.trim().slice(0, 200), ''],
    ['page', String(next.page), '1'],
    ['teamId', next.teamId, ''],
  ]
  for (const [name, value, defaultValue] of entries) value === defaultValue ? result.delete(prefix + name) : result.set(prefix + name, value)
  return result
}
