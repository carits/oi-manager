import { prisma } from '../../../prisma'
import { contestHomeReadiness } from './contest-home-readiness.service'
import { singleHomeMode } from './judge-home-capacity.service'
import { nodeCapacityEligible, availableWindow } from './judge-home-capacity.policy'
import { replicaFreshAfter, replicatedJudgeData, readDatasetManifest } from './judge-data-replica.service'

export function clusterNodeAvailable(node: Parameters<typeof nodeCapacityEligible>[0] & {
  budgetApprovedAt: Date | null; lastSeenAt: Date | null
}, strict: boolean, now: Date, fresh: Date) {
  return strict ? Boolean(node.budgetApprovedAt && nodeCapacityEligible(node, now, false))
    : node.enabled && node.connected && !node.draining && Boolean(node.lastSeenAt && node.lastSeenAt >= fresh)
}

export async function judgeClusterSnapshot() {
  const now = new Date(), fresh = replicaFreshAfter(now)
  const [nodes, slots, replicas, queue, homes] = await Promise.all([
    prisma.judgeNode.findMany({ orderBy: { judgeId: 'asc' } }),
    prisma.problemTestSetSlot.findMany({ select: { problemId: true, slot: true, datasetManifestHash: true, graphHash: true, datasetObjectCount: true, datasetTotalBytes: true } }),
    prisma.problemTestSetReplica.findMany({ orderBy: [{ judgeId: 'asc' }, { problemId: 'asc' }, { slot: 'asc' }] }),
    prisma.judgeRun.findMany({ where: { status: 'QUEUED' }, select: { id: true, testSetSlot: true, testSetManifestHash: true, Submission: { select: { problemInternalId: true } } } }),
    prisma.problemJudgeHome.findMany({ select: { problemId: true, judgeId: true, homeEpoch: true } }),
  ])
  const strict = singleHomeMode() === 'strict'
  const capacityNodes = nodes.map(node => ({ ...node,
    reservedBytes: replicas.filter(replica => replica.judgeId === node.judgeId && ['HELD', 'SETTLING'].includes(replica.reservationState ?? '')).reduce((total, replica) => total + replica.reservedBytes, 0n),
    assignedProblemCount: homes.filter(home => home.judgeId === node.judgeId).length,
  }))
  const available = new Map(capacityNodes.map(node => [node.judgeId, clusterNodeAvailable(node, strict, now, fresh)]))
  const ready = replicas.filter(replica => {
    const node = nodes.find(node => node.judgeId === replica.judgeId), home = homes.find(home => home.problemId === replica.problemId)
    return replica.status === 'READY' && replica.heartbeatAt && replica.heartbeatAt <= now && replica.heartbeatAt >= (strict ? new Date(now.getTime() - 60_000) : fresh)
      && available.get(replica.judgeId) && node && (replica.slot === 'STABLE' ? node.allowStable : node.allowEvolving)
      && (!strict || home?.judgeId === replica.judgeId && home.homeEpoch === replica.homeEpoch && replica.readyAt
        && replica.verifiedObjectCount === replica.expectedObjectCount && replica.readyConnectionId === node.connectionId
        && replica.readyProcessBootId === node.processBootId && replica.readyDataVolumeId === node.expectedDataVolumeId)
  })
  const key = (problemId: string | number, slot: string, hash: string) => JSON.stringify([problemId, slot, hash])
  const readyKeys = new Set(ready.map(replica => key(replica.problemId, replica.slot, replica.manifestHash)))
  const waiting = replicatedJudgeData() ? queue.filter(run => !run.Submission.problemInternalId || !run.testSetSlot || !run.testSetManifestHash || !readyKeys.has(key(run.Submission.problemInternalId, run.testSetSlot, run.testSetManifestHash))) : []
  const missing = slots.filter(slot => !slot.datasetManifestHash || !readyKeys.has(key(slot.problemId, slot.slot, slot.datasetManifestHash)))
  const alerts: string[] = []
  if (!nodes.some(node => available.get(node.judgeId))) alerts.push('NO_AVAILABLE_JUDGE')
  if (replicatedJudgeData()) {
    if (missing.some(slot => slot.slot === 'STABLE')) alerts.push('STABLE_REPLICA_NOT_READY')
    if (waiting.length) alerts.push('WAITING_FOR_DATA_REPLICA')
    if (replicas.some(replica => replica.status === 'CORRUPTED')) alerts.push('REPLICA_CORRUPTED')
    if (replicas.some(replica => replica.status === 'FAILED')) alerts.push('REPLICA_SYNC_FAILED')
  }
  return {
    schemaVersion: 2, homeMode: singleHomeMode(), timestamp: now.toISOString(), dataMode: replicatedJudgeData() ? 'replicated' : 'legacy_local',
    alerts, queuedRuns: queue.length, waitingForDataReplica: waiting.length,
    nodes: nodes.map(node => ({ judgeId: node.judgeId, enabled: node.enabled, connected: Boolean(node.connected && node.lastSeenAt && node.lastSeenAt >= fresh), available: Boolean(available.get(node.judgeId)), allowStable: node.allowStable, allowEvolving: node.allowEvolving, contestEligible: node.contestEligible, draining: node.draining, runtimeVersion: node.runtimeVersion, protocolVersion: node.protocolVersion, capabilities: node.capabilities, lastSeenAt: node.lastSeenAt })),
    homeCapacity: capacityNodes.map(node => {
      const window = nodeCapacityEligible(node, now, false) ? availableWindow(node) : null
      return { judgeId: node.judgeId, acceptNewProblems: node.acceptNewProblems, expectedDataVolumeId: node.expectedDataVolumeId,
        reportedDataVolumeId: node.reportedDataVolumeId, volumeHealthy: node.capacityHealthy, volumeWritable: node.capacityWritable,
        capacityReportedAt: node.capacityReportedAt, effectiveJudgeSlots: node.effectiveJudgeSlots, budgetApprovedAt: node.budgetApprovedAt,
        datasetBudgetBytes: node.datasetBudgetBytes?.toString() ?? null, datasetUsedBytes: node.reportedDatasetUsedBytes?.toString() ?? null,
        availableBytes: node.reportedAvailableBytes?.toString() ?? null, reservedBytes: node.reservedBytes.toString(),
        newProblemCapacityBytes: window?.newProblemBytes.toString() ?? null, updateHeadroomBytes: window?.existingProblemBytes.toString() ?? null,
        assignedProblemCount: node.assignedProblemCount,
        blockedSubmissionCount: waiting.filter(run => homes.some(home => home.judgeId === node.judgeId && home.problemId === Number(run.Submission.problemInternalId))).length }
    }),
    homes: homes.map(home => ({ problemId: home.problemId, judgeId: home.judgeId, homeEpoch: home.homeEpoch.toString() })),
    slots: slots.map(slot => ({ ...slot, datasetTotalBytes: slot.datasetTotalBytes?.toString() ?? null, readyNodes: ready.filter(replica => replica.problemId === slot.problemId && replica.slot === slot.slot && replica.manifestHash === slot.datasetManifestHash).map(replica => replica.judgeId) })),
    replicas: replicas.map(replica => ({ homeReady: Boolean(ready.includes(replica)
      && homes.some(home => home.problemId === replica.problemId && home.judgeId === replica.judgeId && home.homeEpoch === replica.homeEpoch)
      && capacityNodes.some(node => node.judgeId === replica.judgeId && nodeCapacityEligible(node, now, false)
        && replica.readyConnectionId === node.connectionId && replica.readyProcessBootId === node.processBootId
        && replica.readyDataVolumeId === node.expectedDataVolumeId)),
      reservationState: replica.reservationState, homeEpoch: replica.homeEpoch?.toString() ?? null, id: replica.id, judgeId: replica.judgeId, problemId: replica.problemId, slot: replica.slot, manifestHash: replica.manifestHash, status: replica.status, expectedObjectCount: replica.expectedObjectCount, expectedBytes: replica.expectedBytes.toString(), verifiedObjectCount: replica.verifiedObjectCount, transferredBytes: replica.transferredBytes.toString(), errorCode: replica.errorCode, heartbeatAt: replica.heartbeatAt, readyAt: replica.readyAt })),
  }
}

export async function contestReplicaReadiness(contestId: number, plan?: unknown) {
  return contestHomeReadiness(contestId, plan)
}

export async function currentDatasetManifests() {
  const slots = await prisma.problemTestSetSlot.findMany({ where: { datasetManifestHash: { not: null } }, select: { datasetManifestHash: true } })
  return Promise.all(slots.map(slot => readDatasetManifest(slot.datasetManifestHash!)))
}
