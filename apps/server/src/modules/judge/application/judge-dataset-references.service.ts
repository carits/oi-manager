import { Prisma, type PrismaClient } from '@prisma/client'
import { DATASET_REFERENCES_CAPABILITY, parseDatasetReferenceInventory, verifyJudgeDatasetManifest,
  type JudgeDatasetReplicaInventoryEntry, type JudgeDatasetReferenceSnapshot, type JudgeDatasetReleasedTaskPin } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import { originalDatasetClaimEnded } from './judge-task-pin-recovery.service'

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
function uncertain(): never { throw new Error('DATA_GC_UNCERTAIN') }

/** 只读、一致性快照；未知关联不是“没有引用”，而是禁止清理。 */
export async function collectDatasetReferences(judgeId: string, connectionId: string, input: unknown,
  inventory: JudgeDatasetReplicaInventoryEntry[], sequence: number, database: PrismaClient = prisma): Promise<JudgeDatasetReferenceSnapshot> {
  const reference = parseDatasetReferenceInventory(input)
  if (!Number.isSafeInteger(sequence) || sequence < 1 || reference.connectionId !== connectionId) uncertain()
  return database.$transaction(async tx => {
    const node = await tx.judgeNode.findUnique({ where: { judgeId } })
    if (!node?.connected || node.connectionId !== connectionId || node.processBootId !== reference.processBootId
      || !node.capabilities.includes(DATASET_REFERENCES_CAPABILITY) || !node.expectedDataVolumeId
      || node.expectedDataVolumeId !== reference.dataVolumeId || node.reportedDataVolumeId !== reference.dataVolumeId
      || !node.capacityHealthy || !node.capacityWritable || !node.lastSeenAt || node.lastSeenAt.getTime() < Date.now() - 60_000
      || node.reportedConnectionId !== connectionId || node.reportedProcessBootId !== reference.processBootId
      || !node.capacityReportedAt || node.capacityReportedAt.getTime() > Date.now()
      || node.capacityReportedAt.getTime() < Date.now() - 60_000) uncertain()
    const homes = await tx.problemJudgeHome.findMany({ where: { judgeId }, select: { problemId: true, homeEpoch: true } })
    if (homes.length > 100_000) uncertain()
    const problemIds = homes.map(home => home.problemId), owned = new Set(problemIds)
    const replicas = await tx.problemTestSetReplica.findMany({ where: { judgeId, problemId: { in: problemIds } },
      select: { id: true, problemId: true, slot: true, manifestHash: true, graphHash: true } })
    if (replicas.length > 100_000 || inventory.length > 100_000) uncertain()
    const known = new Map(replicas.map(replica => [replica.id, replica]))
    const problemHashes = new Map<string, Set<string>>(), graphs = new Map<string, Set<string>>()
    for (const replica of replicas) {
      if (!digest(replica.manifestHash) || !digest(replica.graphHash)) uncertain()
      const values = problemHashes.get(String(replica.problemId)) ?? new Set<string>()
      values.add(replica.manifestHash); problemHashes.set(String(replica.problemId), values)
      const key = JSON.stringify([replica.problemId, replica.slot, replica.graphHash])
      const graph = graphs.get(key) ?? new Set<string>(); graph.add(replica.manifestHash); graphs.set(key, graph)
    }
    const inventoryHashes = new Set<string>(), inventoryIds = new Set<string>()
    for (const item of inventory) {
      const row = known.get(item.replicaId)
      if (!row || !['missing', 'syncing', 'verifying', 'ready', 'failed', 'corrupted', 'stale'].includes(item.status)
        || inventoryIds.has(item.replicaId) || row.problemId !== Number(item.problemId) || row.slot !== item.slot
        || row.manifestHash !== item.manifestHash) uncertain()
      inventoryIds.add(item.replicaId); inventoryHashes.add(item.manifestHash)
    }
    const protectedHashes = new Set<string>(), objects = new Map<string, { problemId: string; sha256: string }>()
    const protectHash = (problemId: string | number, hash: unknown) => {
      const numericProblemId = Number(problemId)
      if (!owned.has(numericProblemId) || !digest(hash) || !problemHashes.get(String(numericProblemId))?.has(hash)) uncertain()
      protectedHashes.add(hash)
    }
    const protectGraph = (problemId: string | number, slot: string, graphHash: unknown) => {
      if (!digest(graphHash)) uncertain()
      const values = graphs.get(JSON.stringify([problemId, slot, graphHash]))
      if (!values?.size) uncertain()
      for (const hash of values) protectedHashes.add(hash)
    }
    const protectObject = (problemId: string | number, sha256: unknown) => {
      const numericProblemId = Number(problemId)
      if (!owned.has(numericProblemId) || !digest(sha256)) uncertain()
      const problemKey = String(numericProblemId)
      objects.set(problemKey + ':' + sha256, { problemId: problemKey, sha256 })
    }
    const slots = await tx.problemTestSetSlot.findMany({ where: { problemId: { in: problemIds } },
      select: { problemId: true, slot: true, datasetManifestHash: true, graphHash: true, fencingToken: true } })
    const slotMap = new Map(slots.map(slot => [JSON.stringify([slot.problemId, slot.slot]), slot]))
    for (const slot of slots) if (slot.datasetManifestHash) protectHash(slot.problemId, slot.datasetManifestHash)
    const readers = await tx.problemTestSetReader.findMany({ where: { problemId: { in: problemIds }, status: 'ACTIVE' },
      select: { problemId: true, slot: true, fencingToken: true } })
    for (const reader of readers) {
      const slot = slotMap.get(JSON.stringify([reader.problemId, reader.slot]))
      // 租约到期不等于释放；旧 fence 的未知读者必须人工/恢复任务核对。
      if (!slot || reader.fencingToken !== slot.fencingToken || !slot.datasetManifestHash) uncertain()
      protectHash(reader.problemId, slot.datasetManifestHash)
    }
    const runs = await tx.judgeRun.findMany({ where: { status: { in: ['QUEUED', 'RUNNING'] }, Submission: { problemInternalId: { in: problemIds.map(String) } } },
      select: { testSetManifestHash: true, Submission: { select: { problemInternalId: true } } } })
    for (const run of runs) if (run.testSetManifestHash) protectHash(run.Submission.problemInternalId!, run.testSetManifestHash)
    const contests = await tx.contestProblem.findMany({ where: { canonicalProblemId: { in: problemIds }, testSetGraphHash: { not: null },
      OR: [{ testSetReaderId: { not: null } }, { Contest: { finalizationStatus: { not: 'FINALIZED' } } }] },
      select: { canonicalProblemId: true, testSetSlot: true, testSetGraphHash: true } })
    for (const contest of contests) protectGraph(contest.canonicalProblemId!, contest.testSetSlot, contest.testSetGraphHash)
    const writers = await tx.problemTestSetWriter.findMany({ where: { problemId: { in: problemIds }, status: { notIn: ['SUCCEEDED', 'FAILED', 'CANCELLED'] } },
      select: { problemId: true, slot: true, datasetManifestHash: true, datasetManifest: true } })
    for (const writer of writers) {
      if (!writer.datasetManifestHash) continue
      if (!writer.datasetManifest || !await verifyJudgeDatasetManifest(writer.datasetManifest)) uncertain()
      const manifest = writer.datasetManifest as unknown as { problemId: string; slot: string; manifestHash: string; files: Array<{ objectSha256: string }> }
      if (Number(manifest.problemId) !== writer.problemId || manifest.slot !== writer.slot || manifest.manifestHash !== writer.datasetManifestHash) uncertain()
      // Writer 尚未建立 placement 时，清单可尚未在库存中，SHA 对象仍受保护。
      protectedHashes.add(manifest.manifestHash)
      for (const file of manifest.files) protectObject(writer.problemId, file.objectSha256)
    }
    const hacks = await tx.problemHackAttempt.findMany({ where: { problemId: { in: problemIds }, status: { in: ['queuing', 'judging', 'finalizing'] } },
      select: { problemId: true, baseSlot: true, baseGraphHash: true, inputSha256: true, outputSha256: true } })
    for (const hack of hacks) {
      if (hack.baseGraphHash) protectGraph(hack.problemId, hack.baseSlot, hack.baseGraphHash)
      if (hack.inputSha256) protectObject(hack.problemId, hack.inputSha256)
      if (hack.outputSha256) protectObject(hack.problemId, hack.outputSha256)
    }
    const generation = await tx.problemDataGenerationJob.findMany({ where: { problemId: { in: problemIds }, status: { in: ['queued', 'running', 'finalizing'] } },
      select: { problemId: true, baseTestSetGraphHash: true } })
    for (const job of generation) if (job.baseTestSetGraphHash) protectGraph(job.problemId, 'EVOLVING', job.baseTestSetGraphHash)
    const candidateRuns = await tx.candidateEvaluationRun.findMany({ where: { problemId: { in: problemIds.map(String) }, status: { in: ['queued', 'running'] } }, select: { candidateId: true } })
    const candidates = await tx.testcaseCandidate.findMany({ where: { problemId: { in: problemIds },
      OR: [{ status: { notIn: ['PROMOTED', 'REDUNDANT', 'REJECTED', 'FAILED', 'STALE', 'EXPIRED'] } },
        { isProtected: true }, { protectedUntil: { gt: new Date() } },
        { id: { in: candidateRuns.map(run => run.candidateId) } }] },
      select: { id: true, problemId: true, baseSlot: true, baseGraphHash: true, inputSha256: true, outputSha256: true } })
    if (candidateRuns.some(run => !candidates.some(candidate => candidate.id === run.candidateId))) uncertain()
    for (const candidate of candidates) {
      if (candidate.baseGraphHash) protectGraph(candidate.problemId, candidate.baseSlot, candidate.baseGraphHash)
      protectObject(candidate.problemId, candidate.inputSha256); protectObject(candidate.problemId, candidate.outputSha256)
    }
    const quality = await tx.qualityEvaluationJob.findMany({ where: { problemId: { in: problemIds }, OR: [
      { status: { in: ['QUEUED', 'RUNNING'] } }, { verificationStatus: { in: ['pending', 'running'] }, status: { not: 'FAILED' } }] },
      select: { problemId: true, slot: true, graphHash: true, inputSnapshot: true } })
    for (const job of quality) {
      const snapshot = job.inputSnapshot as { testSet?: { datasetManifestHash?: unknown } }
      if (snapshot?.testSet?.datasetManifestHash) protectHash(job.problemId, snapshot.testSet.datasetManifestHash)
      else protectGraph(job.problemId, job.slot, job.graphHash)
    }
    const promotions = await tx.problemTestSetPromotionJob.findMany({ where: { problemId: { in: problemIds }, status: { notIn: ['succeeded', 'failed', 'validation_failed'] } },
      select: { problemId: true, evolvingGraphHash: true } })
    for (const job of promotions) protectGraph(job.problemId, 'EVOLVING', job.evolvingGraphHash)
    if (protectedHashes.size > 100_000 || objects.size > 100_000) uncertain()
    const unreferenced = [...inventoryHashes].filter(hash => !protectedHashes.has(hash)).sort()
    const unreferencedSet = new Set(unreferenced)
    const releasedTaskLeaseIds: string[] = []
    const releasedTaskPins: JudgeDatasetReleasedTaskPin[] = []
    for (const pin of reference.taskPins) {
      if (!owned.has(Number(pin.problemId)) || !replicas.some(row => row.problemId === Number(pin.problemId) && row.slot === pin.slot && row.manifestHash === pin.manifestHash)) uncertain()
      const home = homes.find(home => home.problemId === Number(pin.problemId))
      if (home && pin.binding?.home.homeJudgeId === judgeId && pin.binding.home.homeEpoch === home.homeEpoch.toString()
        && pin.binding.home.dataVolumeId === reference.dataVolumeId && await originalDatasetClaimEnded(tx, pin)) {
        releasedTaskPins.push({ leaseId: pin.leaseId, problemId: pin.problemId, slot: pin.slot, manifestHash: pin.manifestHash,
          binding: pin.binding, sandboxGenerationId: pin.sandboxGenerationId!, pinDigest: pin.pinDigest!,
          currentHome: { homeJudgeId: judgeId, homeEpoch: home.homeEpoch.toString(), connectionId,
            processBootId: reference.processBootId, dataVolumeId: reference.dataVolumeId } })
        // 当前槽等根集合仍保护清单；解除原任务占用不意味着删除现用数据。
      } else if (!pin.binding && pin.ownerStopped && unreferencedSet.has(pin.manifestHash)) releasedTaskLeaseIds.push(pin.leaseId)
      else protectedHashes.add(pin.manifestHash)
    }
    return { complete: true, sessionId: connectionId, processBootId: reference.processBootId, dataVolumeId: reference.dataVolumeId,
      sequence, expiresAt: Date.now() + 45_000, protectedManifestHashes: [...protectedHashes].sort(),
      unreferencedManifestHashes: unreferenced.filter(hash => !protectedHashes.has(hash)),
      protectedObjects: [...objects.values()].sort((a, b) => (a.problemId + a.sha256).localeCompare(b.problemId + b.sha256)),
      releasedTaskLeaseIds: releasedTaskLeaseIds.sort(), releasedTaskPins: releasedTaskPins.sort((a, b) => a.leaseId.localeCompare(b.leaseId)) }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 })
}
