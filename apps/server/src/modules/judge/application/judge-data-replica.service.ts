import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { JudgeDatasetManifest, RegisterMessage, JudgeDatasetReplicaInventoryEntry } from '@carits/oi-manager-judge-protocol'
import { isCompatibleJudgeRegistration, supportsDatasetReplication, supportsSingleHomeCapacity, verifyJudgeDatasetManifest, isDatasetDigest } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import { singleHomeMode, withHomeCapacityTransaction } from './judge-home-capacity.service'

type Database = Prisma.TransactionClient
type Sender = (message: unknown) => void
const connections = new Map<string, { connectionId: string; send: Sender; replicates: boolean }>()

export function replicatedJudgeData() {
  const mode = process.env.JUDGE_DATA_MODE || 'legacy_local'
  if (!['legacy_local', 'replicated'].includes(mode)) throw new Error('JUDGE_DATA_MODE_INVALID')
  return mode === 'replicated'
}

export function replicaFreshAfter(now = new Date()) {
  const seconds = Number(process.env.JUDGE_REPLICA_STATUS_STALE_SECONDS || 180)
  if (!Number.isFinite(seconds) || seconds < 60) throw new Error('JUDGE_REPLICA_STALE_WINDOW_INVALID')
  return new Date(now.getTime() - seconds * 1000)
}

export async function registerReplicaNode(payload: RegisterMessage['payload'], send: Sender, database: PrismaClient = prisma) {
  if (!isCompatibleJudgeRegistration(payload)) throw new Error('JUDGE_PROTOCOL_INCOMPATIBLE')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(payload.judgeId)) throw new Error('JUDGE_ID_INVALID')
  if (singleHomeMode() === 'strict' && !supportsSingleHomeCapacity(payload)) throw new Error('JUDGE_HOME_CAPABILITY_REQUIRED')
  if (connections.has(payload.judgeId)) throw new Error('JUDGE_ID_ALREADY_CONNECTED')
  const connectionId = crypto.randomUUID(), now = new Date()
  await withHomeCapacityTransaction(async tx => {
    const node = await tx.judgeNode.findUnique({ where: { judgeId: payload.judgeId } })
    if (node?.connected && node.connectionId && node.lastSeenAt && node.lastSeenAt.getTime() >= now.getTime() - 60_000)
      throw new Error('JUDGE_ID_ALREADY_CONNECTED')
    const data = {
      connectionId, connected: true, processBootId: payload.processBootId ?? null,
      runtimeVersion: payload.judgeVersion, protocolVersion: payload.protocolVersion, capabilities: payload.capabilities, lastSeenAt: now,
      capacityReportSeq: 0n, capacityReportedAt: null, reportedConnectionId: null, reportedProcessBootId: null,
      reportedDataVolumeId: null, reportedDataMount: null, reportedTotalBytes: null,
      reportedAvailableBytes: null, reportedDatasetUsedBytes: null, reportedAvailableInodes: null,
      capacityWritable: false, capacityHealthy: false,
    }
    if (!node) await tx.judgeNode.create({ data: { judgeId: payload.judgeId, ...data } })
    else {
      // 比较旧会话身份；多个 API 实例不能同时取得同一 Judge。
      const changed = await tx.judgeNode.updateMany({ where: { judgeId: payload.judgeId, connectionId: node.connectionId }, data })
      if (changed.count !== 1) throw new Error('JUDGE_ID_ALREADY_CONNECTED')
    }
  }, database)
  connections.set(payload.judgeId, { connectionId, send, replicates: supportsDatasetReplication(payload) })
  return connectionId
}

export async function heartbeatReplicaNode(judgeId: string, connectionId: string) {
  await prisma.judgeNode.updateMany({ where: { judgeId, connectionId, connected: true }, data: { lastSeenAt: new Date() } })
}

export async function disconnectReplicaNode(judgeId: string, connectionId: string) {
  if (connections.get(judgeId)?.connectionId === connectionId) connections.delete(judgeId)
  await prisma.judgeNode.updateMany({ where: { judgeId, connectionId }, data: { connected: false, connectionId: null } })
}

export async function planDatasetReplicas(manifest: JudgeDatasetManifest, writerId?: string) {
  if (!await verifyJudgeDatasetManifest(manifest)) throw new Error('DATASET_MANIFEST_INVALID')
  // 放置一经选定就保持稳定；重复扫描和节点重连不能扩散为全节点复制。
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dataset-placement:' + manifest.manifestHash}))`
    const existing = await tx.problemTestSetReplica.findMany({ where: { problemId: manifest.problemId, slot: manifest.slot, manifestHash: manifest.manifestHash } })
    if (existing.length) {
      if (writerId) {
        for (const replica of existing) {
          if (!['STALE', 'CANCELLED'].includes(replica.status) || replica.writerId === writerId) continue
          // 显式新 Writer 重规划轮换身份，不新增唯一键，也不复活旧身份。
          await tx.problemTestSetReplica.updateMany({
            where: { id: replica.id, writerId: replica.writerId, status: { in: ['STALE', 'CANCELLED'] } },
            data: { id: crypto.randomUUID(), writerId, status: 'PLANNED', verifiedObjectCount: 0, transferredBytes: 0n, heartbeatAt: null, readyAt: null, errorCode: null },
          })
        }
        await tx.problemTestSetReplica.updateMany({
          where: { id: { in: existing.map(row => row.id) }, writerId: null, status: { notIn: ['STALE', 'CANCELLED'] } },
          data: { writerId },
        })
      }
      return
    }
    const node = await tx.judgeNode.findFirst({
      where: { enabled: true, connected: true, draining: false, lastSeenAt: { gte: replicaFreshAfter() }, protocolVersion: { gte: 2 }, capabilities: { has: 'dataset_replication_v1' }, ...(manifest.slot === 'STABLE' ? { allowStable: true } : { allowEvolving: true }) },
      orderBy: { judgeId: 'asc' },
    })
    if (!node) return
    await tx.problemTestSetReplica.create({ data: { judgeId: node.judgeId, problemId: manifest.problemId, slot: manifest.slot, manifestHash: manifest.manifestHash, graphHash: manifest.graphHash, writerId: writerId || null, expectedObjectCount: manifest.objectCount, expectedBytes: BigInt(manifest.totalBytes) } })
  })
}

export async function datasetHasReadyReplica(tx: Database, problemId: string, slot: 'STABLE' | 'EVOLVING', manifestHash: string) {
  return await tx.problemTestSetReplica.count({ where: {
    problemId, slot, manifestHash, status: 'READY', heartbeatAt: { gte: replicaFreshAfter() },
    JudgeNode: { enabled: true, connected: true, draining: false, lastSeenAt: { gte: replicaFreshAfter() }, ...(slot === 'STABLE' ? { allowStable: true } : { allowEvolving: true }) },
  } }) > 0
}

export async function judgeCanReadDataset(tx: Database, judgeId: string, problemId: string, slot: 'STABLE' | 'EVOLVING', manifestHash: string | null) {
  if (!replicatedJudgeData()) return true
  if (!manifestHash) return false
  return await tx.problemTestSetReplica.count({ where: {
    judgeId, problemId, slot, manifestHash, status: 'READY', heartbeatAt: { gte: replicaFreshAfter() },
    JudgeNode: { enabled: true, connected: true, draining: false, lastSeenAt: { gte: replicaFreshAfter() }, ...(slot === 'STABLE' ? { allowStable: true } : { allowEvolving: true }) },
  } }) > 0
}

const STATUS = { missing: 'PLANNED', syncing: 'SYNCING', verifying: 'VERIFYING', ready: 'READY', failed: 'FAILED', corrupted: 'CORRUPTED', stale: 'STALE' } as const
export async function acceptReplicaStatus(judgeId: string, connectionId: string, payload: unknown) {
  if (!payload || typeof payload !== 'object') throw new Error('REPLICA_STATUS_INVALID')
  const item = payload as JudgeDatasetReplicaInventoryEntry & { errorCode?: string }
  if (!Object.prototype.hasOwnProperty.call(STATUS, item.status)) throw new Error('REPLICA_STATUS_INVALID')
  if (typeof item.replicaId !== 'string' || typeof item.manifestHash !== 'string') throw new Error('REPLICA_IDENTITY_INVALID')
  const verified = item.verifiedObjectCount ?? 0, transferred = item.transferredBytes ?? 0
  if (![verified, transferred].every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error('REPLICA_COUNTER_INVALID')
  return prisma.$transaction(async tx => {
    const node = await tx.judgeNode.findFirst({ where: { judgeId, connectionId, connected: true } })
    if (!node) throw new Error('REPLICA_SESSION_STALE')
    const replica = await tx.problemTestSetReplica.findFirst({ where: { id: item.replicaId, judgeId, manifestHash: item.manifestHash } })
    if (!replica) throw new Error('REPLICA_NOT_OWNED')
    if (verified > replica.expectedObjectCount || BigInt(transferred) > replica.expectedBytes) throw new Error('REPLICA_COUNTER_INVALID')
    if (item.status === 'ready' && verified !== replica.expectedObjectCount) throw new Error('REPLICA_READY_INCOMPLETE')
    // 旧 Writer 的迟到 READY 只能更新缓存，不能重新取得调度资格。
    const status = replica.status === 'STALE' || replica.status === 'CANCELLED' ? replica.status : STATUS[item.status]
    return tx.problemTestSetReplica.update({ where: { id: replica.id }, data: {
      status, verifiedObjectCount: verified, transferredBytes: BigInt(transferred), heartbeatAt: new Date(),
      readyAt: status === 'READY' ? new Date() : replica.readyAt,
      errorCode: typeof item.errorCode === 'string' && /^[A-Z0-9_]{1,80}$/.test(item.errorCode) ? item.errorCode : null,
    } })
  })
}

export async function dispatchReplicaPlans() {
  if (!replicatedJudgeData()) return
  const writers = await prisma.problemTestSetWriter.findMany({ where: { status: 'REPLICATING' }, select: { id: true, datasetManifest: true } })
  const current = await prisma.problemTestSetSlot.findMany({ where: { datasetManifestHash: { not: null } }, select: { datasetManifestHash: true } })
  for (const slot of current) {
    const manifest = await readDatasetManifest(slot.datasetManifestHash!)
    await planDatasetReplicas(manifest)
    const replicas = await prisma.problemTestSetReplica.findMany({ where: { problemId: manifest.problemId, slot: manifest.slot, manifestHash: manifest.manifestHash } })
    for (const replica of replicas) {
      const connection = connections.get(replica.judgeId)
      connection?.send({ type: 'dataset_replica_control', payload: { problemId: manifest.problemId, slot: manifest.slot, manifestHash: manifest.manifestHash, action: 'activate' } })
      if (replica.status !== 'READY') connection?.send({ type: 'dataset_sync_plan', payload: { replicaId: replica.id, problemId: manifest.problemId, slot: manifest.slot, manifest } })
    }
  }
  for (const connection of connections.values()) if (connection.replicates) connection.send({ type: 'dataset_inventory_request', payload: {} })
  for (const writer of writers) {
    if (!writer.datasetManifest) continue
    const manifest = writer.datasetManifest as unknown as JudgeDatasetManifest
    await planDatasetReplicas(manifest, writer.id)
    const replicas = await prisma.problemTestSetReplica.findMany({ where: { writerId: writer.id, status: { in: ['PLANNED', 'SYNCING', 'VERIFYING', 'FAILED', 'CORRUPTED'] } } })
    for (const replica of replicas) {
      const connection = connections.get(replica.judgeId)
      connection?.send({ type: 'dataset_sync_plan', payload: { replicaId: replica.id, problemId: manifest.problemId, slot: manifest.slot, manifest } })
    }
  }
}

export async function persistDatasetManifest(manifest: JudgeDatasetManifest) {
  if (!await verifyJudgeDatasetManifest(manifest)) throw new Error('DATASET_MANIFEST_INVALID')
  const root = path.join(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata'), '.dataset-manifests')
  await fs.mkdir(root, { recursive: true })
  const temporary = path.join(root, manifest.manifestHash + '.' + crypto.randomUUID() + '.tmp')
  await fs.writeFile(temporary, JSON.stringify(manifest), { flag: 'wx' })
  await fs.rename(temporary, path.join(root, manifest.manifestHash + '.json'))
}

export async function readDatasetManifest(manifestHash: string) {
  if (!isDatasetDigest(manifestHash)) throw new Error('DATASET_DIGEST_INVALID')
  const root = path.join(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata'), '.dataset-manifests')
  const manifest = JSON.parse(await fs.readFile(path.join(root, manifestHash + '.json'), 'utf8')) as JudgeDatasetManifest
  if (manifest.manifestHash !== manifestHash || !await verifyJudgeDatasetManifest(manifest)) throw new Error('DATASET_MANIFEST_INVALID')
  return manifest
}

export async function reconcileReplicaInventory(judgeId: string, connectionId: string, payload: unknown) {
  if (!payload || typeof payload !== 'object') throw new Error('REPLICA_INVENTORY_INVALID')
  const inventory = payload as { complete: unknown; replicas: unknown }
  if (inventory.complete !== true || !Array.isArray(inventory.replicas) || inventory.replicas.length > 100000) throw new Error('REPLICA_INVENTORY_INVALID')
  const entries = inventory.replicas as JudgeDatasetReplicaInventoryEntry[]
  const ids = new Set<string>()
  for (const item of entries) {
    if (ids.has(item.replicaId)) throw new Error('REPLICA_INVENTORY_DUPLICATE')
    ids.add(item.replicaId)
    await acceptReplicaStatus(judgeId, connectionId, item)
  }
  await prisma.problemTestSetReplica.updateMany({
    where: { judgeId, status: 'READY', id: { notIn: [...ids] }, JudgeNode: { connectionId } },
    data: { status: 'PLANNED', readyAt: null },
  })
}

export async function markWriterReplicasStale(tx: Database, writerId: string) {
  await tx.problemTestSetReplica.updateMany({ where: { writerId }, data: { status: 'STALE' } })
}

export async function activateDatasetReplicas(problemId: string, slot: 'STABLE' | 'EVOLVING', manifestHash: string) {
  const replicas = await prisma.problemTestSetReplica.findMany({ where: { problemId, slot } })
  for (const replica of replicas) connections.get(replica.judgeId)?.send({
    type: 'dataset_replica_control', payload: { problemId, slot, manifestHash: replica.manifestHash, action: replica.manifestHash === manifestHash ? 'activate' : 'stale' },
  })
}

export async function replicaNodeCanSync(judgeId: string) {
  const node = await prisma.judgeNode.findUnique({ where: { judgeId } })
  return Boolean(node?.enabled && node.capabilities.includes('dataset_replication_v1'))
}

export async function currentDatasetPlans(judgeId: string, requested: Array<'STABLE' | 'EVOLVING'>) {
  const node = await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId } })
  if (!node.enabled || !node.capabilities.includes('dataset_replication_v1')) throw new Error('JUDGE_NODE_UNAVAILABLE')
  const slots = requested.filter(slot => slot === 'STABLE' ? node.allowStable : node.allowEvolving)
  const current = await prisma.problemTestSetSlot.findMany({ where: { slot: { in: slots }, datasetManifestHash: { not: null } }, orderBy: [{ problemId: 'asc' }, { slot: 'asc' }] })
  const plans = []
  for (const slot of current) {
    const manifest = await readDatasetManifest(slot.datasetManifestHash!)
    await planDatasetReplicas(manifest)
    const replica = await prisma.problemTestSetReplica.findUnique({ where: { judgeId_problemId_slot_manifestHash: { judgeId, problemId: slot.problemId, slot: slot.slot, manifestHash: manifest.manifestHash } } })
    if (!replica) continue
    plans.push({ replicaId: replica.id, problemId: slot.problemId, slot: slot.slot, manifest })
  }
  return { complete: true, plans }
}
