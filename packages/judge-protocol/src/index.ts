export * from './messages'
export * from './programs'
export * from './dataset'
export * from './capacity'
export * from './references'
export * from './execution'

import type { RegisterMessage } from './messages'

import { SINGLE_HOME_CAPABILITY, SINGLE_HOME_INVENTORY_CAPABILITY } from './capacity'
export { SINGLE_HOME_CAPABILITY, SINGLE_HOME_INVENTORY_CAPABILITY } from './capacity'
export * from './inventory'
export const JUDGE_PROTOCOL_VERSION = 3
// 自带验证快照的编译、预检可在没有题目数据卷归属的会话中执行。
export const FIXTURE_EXECUTION = 'program_verification_fixtures_v1'
export const CROSS_STANDARD_CAPABILITY = 'cross_standard_v1'
export const STANDARD_PROGRAM_FILE_IO_CAPABILITY = 'standard_program_file_io_v1'
export const INTERACTIVE_STD_PREFLIGHT_CAPABILITY = 'interactive_std_preflight_v1'
export const STD_FIXTURE_CHECKER_CAPABILITY = 'std_fixture_checker_v1'
export const JUDGE_PROTOCOL_RANGE = { minimum: 1, maximum: 3 } as const
export const JUDGE_CAPABILITIES = [
  'judge', 'hack', 'data_generation', 'candidate_evaluation',
  'judge_program_verification', 'quality_evaluation_verification',
] as const

export const JUDGE_OPTIONAL_CAPABILITIES = [
  'dataset_replication_v1', SINGLE_HOME_INVENTORY_CAPABILITY, STANDARD_PROGRAM_FILE_IO_CAPABILITY,
  INTERACTIVE_STD_PREFLIGHT_CAPABILITY, STD_FIXTURE_CHECKER_CAPABILITY, FIXTURE_EXECUTION,
] as const
export const JUDGE_DATASET_REPLICATION_CAPABILITY = JUDGE_OPTIONAL_CAPABILITIES[0]

export function supportsDatasetReplication(value: unknown): value is RegisterMessage['payload'] {
  return isCompatibleJudgeRegistration(value)
    && value.protocolVersion >= 2
    && value.capabilities.includes(JUDGE_DATASET_REPLICATION_CAPABILITY)
}

export function supportsSingleHomeCapacity(value: unknown): value is RegisterMessage['payload'] {
  return supportsDatasetReplication(value) && value.protocolVersion >= 3
    && value.capabilities.includes(SINGLE_HOME_CAPABILITY)
    && typeof value.processBootId === 'string' && /^[a-f0-9-]{36}$/.test(value.processBootId)
}

export function supportsSingleHomeInventory(value: unknown): value is RegisterMessage['payload'] {
  return isCompatibleJudgeRegistration(value)
    && value.protocolVersion >= 3
    && value.capabilities.includes(SINGLE_HOME_INVENTORY_CAPABILITY)
    && typeof value.processBootId === 'string' && /^[a-f0-9-]{36}$/.test(value.processBootId)
}

export function isCompatibleJudgeRegistration(value: unknown): value is RegisterMessage['payload'] {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return typeof payload.judgeId === 'string' && payload.judgeId.trim().length > 0
    && typeof payload.judgeVersion === 'string' && /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(payload.judgeVersion)
    && (payload.releaseId === undefined || typeof payload.releaseId === 'string' && /^[a-f0-9]{64}$/.test(payload.releaseId))
    && typeof payload.protocolVersion === 'number' && Number.isInteger(payload.protocolVersion)
    && payload.protocolVersion >= JUDGE_PROTOCOL_RANGE.minimum
    && payload.protocolVersion <= JUDGE_PROTOCOL_RANGE.maximum
    && Array.isArray(payload.languages) && payload.languages.length > 0
    && payload.languages.every(language => typeof language === 'string' && language.length > 0)
    && Array.isArray(payload.capabilities)
    && JUDGE_CAPABILITIES.every(capability => (payload.capabilities as unknown[]).includes(capability))
}
