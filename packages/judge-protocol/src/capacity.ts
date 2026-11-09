import { parseJudgeExecutionProfile, type JudgeExecutionProfile } from './execution'

// 容量值只使用有界十进制字符串，不能经浮点或 JSON number 折算。
export const MAX_CAPACITY_BYTES = 9223372036854775807n
export const SINGLE_HOME_CAPABILITY = 'single_home_capacity_v1'
export const SINGLE_HOME_INVENTORY_CAPABILITY = 'single_home_inventory_v1'
export interface JudgeCapacityReport {
  execution?: JudgeExecutionProfile | null
  connectionId: string
  processBootId: string
  dataVolumeId: string
  dataMount: string
  reportSeq: string
  totalBytes: string
  availableBytes: string
  datasetUsedBytes: string
  availableInodes: string
  writable: boolean
  healthy: boolean
  unsettledReservations: string[]
}
export interface JudgeCapacityQuote {
  quoteId: string
  problemId: string
  manifestHash: string
  homeEpoch: string
  connectionId: string
  processBootId: string
  dataVolumeId: string
  reportSeq: string
  expiresAt: number
  missingBytes: string
  largestMissingObjectBytes: string
  metadataBytes: string
  peakBytes: string
}
export interface JudgeCapacityReceipt {
  reservationToken: string
  operationId: string
  disposition: 'completed' | 'cancelled'
  writesStopped: true
  temporaryFilesAccounted: true
  report: JudgeCapacityReport
}
export interface JudgeHomeTaskReference {
  homeJudgeId: string
  homeEpoch: string
  connectionId: string
  processBootId: string
  dataVolumeId: string
}
export function capacityInteger(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)) throw new Error('CAPACITY_INTEGER_INVALID')
  const parsed = BigInt(value)
  if (parsed > MAX_CAPACITY_BYTES) throw new Error('CAPACITY_INTEGER_INVALID')
  return parsed
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('CAPACITY_PAYLOAD_INVALID')
  return value as Record<string, unknown>
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)) throw new Error('CAPACITY_IDENTITY_INVALID')
  return value
}
function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('CAPACITY_PAYLOAD_INVALID')
  return value
}
export function parseJudgeCapacityReport(value: unknown): JudgeCapacityReport {
  const item = object(value)
  const total = capacityInteger(item.totalBytes)
  const available = capacityInteger(item.availableBytes)
  const used = capacityInteger(item.datasetUsedBytes)
  const sequence = capacityInteger(item.reportSeq)
  capacityInteger(item.availableInodes)
  if (total === 0n || available > total || used > total || sequence === 0n) throw new Error('CAPACITY_REPORT_INVALID')
  if (typeof item.dataMount !== 'string' || !item.dataMount.startsWith('/') || item.dataMount.length > 1024
    || item.dataMount.includes('\u0000') || item.dataMount.split('/').includes('..')) throw new Error('CAPACITY_MOUNT_INVALID')
  if (!Array.isArray(item.unsettledReservations) || item.unsettledReservations.length > 1000) throw new Error('CAPACITY_REPORT_INVALID')
  const reservations = item.unsettledReservations.map(identity)
  if (new Set(reservations).size !== reservations.length) throw new Error('CAPACITY_REPORT_INVALID')
  return {
    connectionId: identity(item.connectionId), processBootId: identity(item.processBootId),
    dataVolumeId: identity(item.dataVolumeId), dataMount: item.dataMount,
    reportSeq: String(sequence), totalBytes: String(total), availableBytes: String(available),
    datasetUsedBytes: String(used), availableInodes: String(item.availableInodes),
    writable: flag(item.writable), healthy: flag(item.healthy), unsettledReservations: reservations,
    ...(item.execution === undefined ? {} : { execution: item.execution === null ? null : parseJudgeExecutionProfile(item.execution) }),
  }
}
export function parseJudgeCapacityQuote(value: unknown): JudgeCapacityQuote {
  const item = object(value)
  const missing = capacityInteger(item.missingBytes)
  const largest = capacityInteger(item.largestMissingObjectBytes)
  const metadata = capacityInteger(item.metadataBytes)
  const peak = capacityInteger(item.peakBytes)
  if (capacityInteger(item.homeEpoch) === 0n || capacityInteger(item.reportSeq) === 0n
    || largest > missing || peak < missing + largest + metadata
    || typeof item.expiresAt !== 'number' || !Number.isSafeInteger(item.expiresAt) || item.expiresAt <= 0
    || typeof item.manifestHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.manifestHash)) throw new Error('CAPACITY_QUOTE_INVALID')
  return {
    quoteId: identity(item.quoteId), problemId: identity(item.problemId), manifestHash: item.manifestHash,
    homeEpoch: String(item.homeEpoch), connectionId: identity(item.connectionId),
    processBootId: identity(item.processBootId), dataVolumeId: identity(item.dataVolumeId),
    reportSeq: String(item.reportSeq), expiresAt: item.expiresAt, missingBytes: String(missing),
    largestMissingObjectBytes: String(largest), metadataBytes: String(metadata), peakBytes: String(peak),
  }
}
export function parseJudgeCapacityReceipt(value: unknown): JudgeCapacityReceipt {
  const item = object(value)
  if (!['completed', 'cancelled'].includes(String(item.disposition))
    || item.writesStopped !== true || item.temporaryFilesAccounted !== true) throw new Error('CAPACITY_RECEIPT_INVALID')
  return {
    reservationToken: identity(item.reservationToken), operationId: identity(item.operationId),
    disposition: item.disposition as JudgeCapacityReceipt['disposition'],
    writesStopped: true, temporaryFilesAccounted: true, report: parseJudgeCapacityReport(item.report),
  }
}
