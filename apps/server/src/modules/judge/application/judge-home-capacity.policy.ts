import crypto from 'node:crypto'
import type { JudgeDatasetManifest, JudgeCapacityQuote } from '@carits/oi-manager-judge-protocol'

export const HOME_POLICY_VERSION = 'single-home-v1'
export const GIB = 1024n ** 3n
const MAX_BYTES = (1n << 63n) - 1n
export type HomeBlockedReason = 'HOME_UNASSIGNED' | 'NO_PLACEMENT_CAPACITY' | 'HOME_OFFLINE' | 'DATA_PREPARING' | 'EXECUTION_CAPACITY_BUSY' | 'DATA_CORRUPTED' | 'VOLUME_MISMATCH'
export interface HomeCapacityNode {
  judgeId: string
  enabled: boolean
  connected: boolean
  connectionId: string | null
  processBootId: string | null
  reportedConnectionId: string | null
  reportedProcessBootId: string | null
  draining: boolean
  acceptNewProblems: boolean
  allowStable: boolean
  allowEvolving: boolean
  protocolVersion: number | null
  capabilities: string[]
  expectedDataVolumeId: string | null
  expectedDataMount: string | null
  reportedDataVolumeId: string | null
  reportedDataMount: string | null
  capacityReportedAt: Date | null
  capacityWritable: boolean
  capacityHealthy: boolean
  datasetBudgetBytes: bigint | null
  runtimeScratchReserveBytes: bigint | null
  physicalReserveBytes: bigint | null
  effectiveJudgeSlots: number | null
  reportedTotalBytes: bigint | null
  reportedAvailableBytes: bigint | null
  reportedDatasetUsedBytes: bigint | null
  reportedAvailableInodes: bigint | null
  reservedBytes: bigint
  assignedProblemCount: number
}
function bounded(value: bigint) {
  if (value < 0n || value > MAX_BYTES) throw new Error('CAPACITY_INTEGER_INVALID')
  return value
}
function maximum(...values: bigint[]) { return values.reduce((a, b) => a > b ? a : b) }
function minimum(...values: bigint[]) { return values.reduce((a, b) => a < b ? a : b) }
export function capacityWindow(input: {
  total: bigint; available: bigint; used: bigint; reserved: bigint; budget: bigint
  runtimeReserve: bigint; physicalReserve: bigint
}) {
  Object.values(input).forEach(bounded)
  if (input.total === 0n || input.budget > input.total || input.available > input.total || input.used > input.total) throw new Error('CAPACITY_REPORT_INVALID')
  const reserve = maximum(5n * GIB, (input.total + 9n) / 10n, input.runtimeReserve, input.physicalReserve)
  const growth = (input.budget * 15n + 99n) / 100n
  // F 已含当前实际占用 U，不在物理剩余项再次扣 U。
  const physical = input.available - reserve - input.reserved
  return {
    reserveBytes: reserve, growthBytes: growth,
    newProblemBytes: maximum(0n, minimum(input.budget - growth - input.used - input.reserved, physical)),
    existingProblemBytes: maximum(0n, minimum(input.budget - input.used - input.reserved, physical)),
    newProblemDenominator: input.budget - growth,
  }
}
export function nodeCapacityEligible(node: HomeCapacityNode, now: Date, forNewProblem: boolean) {
  const age = node.capacityReportedAt ? now.getTime() - node.capacityReportedAt.getTime() : Infinity
  return Boolean(node.enabled && node.connected && !node.draining && (!forNewProblem || node.acceptNewProblems)
    && node.allowStable && node.allowEvolving && (node.protocolVersion ?? 0) >= 3
    && node.capabilities.includes('single_home_capacity_v1')
    && node.connectionId && node.connectionId === node.reportedConnectionId
    && node.processBootId && node.processBootId === node.reportedProcessBootId
    && node.expectedDataVolumeId && node.expectedDataVolumeId === node.reportedDataVolumeId
    && node.expectedDataMount && node.expectedDataMount === node.reportedDataMount
    && node.capacityWritable && node.capacityHealthy && age >= 0 && age <= 60_000
    && node.datasetBudgetBytes !== null && node.runtimeScratchReserveBytes !== null && node.physicalReserveBytes !== null
    && node.effectiveJudgeSlots !== null && Number.isInteger(node.effectiveJudgeSlots) && node.effectiveJudgeSlots > 0
    && node.reportedTotalBytes !== null && node.reportedAvailableBytes !== null && node.reportedDatasetUsedBytes !== null
    && node.reportedAvailableInodes !== null && node.reportedAvailableInodes > 0n
    && node.datasetBudgetBytes! > 0n && node.reportedTotalBytes! > 0n
    && node.datasetBudgetBytes! <= node.reportedTotalBytes!
    && node.reportedAvailableBytes! >= 0n && node.reportedAvailableBytes! <= node.reportedTotalBytes!
    && node.reportedDatasetUsedBytes! >= 0n && node.reportedDatasetUsedBytes! <= node.reportedTotalBytes!
    && node.reservedBytes >= 0n && node.runtimeScratchReserveBytes! > 0n && node.physicalReserveBytes! >= 0n)
}
export function availableWindow(node: HomeCapacityNode) {
  return capacityWindow({
    total: node.reportedTotalBytes!, available: node.reportedAvailableBytes!, used: node.reportedDatasetUsedBytes!,
    reserved: node.reservedBytes, budget: node.datasetBudgetBytes!,
    runtimeReserve: node.runtimeScratchReserveBytes!, physicalReserve: node.physicalReserveBytes!,
  })
}
export function chooseProblemHome(problemId: string, requiredPeakBytes: bigint, nodes: HomeCapacityNode[], now = new Date()) {
  bounded(requiredPeakBytes)
  const candidates = nodes.filter(node => nodeCapacityEligible(node, now, true)).map(node => {
    const window = availableWindow(node)
    return {
      node, numerator: node.reportedDatasetUsedBytes! + node.reservedBytes + requiredPeakBytes,
      denominator: window.newProblemDenominator, capacity: window.newProblemBytes,
      tie: crypto.createHash('sha256').update(problemId + '\u0000' + node.judgeId).digest('hex'),
    }
  }).filter(item => item.denominator > 0n && item.capacity >= requiredPeakBytes)
  candidates.sort((a, b) => {
    const delta = a.numerator * b.denominator - b.numerator * a.denominator
    return delta < 0n ? -1 : delta > 0n ? 1 : 0
  })
  const lowest = candidates[0]
  if (!lowest) return null
  // 距最低水位 5 个百分点以内，比较管理者确认的执行槽，不比较 CPU 核数。
  const close = candidates.filter(item => 100n * (item.numerator * lowest.denominator - lowest.numerator * item.denominator)
    <= 5n * item.denominator * lowest.denominator)
  close.sort((a, b) => {
    const delta = BigInt(a.node.assignedProblemCount) * BigInt(b.node.effectiveJudgeSlots!)
      - BigInt(b.node.assignedProblemCount) * BigInt(a.node.effectiveJudgeSlots!)
    return delta < 0n ? -1 : delta > 0n ? 1 : a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0
  })
  return close[0].node
}
export function wholeProblemPeak(manifests: JudgeDatasetManifest[]) {
  if (!manifests.length) throw new Error('DATASET_MANIFEST_REQUIRED')
  const problemId = manifests[0].problemId
  const objects = new Map<string, bigint>()
  let metadataUnits = 0n
  for (const manifest of manifests) {
    if (manifest.problemId !== problemId) throw new Error('DATASET_PROBLEM_MISMATCH')
    for (const file of manifest.files) {
      metadataUnits += BigInt(3 + file.logicalName.split('/').length)
      const size = bounded(BigInt(file.size))
      const old = objects.get(file.objectSha256)
      if (old !== undefined && old !== size) throw new Error('DATASET_OBJECT_SIZE_CONFLICT')
      objects.set(file.objectSha256, size)
    }
  }
  const missingBytes = bounded([...objects.values()].reduce((sum, bytes) => sum + bytes, 0n))
  let largestMissingObjectBytes = 0n
  for (const bytes of objects.values()) if (bytes > largestMissingObjectBytes) largestMissingObjectBytes = bytes
  // 每个逻辑引用及所有父目录保守预算块与 inode，并保留固定清单余量；禁止跨卷复制。
  const metadataBytes = bounded(64n * 1024n ** 2n + metadataUnits * 8192n)
  return { missingBytes, largestMissingObjectBytes, metadataBytes, peakBytes: bounded(missingBytes + largestMissingObjectBytes + metadataBytes) }
}
export function quoteMatches(quote: JudgeCapacityQuote, expected: {
  problemId: string; manifestHash: string; homeEpoch: bigint; connectionId: string; processBootId: string
  dataVolumeId: string; reportSeq: bigint; now: Date
}) {
  return quote.problemId === expected.problemId && quote.manifestHash === expected.manifestHash
    && BigInt(quote.homeEpoch) === expected.homeEpoch && quote.connectionId === expected.connectionId
    && quote.processBootId === expected.processBootId && quote.dataVolumeId === expected.dataVolumeId
    && BigInt(quote.reportSeq) === expected.reportSeq && quote.expiresAt > expected.now.getTime()
    && quote.expiresAt <= expected.now.getTime() + 60_000
}
