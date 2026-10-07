import { prisma } from '../../../prisma'
import { replicaFreshAfter, replicatedJudgeData, readDatasetManifest } from './judge-data-replica.service'

export async function judgeClusterSnapshot() {
  const now = new Date(), fresh = replicaFreshAfter(now)
  const [nodes, slots, replicas, queue] = await Promise.all([
    prisma.judgeNode.findMany({ orderBy: { judgeId: 'asc' } }),
    prisma.problemTestSetSlot.findMany({ select: { problemId: true, slot: true, datasetManifestHash: true, graphHash: true, datasetObjectCount: true, datasetTotalBytes: true } }),
    prisma.problemTestSetReplica.findMany({ orderBy: [{ judgeId: 'asc' }, { problemId: 'asc' }, { slot: 'asc' }] }),
    prisma.judgeRun.findMany({ where: { status: 'QUEUED' }, select: { id: true, testSetSlot: true, testSetManifestHash: true, Submission: { select: { problemInternalId: true } } } }),
  ])
  const available = new Map(nodes.map(node => [node.judgeId, node.enabled && node.connected && !node.draining && Boolean(node.lastSeenAt && node.lastSeenAt >= fresh)]))
  const ready = replicas.filter(replica => replica.status === 'READY' && replica.heartbeatAt && replica.heartbeatAt >= fresh && available.get(replica.judgeId) && nodes.some(node => node.judgeId === replica.judgeId && (replica.slot === 'STABLE' ? node.allowStable : node.allowEvolving)))
  const key = (problemId: string, slot: string, hash: string) => JSON.stringify([problemId, slot, hash])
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
    schemaVersion: 1, timestamp: now.toISOString(), dataMode: replicatedJudgeData() ? 'replicated' : 'legacy_local',
    alerts, queuedRuns: queue.length, waitingForDataReplica: waiting.length,
    nodes: nodes.map(node => ({ judgeId: node.judgeId, enabled: node.enabled, connected: Boolean(node.connected && node.lastSeenAt && node.lastSeenAt >= fresh), available: Boolean(available.get(node.judgeId)), allowStable: node.allowStable, allowEvolving: node.allowEvolving, contestEligible: node.contestEligible, draining: node.draining, runtimeVersion: node.runtimeVersion, protocolVersion: node.protocolVersion, capabilities: node.capabilities, lastSeenAt: node.lastSeenAt })),
    slots: slots.map(slot => ({ ...slot, datasetTotalBytes: slot.datasetTotalBytes?.toString() ?? null, readyNodes: ready.filter(replica => replica.problemId === slot.problemId && replica.slot === slot.slot && replica.manifestHash === slot.datasetManifestHash).map(replica => replica.judgeId) })),
    replicas: replicas.map(replica => ({ id: replica.id, judgeId: replica.judgeId, problemId: replica.problemId, slot: replica.slot, manifestHash: replica.manifestHash, status: replica.status, expectedObjectCount: replica.expectedObjectCount, expectedBytes: replica.expectedBytes.toString(), verifiedObjectCount: replica.verifiedObjectCount, transferredBytes: replica.transferredBytes.toString(), errorCode: replica.errorCode, heartbeatAt: replica.heartbeatAt, readyAt: replica.readyAt })),
  }
}

export async function contestReplicaReadiness(contestId: string) {
  const [problems, snapshot] = await Promise.all([
    prisma.contestProblem.findMany({ where: { contestId }, select: { canonicalProblemId: true, testSetGraphHash: true } }),
    judgeClusterSnapshot(),
  ])
  const targets = snapshot.nodes.filter(node => node.enabled && node.contestEligible)
  const blockers: Array<{ judgeId: string | null; problemId: string | null; code: string }> = []
  if (replicatedJudgeData()) {
    if (!targets.length) blockers.push({ judgeId: null, problemId: null, code: 'NO_CONTEST_ELIGIBLE_JUDGE' })
    for (const problem of problems) {
      const slot = snapshot.slots.find(item => item.problemId === problem.canonicalProblemId && item.slot === 'STABLE')
      if (!slot || (problem.testSetGraphHash && problem.testSetGraphHash !== slot.graphHash) || !slot.datasetManifestHash || !targets.some(node => slot.readyNodes.includes(node.judgeId))) blockers.push({ judgeId: null, problemId: problem.canonicalProblemId, code: 'CONTEST_STABLE_REPLICA_NOT_READY' })
    }
  }
  return { ready: blockers.length === 0, blockers }
}

export async function currentDatasetManifests() {
  const slots = await prisma.problemTestSetSlot.findMany({ where: { datasetManifestHash: { not: null } }, select: { datasetManifestHash: true } })
  return Promise.all(slots.map(slot => readDatasetManifest(slot.datasetManifestHash!)))
}
