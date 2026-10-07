export * from './messages'
export * from './programs'

import type { RegisterMessage } from './messages'

export const JUDGE_PROTOCOL_VERSION = 1
export const JUDGE_PROTOCOL_RANGE = { minimum: 1, maximum: 1 } as const
export const JUDGE_CAPABILITIES = [
  'judge', 'hack', 'data_generation', 'candidate_evaluation',
  'judge_program_verification', 'quality_evaluation_verification',
] as const

export function isCompatibleJudgeRegistration(value: unknown): value is RegisterMessage['payload'] {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return typeof payload.judgeId === 'string' && payload.judgeId.trim().length > 0
    && typeof payload.judgeVersion === 'string' && /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(payload.judgeVersion)
    && typeof payload.protocolVersion === 'number' && Number.isInteger(payload.protocolVersion)
    && payload.protocolVersion >= JUDGE_PROTOCOL_RANGE.minimum
    && payload.protocolVersion <= JUDGE_PROTOCOL_RANGE.maximum
    && Array.isArray(payload.languages) && payload.languages.length > 0
    && payload.languages.every(language => typeof language === 'string' && language.length > 0)
    && Array.isArray(payload.capabilities)
    && JUDGE_CAPABILITIES.every(capability => (payload.capabilities as unknown[]).includes(capability))
}
