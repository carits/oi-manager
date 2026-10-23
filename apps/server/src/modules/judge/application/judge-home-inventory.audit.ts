import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '../../../prisma'

export interface HomeInventoryEvidence {
  judgeId: string
  problemIds: Array<string | number>
  dataVolumeId: string
  connectionId: string
  processBootId: string
  complete: boolean
}
export function compareHomeInventory(input: HomeInventoryEvidence[]) {
  const holders = new Map<number, Set<string>>()
  const volumes = new Map<string, Set<string>>()
  const incomplete: string[] = []
  for (const inventory of input) {
    if (!inventory.complete) incomplete.push(inventory.judgeId)
    if (!inventory.judgeId || !inventory.dataVolumeId || !inventory.connectionId || !inventory.processBootId) {
      throw new Error('HOME_INVENTORY_EVIDENCE_INVALID')
    }
    if (!volumes.has(inventory.dataVolumeId)) volumes.set(inventory.dataVolumeId, new Set())
    volumes.get(inventory.dataVolumeId)!.add(inventory.judgeId)
    for (const rawProblemId of new Set(inventory.problemIds)) {
      const problemId = Number(rawProblemId)
      if (!problemId) throw new Error('HOME_INVENTORY_EVIDENCE_INVALID')
      if (!holders.has(problemId)) holders.set(problemId, new Set())
      holders.get(problemId)!.add(inventory.judgeId)
    }
  }
  return {
    conflicts: [...holders].filter(([, nodes]) => nodes.size > 1).map(([problemId, nodes]) => ({ problemId, judgeIds: [...nodes].sort() })),
    duplicatedVolumes: [...volumes].filter(([, nodes]) => nodes.size > 1).map(([dataVolumeId, nodes]) => ({ dataVolumeId, judgeIds: [...nodes].sort() })),
    incomplete: [...new Set(incomplete)].sort(),
  }
}
export async function auditSingleHomeInventory(database: PrismaClient = prisma) {
  return database.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    const [problems, homes, replicas, nodes] = await Promise.all([
      tx.problem.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
      tx.problemJudgeHome.findMany({ orderBy: { problemId: 'asc' } }),
      tx.problemTestSetReplica.findMany({ select: { id: true, problemId: true, judgeId: true, homeEpoch: true, reservationState: true, reservationToken: true, reservedBytes: true } }),
      tx.judgeNode.findMany({ select: {
        judgeId: true, expectedDataVolumeId: true, reportedDataVolumeId: true,
        capacityReportedAt: true, processBootId: true, connectionId: true,
      } }),
    ])
    const byProblem = new Map(homes.map(home => [home.problemId, home]))
    const holders = new Map<number, Set<string>>()
    for (const row of replicas) {
      if (!holders.has(row.problemId)) holders.set(row.problemId, new Set())
      holders.get(row.problemId)!.add(row.judgeId)
    }
    const violations = replicas.filter(row => {
      const home = byProblem.get(row.problemId)
      return home && (home.judgeId !== row.judgeId || home.homeEpoch !== row.homeEpoch)
    })
    return {
      schemaVersion: 1, readOnly: true, generatedAt: new Date().toISOString(),
      problemCount: problems.length, homeCount: homes.length, placementCount: replicas.length,
      unassignedProblemIds: problems.filter(problem => !byProblem.has(problem.id)).map(problem => problem.id),
      placementConflicts: [...holders].filter(([, ids]) => ids.size > 1).map(([problemId, ids]) => ({ problemId, judgeIds: [...ids].sort() })),
      constraintViolations: violations.map(row => ({ id: row.id, problemId: row.problemId, judgeId: row.judgeId })),
      nodes, unsettledReservations: replicas.filter(row => row.reservationState === 'HELD' || row.reservationState === 'SETTLING')
        .map(row => ({ id: row.id, judgeId: row.judgeId, token: row.reservationToken, reservedBytes: String(row.reservedBytes) })),
      // 数据库放置不是磁盘库存证据；没有当前认证会话的完整清单，不能执行导入。
      physicalInventoryVerified: false, importAllowed: false,
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}

export interface ReleaseDataEvidence {
  releaseId: string | null
  commit: string | null
  servicePaths: Array<{ service: string; path: string; pid: string | null }>
  judgeNodes: Array<{ judgeId: string; connectionId: string | null; processBootId: string | null; connected: boolean }>
  readyReplicas: Array<{ problemId: number; slot: string; manifestHash: string; judgeId: string; connectionId: string | null; processBootId: string | null; dataVolumeId: string | null }>
}

export function compareReleaseDataEvidence(input: ReleaseDataEvidence) {
  const errors: string[] = []
  if (!input.releaseId) errors.push('RELEASE_ID_MISSING')
  if (!input.commit) errors.push('RELEASE_COMMIT_MISSING')
  const activeNodes = input.judgeNodes.filter(node => node.connected)
  for (const node of activeNodes) {
    if (!node.connectionId || !node.processBootId) errors.push('JUDGE_SESSION_MISSING:' + node.judgeId)
  }
  for (const replica of input.readyReplicas) {
    const node = input.judgeNodes.find(item => item.judgeId === replica.judgeId)
    if (!node || !node.connected || node.connectionId !== replica.connectionId || node.processBootId !== replica.processBootId)
      errors.push('REPLICA_SESSION_MISMATCH:' + replica.problemId + ':' + replica.slot + ':' + replica.judgeId)
  }
  return { schemaVersion: 1, ready: errors.length === 0, errors }
}

export async function auditReleaseDataReconciliation(database: PrismaClient = prisma) {
  return database.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    const [nodes, replicas] = await Promise.all([
      tx.judgeNode.findMany({ select: { judgeId: true, connected: true, connectionId: true, processBootId: true } }),
      tx.problemTestSetReplica.findMany({ where: { status: 'READY' }, select: { problemId: true, slot: true, manifestHash: true, judgeId: true, readyConnectionId: true, readyProcessBootId: true, readyDataVolumeId: true } }),
    ])
    const evidence: ReleaseDataEvidence = {
      releaseId: process.env.RELEASE_ID || process.env.OI_RELEASE_ID || null,
      commit: process.env.RELEASE_COMMIT || process.env.OI_RELEASE_COMMIT || null,
      servicePaths: [],
      judgeNodes: nodes,
      readyReplicas: replicas.map(row => ({ problemId: row.problemId, slot: row.slot, manifestHash: row.manifestHash, judgeId: row.judgeId, connectionId: row.readyConnectionId, processBootId: row.readyProcessBootId, dataVolumeId: row.readyDataVolumeId })),
    }
    return { ...evidence, ...compareReleaseDataEvidence(evidence), readOnly: true, generatedAt: new Date().toISOString() }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}
