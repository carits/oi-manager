import type { JudgeHost } from '../domain/judge-host.policy'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Prisma as PrismaValues, type Prisma, type PrismaClient } from '@prisma/client'
import type { JudgeDatasetManifest, RegisterMessage, JudgeDatasetReplicaInventoryEntry, JudgeCapacityQuote, JudgeHomeTaskReference } from '@carits/oi-manager-judge-protocol'
import { DATASET_REFERENCES_CAPABILITY, SINGLE_HOME_INVENTORY_CAPABILITY, parseDatasetReferenceInventory, isCompatibleJudgeRegistration, supportsDatasetReplication, supportsSingleHomeCapacity, supportsSingleHomeInventory, verifyJudgeDatasetManifest, isDatasetDigest, parseJudgeCapacityQuote } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import { invalidateProblemDataStatusProjection } from '../../problem/problem-data-status-projection.service'
import { collectDatasetReferences } from './judge-dataset-references.service'
import { singleHomeMode, withHomeCapacityTransaction, planSingleHomeDataset, increaseHomeCapacityReservation } from './judge-home-capacity.service'
import { parseExecutionHome } from './judge-home-execution.service'
import { nodeCapacityEligible } from './judge-home-capacity.policy'

type Database = Prisma.TransactionClient
type Sender = (message: unknown) => void
interface VerifiedHomeInventory {
  connectionId: string; processBootId: string; dataVolumeId: string; verifiedAt: number
}
const connections = new Map<string, { connectionId: string; send: Sender; replicates: boolean
  references: boolean; referenceSequence: number; verifiedInventory?: VerifiedHomeInventory }>()
const runtimeLanguages = new Map<string, { connectionId: string; processBootId: string | null; languages: string[] }>()
export function registeredJudgeLanguages(judgeId: string, connectionId: string | null, processBootId: string | null) {
  const current = runtimeLanguages.get(judgeId)
  return current && current.connectionId === connectionId && current.processBootId === processBootId ? [...current.languages] : null
}
const capacityQuotes = new Map<string, JudgeCapacityQuote>()
const quoteKey = (judgeId: string, manifestHash: string) => JSON.stringify([judgeId, manifestHash])

export function judgeDataMode() {
  const mode = process.env.JUDGE_DATA_MODE || 'legacy_local'
  if (!['legacy_local', 'replicated', 'single_home_local'].includes(mode)) throw new Error('JUDGE_DATA_MODE_INVALID')
  return mode
}

export function replicatedJudgeData() {
  return judgeDataMode() === 'replicated'
}

export function judgeLocalDataMode() {
  return judgeDataMode() === 'single_home_local'
}

export function judgeLocalDataPath(problemId: number | string) {
  const root = process.env.JUDGE_LOCAL_DATA_ROOT || '/data/oi-judge/data'
  const value = String(problemId)
  if (!/^[1-9][0-9]{0,18}$/.test(value)) throw new Error('JUDGE_PROBLEM_ID_INVALID')
  return root.replace(/\/$/, '') + '/' + value
}

export function replicaFreshAfter(now = new Date()) {
  const seconds = Number(process.env.JUDGE_REPLICA_STATUS_STALE_SECONDS || 180)
  if (!Number.isFinite(seconds) || seconds < 60) throw new Error('JUDGE_REPLICA_STALE_WINDOW_INVALID')
  return new Date(now.getTime() - seconds * 1000)
}

export async function registerReplicaNode(payload: RegisterMessage['payload'], send: Sender, database: PrismaClient = prisma, identity?: { host?: JudgeHost; peerIp: string | null }) {
  if (!isCompatibleJudgeRegistration(payload)) throw new Error('JUDGE_PROTOCOL_INCOMPATIBLE')
  if (payload.capabilities.includes(SINGLE_HOME_INVENTORY_CAPABILITY) && !supportsSingleHomeInventory(payload)) throw new Error('JUDGE_HOME_INVENTORY_CAPABILITY_INVALID')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(payload.judgeId)) throw new Error('JUDGE_ID_INVALID')
  if (singleHomeMode() === 'strict' && !supportsSingleHomeCapacity(payload)) throw new Error('JUDGE_HOME_CAPABILITY_REQUIRED')
  if (connections.has(payload.judgeId)) throw new Error('JUDGE_ID_ALREADY_CONNECTED')
  const connectionId = crypto.randomUUID(), now = new Date()
  await withHomeCapacityTransaction(async tx => {
    const node = await tx.judgeNode.findUnique({ where: { judgeId: payload.judgeId } })
    if (node?.connected && node.connectionId && node.lastSeenAt && node.lastSeenAt.getTime() >= now.getTime() - 60_000)
      throw new Error('JUDGE_ID_ALREADY_CONNECTED')
    const data = {
      hostId: identity?.host?.hostId ?? null, hostLabel: identity?.host?.hostLabel ?? null,
      hostPublicIp: identity?.host?.hostPublicIp ?? null, hostPrivateIp: identity?.host?.hostPrivateIp ?? null,
      peerIp: identity?.peerIp ?? null,
      connectionId, connected: true, processBootId: payload.processBootId ?? null,
      runtimeVersion: payload.judgeVersion, protocolVersion: payload.protocolVersion, capabilities: payload.capabilities, lastSeenAt: now,
      executionProfile: PrismaValues.DbNull,
      capacityReportSeq: 0n, capacityReportedAt: null, reportedConnectionId: null, reportedProcessBootId: null,
      reportedDataVolumeId: null, reportedDataMount: null, reportedTotalBytes: null,
      reportedAvailableBytes: null, reportedDatasetUsedBytes: null, reportedAvailableInodes: null,
      capacityWritable: false, capacityHealthy: false,
    }
    if (!node) await tx.judgeNode.create({ data: { judgeId: payload.judgeId, ...data } })
    else {
      // 比较旧会话身份；多个 API 实例不能同时取得同一 Judge。
      const changed = await tx.judgeNode.updateMany({ where: {
        judgeId: payload.judgeId, connectionId: node.connectionId, connected: node.connected,
        lastSeenAt: node.lastSeenAt,
      }, data })
      if (changed.count !== 1) throw new Error('JUDGE_ID_ALREADY_CONNECTED')
    }
    if (identity) await tx.judgeConnectionEvent.create({ data: {
      judgeId: payload.judgeId, kind: node ? 'RECONNECTED' : 'REGISTERED', connectionId,
      hostId: data.hostId, hostLabel: data.hostLabel, publicIp: data.hostPublicIp, privateIp: data.hostPrivateIp,
      peerIp: data.peerIp, processBootId: data.processBootId, version: data.runtimeVersion, lastSeenAt: now,
    } })
  }, database)
  connections.set(payload.judgeId, { connectionId, send, replicates: supportsDatasetReplication(payload),
    references: payload.capabilities.includes(DATASET_REFERENCES_CAPABILITY), referenceSequence: 0 })
  runtimeLanguages.set(payload.judgeId, { connectionId, processBootId: payload.processBootId ?? null, languages: [...payload.languages] })
  return connectionId
}

export async function heartbeatReplicaNode(judgeId: string, connectionId: string) {
  const now = new Date()
  const changed = await prisma.judgeNode.updateMany({ where: { judgeId, connectionId, connected: true,
    lastSeenAt: { gte: new Date(now.getTime() - 60_000) } }, data: { lastSeenAt: now } })
  return changed.count === 1
}

export function registrationInventoryFilter(judgeId: string, connectionId: string): Prisma.ProblemJudgeHomeWhereInput {
  const recover: Prisma.ProblemJudgeHomeWhereInput[] = [
    { dataErrorCode: 'JUDGE_HOME_INVENTORY_CAPABILITY_MISSING' },
    { dataState: 'STALE', OR: [
      { currentInventorySnapshotId: { not: null } },
      { dataErrorCode: 'JUDGE_OFFLINE' },
    ] },
  ]
  if (judgeLocalDataMode() && process.env.JUDGE_SINGLE_HOME_ID === judgeId) {
    // 旧 API 可能在断连回调完成前退出，留下绑定旧连接的 READY 清单。
    recover.push({
      Problem: { libraryKey: { not: 'legacy:training-fixture' }, TestdataFile: { some: {} } },
      OR: [
        { dataState: 'PENDING' },
        { dataState: 'READY', OR: [
          { verifiedConnectionId: null },
          { verifiedConnectionId: { not: connectionId } },
        ] },
      ],
    })
  }
  return { judgeId, OR: recover }
}

export type HomeInventoryRequestResult =
  | { status: 'submitted'; requestId: string; operationId: string; merged: boolean }
  | { status: 'judge_offline' | 'capability_missing' | 'home_not_owned' | 'control_plane_unreachable'; message: string; operationId?: string; requestId?: string }

const homeInventoryPendingStates = ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'] as const

/**
 * Submit an authenticated fixed-Home inventory request and persist its
 * correlation before touching the network.  A boolean here used to make a
 * disconnected control plane indistinguishable from an unsupported Judge,
 * and callers silently ignored the result.  The durable RECONCILE operation
 * lets reconnect recovery and the inventory report close the same request.
 */
export async function requestHomeInventory(judgeId: string, problemId: number): Promise<HomeInventoryRequestResult> {
  const node = await prisma.judgeNode.findUnique({
    where: { judgeId },
    select: { connected: true, connectionId: true, capabilities: true },
  })
  if (!node?.connected) {
    // A write that already reached a fixed Judge must not remain in a
    // permanent VERIFYING state just because the follow-up inventory request
    // was attempted while the node was offline. STALE is recoverable: a new
    // authenticated session can request inventory again.
    const changed = await prisma.problemJudgeHome.updateMany({
      where: { problemId, judgeId },
      data: { dataState: 'STALE', dataStatus: 'STALE', dataErrorCode: 'JUDGE_OFFLINE', dataRevision: { increment: 1n } },
    })
    if (changed.count) await invalidateProblemDataStatusProjection(problemId, undefined, 'JUDGE_OFFLINE').catch(() => undefined)
    return { status: 'judge_offline', message: '固定评测节点当前未连接' }
  }
  if (!node.capabilities.includes(SINGLE_HOME_INVENTORY_CAPABILITY)) {
    // Capability absence is deterministic, unlike a transient disconnect.
    // Surface it as an explicit error so the readiness panel can direct an
    // operator to upgrade/register the Judge instead of polling forever.
    const changed = await prisma.problemJudgeHome.updateMany({
      where: { problemId, judgeId },
      data: { dataState: 'ERROR', dataStatus: 'ERROR', dataErrorCode: 'JUDGE_HOME_INVENTORY_CAPABILITY_MISSING', dataRevision: { increment: 1n } },
    })
    if (changed.count) await invalidateProblemDataStatusProjection(problemId, undefined, 'JUDGE_HOME_INVENTORY_CAPABILITY_MISSING').catch(() => undefined)
    return { status: 'capability_missing', message: '评测节点不支持固定数据库存量核验' }
  }
  const home = await prisma.problemJudgeHome.findUnique({
    where: { problemId },
    select: { problemId: true, homeEpoch: true, judgeId: true },
  })
  if (!home || home.judgeId !== judgeId) {
    return { status: 'home_not_owned', message: '题目没有归属于该固定评测节点' }
  }

  const request = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`home-inventory:${judgeId}:${problemId}:${home.homeEpoch.toString()}`}, 0))`
    const pending = await tx.testdataOperation.findMany({
      where: { problemId, kind: 'RECONCILE', homeEpoch: home.homeEpoch, state: { in: [...homeInventoryPendingStates] } },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: { id: true, metadata: true, state: true, source: true },
    })
    const existing = pending.find(item => {
      const metadata = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
        ? item.metadata as Record<string, unknown> : null
      return metadata?.judgeId === judgeId && metadata?.homeEpoch === home.homeEpoch.toString()
        && typeof metadata?.requestId === 'string'
    })
    if (existing) {
      const metadata = existing.metadata as Record<string, unknown>
      // 旧连接的回执已不能生效。仅重排同一题、同一归属版本的只读请求，保留原请求身份。
      const dispatched = metadata.dispatchedConnectionId
      if (existing.source === 'judge-home-inventory' && existing.state === 'VERIFYING'
        && typeof dispatched === 'string' && dispatched && node.connectionId && dispatched !== node.connectionId) {
        await tx.testdataOperation.updateMany({
          where: {
            id: existing.id, problemId, homeEpoch: home.homeEpoch, kind: 'RECONCILE',
            source: 'judge-home-inventory', state: 'VERIFYING',
            metadata: { path: ['dispatchedConnectionId'], equals: dispatched },
          },
          data: { state: 'REQUESTED', metadata: { requestId: String(metadata.requestId), judgeId, homeEpoch: home.homeEpoch.toString(), phase: 'queued' } },
        })
      }
      return { id: existing.id, requestId: String(metadata.requestId), merged: true }
    }
    const requestId = crypto.randomUUID()
    const requestHash = crypto.createHash('sha256').update(JSON.stringify({ kind: 'HOME_INVENTORY_REQUEST', judgeId, problemId, homeEpoch: home.homeEpoch.toString(), requestId })).digest('hex')
    const created = await tx.testdataOperation.create({
      data: {
        // REQUESTED is a durable outbox state.  The API instance that owns
        // the authenticated WebSocket may be different from the instance
        // that received this call and will dispatch it later.
        problemId, kind: 'RECONCILE', requestHash, source: 'judge-home-inventory', homeEpoch: home.homeEpoch, state: 'REQUESTED',
        metadata: { requestId, judgeId, homeEpoch: home.homeEpoch.toString(), phase: 'queued' } satisfies Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    return { id: created.id, requestId, merged: false }
  })

  const connection = connections.get(judgeId)
  if (!connection || !node.connectionId || connection.connectionId !== node.connectionId) {
    return {
      status: 'control_plane_unreachable',
      message: '当前 API 实例没有持有该评测节点的认证连接，已记录待派发库存请求',
      operationId: request.id,
      requestId: request.requestId,
    }
  }
  try {
    const changed = await prisma.testdataOperation.updateMany({
      where: { id: request.id, state: { in: ['REQUESTED', 'VERIFYING'] } },
      data: { state: 'VERIFYING', errorCode: null, metadata: { requestId: request.requestId, judgeId, homeEpoch: home.homeEpoch.toString(), phase: 'checking', dispatchedConnectionId: connection.connectionId } satisfies Prisma.InputJsonValue },
    })
    if (changed.count === 0) return { status: 'submitted', requestId: request.requestId, operationId: request.id, merged: true }
    connection.send({ type: 'home_inventory_request', payload: {
      problemId: String(home.problemId), homeEpoch: String(home.homeEpoch), requestId: request.requestId,
    } })
    return { status: 'submitted', requestId: request.requestId, operationId: request.id, merged: request.merged }
  } catch {
    await prisma.testdataOperation.updateMany({
      where: { id: request.id, state: { in: ['REQUESTED', 'VERIFYING'] } },
      data: { state: 'UNCERTAIN', errorCode: 'HOME_INVENTORY_SEND_FAILED' },
    })
    return { status: 'control_plane_unreachable', message: '库存核验请求未能发送到评测节点', operationId: request.id, requestId: request.requestId }
  }
}

/**
 * Dispatch durable inventory outbox rows from whichever API instance owns a
 * Judge WebSocket. This closes the multi-instance gap without introducing a
 * second message broker: the database row carries the request identity and
 * the authenticated Judge report closes the same operation.
 */
export async function dispatchPendingHomeInventoryRequests(limit = 200) {
  // 核验只读物理文件。过期表示未收到证据，保留记录且不改题目或上传状态。
  const expired = await prisma.testdataOperation.updateMany({
    where: { kind: 'RECONCILE', source: 'judge-home-inventory', state: 'VERIFYING', updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { state: 'FAILED', errorCode: 'HOME_INVENTORY_RESPONSE_TIMEOUT' },
  })
  const pending = await prisma.testdataOperation.findMany({
    where: { kind: 'RECONCILE', source: 'judge-home-inventory', state: 'REQUESTED' },
    orderBy: { updatedAt: 'asc' },
    take: limit,
    select: { id: true, problemId: true, homeEpoch: true, metadata: true },
  })
  let submitted = 0
  let skipped = 0
  let failed = 0
  for (const operation of pending) {
    const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
      ? operation.metadata as Record<string, unknown> : null
    const judgeId = typeof metadata?.judgeId === 'string' ? metadata.judgeId : ''
    const requestId = typeof metadata?.requestId === 'string' ? metadata.requestId : ''
    if (!judgeId || !requestId || operation.homeEpoch === null) { skipped++; continue }
    const node = await prisma.judgeNode.findUnique({ where: { judgeId }, select: { connected: true, connectionId: true, capabilities: true } })
    const connection = connections.get(judgeId)
    if (!node?.connected || !node.connectionId || !connection || connection.connectionId !== node.connectionId || !node.capabilities.includes(SINGLE_HOME_INVENTORY_CAPABILITY)) { skipped++; continue }
    const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: operation.problemId }, select: { judgeId: true, homeEpoch: true } })
    if (!home || home.judgeId !== judgeId || home.homeEpoch !== operation.homeEpoch) { skipped++; continue }
    try {
      const changed = await prisma.testdataOperation.updateMany({
        where: { id: operation.id, state: 'REQUESTED' },
        data: { state: 'VERIFYING', metadata: { ...metadata, phase: 'checking', dispatchedConnectionId: connection.connectionId } satisfies Prisma.InputJsonValue },
      })
      if (!changed.count) { skipped++; continue }
      connection.send({ type: 'home_inventory_request', payload: { problemId: String(operation.problemId), homeEpoch: String(operation.homeEpoch), requestId } })
      submitted += changed.count
    } catch {
      const changed = await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: 'VERIFYING', metadata: { path: ['dispatchedConnectionId'], equals: connection.connectionId } }, data: { state: 'UNCERTAIN', errorCode: 'HOME_INVENTORY_SEND_FAILED' } })
      failed += changed.count
    }
  }
  return { scanned: pending.length, submitted, skipped, failed, expired: expired.count }
}

export async function disconnectReplicaNode(judgeId: string, connectionId: string, unexpected = false) {
  if (connections.get(judgeId)?.connectionId === connectionId) connections.delete(judgeId)
  if (runtimeLanguages.get(judgeId)?.connectionId === connectionId) runtimeLanguages.delete(judgeId)
  await prisma.$transaction(async tx => {
    const node = await tx.judgeNode.findFirst({ where: { judgeId, connectionId } })
    if (!node) return
    const changed = await tx.judgeNode.updateMany({ where: { judgeId, connectionId }, data: { connected: false, connectionId: null } })
    if (changed.count) await tx.judgeConnectionEvent.create({ data: {
      judgeId, kind: unexpected ? 'ABNORMAL_CLOSE' : 'DISCONNECTED', connectionId, hostId: node.hostId, hostLabel: node.hostLabel,
      publicIp: node.hostPublicIp, privateIp: node.hostPrivateIp, peerIp: node.peerIp,
      processBootId: node.processBootId, version: node.runtimeVersion, lastSeenAt: node.lastSeenAt,
    } })
  })
}

export async function planDatasetReplicas(manifest: JudgeDatasetManifest, writerId?: string) {
  if (!await verifyJudgeDatasetManifest(manifest)) throw new Error('DATASET_MANIFEST_INVALID')
  if (singleHomeMode() === 'strict') { await dispatchHomeDataset(manifest, writerId); return }
  // 放置一经选定就保持稳定；重复扫描和节点重连不能扩散为全节点复制。
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dataset-placement:' + manifest.manifestHash}))`
    const existing = await tx.problemTestSetReplica.findMany({ where: { problemId: Number(manifest.problemId), slot: manifest.slot, manifestHash: manifest.manifestHash } })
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
    await tx.problemTestSetReplica.create({ data: { judgeId: node.judgeId, problemId: Number(manifest.problemId), slot: manifest.slot, manifestHash: manifest.manifestHash, graphHash: manifest.graphHash, writerId: writerId || null, expectedObjectCount: manifest.objectCount, expectedBytes: BigInt(manifest.totalBytes) } })
  })
}

export async function datasetHasReadyReplica(tx: Database, problemId: number, slot: 'STABLE' | 'EVOLVING', manifestHash: string) {
  return await tx.problemTestSetReplica.count({ where: {
    problemId, slot, manifestHash, status: 'READY', heartbeatAt: { gte: replicaFreshAfter() },
    JudgeNode: { enabled: true, connected: true, draining: false, lastSeenAt: { gte: replicaFreshAfter() }, ...(slot === 'STABLE' ? { allowStable: true } : { allowEvolving: true }) },
  } }) > 0
}

export async function judgeCanReadDataset(tx: Database, judgeId: string, problemId: number, slot: 'STABLE' | 'EVOLVING', manifestHash: string | null) {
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
  const item = payload as JudgeDatasetReplicaInventoryEntry & { errorCode?: string; home?: JudgeHomeTaskReference }
  if (!Object.prototype.hasOwnProperty.call(STATUS, item.status)) throw new Error('REPLICA_STATUS_INVALID')
  if (typeof item.replicaId !== 'string' || typeof item.manifestHash !== 'string') throw new Error('REPLICA_IDENTITY_INVALID')
  const verified = item.verifiedObjectCount ?? 0, transferred = item.transferredBytes ?? 0
  if (![verified, transferred].every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error('REPLICA_COUNTER_INVALID')
  return prisma.$transaction(async tx => {
    const node = await tx.judgeNode.findFirst({ where: { judgeId, connectionId, connected: true } })
    if (!node) throw new Error('REPLICA_SESSION_STALE')
    const replica = await tx.problemTestSetReplica.findFirst({ where: { id: item.replicaId, judgeId, manifestHash: item.manifestHash } })
    if (!replica || Number(item.problemId) !== replica.problemId || item.slot !== replica.slot) throw new Error('REPLICA_NOT_OWNED')
    const home = parseExecutionHome(item.home)
    if (replica.homeEpoch !== null) {
      const assigned = await tx.problemJudgeHome.findUnique({ where: { problemId: replica.problemId } })
      if (!home || !assigned || home.homeJudgeId !== judgeId || home.homeEpoch !== assigned.homeEpoch.toString()
        || home.homeEpoch !== replica.homeEpoch.toString() || assigned.judgeId !== judgeId
        || home.connectionId !== connectionId || home.processBootId !== node.processBootId
        || home.dataVolumeId !== node.expectedDataVolumeId || home.dataVolumeId !== node.reportedDataVolumeId)
        throw new Error('REPLICA_SESSION_STALE')
    } else if (singleHomeMode() === 'strict') throw new Error('REPLICA_HOME_REQUIRED')
    if (verified > replica.expectedObjectCount || BigInt(transferred) > replica.expectedBytes) throw new Error('REPLICA_COUNTER_INVALID')
    if (item.status === 'ready' && verified !== replica.expectedObjectCount) throw new Error('REPLICA_READY_INCOMPLETE')
    // 旧 Writer 的迟到 READY 只能更新缓存，不能重新取得调度资格。
    const status = replica.status === 'STALE' || replica.status === 'CANCELLED' ? replica.status : STATUS[item.status]
    return tx.problemTestSetReplica.update({ where: { id: replica.id }, data: {
      status, verifiedObjectCount: verified, transferredBytes: BigInt(transferred), heartbeatAt: new Date(),
      readyAt: status === 'READY' ? new Date() : null,
      ...(replica.homeEpoch !== null ? {
        readyConnectionId: status === 'READY' ? connectionId : null,
        readyProcessBootId: status === 'READY' ? home!.processBootId : null,
        readyDataVolumeId: status === 'READY' ? home!.dataVolumeId : null,
      } : {}),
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
    if (singleHomeMode() === 'strict') {
      await dispatchHomeDataset(manifest)
      continue
    }
    await planDatasetReplicas(manifest)
    const replicas = await prisma.problemTestSetReplica.findMany({ where: { problemId: Number(manifest.problemId), slot: manifest.slot, manifestHash: manifest.manifestHash } })
    for (const replica of replicas) {
      const connection = connections.get(replica.judgeId)
      connection?.send({ type: 'dataset_replica_control', payload: { problemId: Number(manifest.problemId), slot: manifest.slot, manifestHash: manifest.manifestHash, action: 'activate' } })
      if (replica.status !== 'READY') connection?.send({ type: 'dataset_sync_plan', payload: { replicaId: replica.id, problemId: Number(manifest.problemId), slot: manifest.slot, manifest } })
    }
  }
  for (const connection of connections.values()) if (connection.replicates) connection.send({ type: 'dataset_inventory_request', payload: {} })
  for (const writer of writers) {
    if (!writer.datasetManifest) continue
    const manifest = writer.datasetManifest as unknown as JudgeDatasetManifest
    if (singleHomeMode() === 'strict') {
      await dispatchHomeDataset(manifest, writer.id)
      continue
    }
    await planDatasetReplicas(manifest, writer.id)
    const replicas = await prisma.problemTestSetReplica.findMany({ where: { writerId: writer.id, status: { in: ['PLANNED', 'SYNCING', 'VERIFYING', 'FAILED', 'CORRUPTED'] } } })
    for (const replica of replicas) {
      const connection = connections.get(replica.judgeId)
      connection?.send({ type: 'dataset_sync_plan', payload: { replicaId: replica.id, problemId: Number(manifest.problemId), slot: manifest.slot, manifest } })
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
  if (/^[0-9]+$/.test(manifest.problemId)) return manifest
  const mapping = await prisma.resourceIdMigrationMap.findUnique({
    where: { modelName_oldId: { modelName: 'Problem', oldId: manifest.problemId } },
    select: { newId: true },
  })
  if (!mapping) throw new Error('DATASET_PROBLEM_ID_MAPPING_MISSING')
  return { ...manifest, problemId: mapping.newId.toString() }
}

export async function reconcileReplicaInventory(judgeId: string, connectionId: string, payload: unknown) {
  const currentConnection = connections.get(judgeId)
  if (currentConnection?.connectionId === connectionId) currentConnection.verifiedInventory = undefined
  if (!payload || typeof payload !== 'object') throw new Error('REPLICA_INVENTORY_INVALID')
  const inventory = payload as { complete: unknown; replicas: unknown; references?: unknown }
  if (inventory.complete !== true || !Array.isArray(inventory.replicas) || inventory.replicas.length > 100000) throw new Error('REPLICA_INVENTORY_INVALID')
  const entries = inventory.replicas as JudgeDatasetReplicaInventoryEntry[]
  const ids = new Set<string>()
  const homeBound = await prisma.problemJudgeHome.count({ where: { judgeId } }) > 0
  for (const item of entries) {
    if (ids.has(item.replicaId)) throw new Error('REPLICA_INVENTORY_DUPLICATE')
    ids.add(item.replicaId)
    // 库存只对账缓存；严格 READY 必须由带原 Home 身份的同步回报确认。
    if (singleHomeMode() !== 'strict' && !homeBound) await acceptReplicaStatus(judgeId, connectionId, item)
    else if (item.status === 'ready') {
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${judgeId} FOR SHARE`
        const node = await tx.judgeNode.findFirst({ where: { judgeId, connectionId, connected: true } })
        if (!node || !node.processBootId || !node.expectedDataVolumeId
          || node.expectedDataVolumeId !== node.reportedDataVolumeId) return
        const replica = await tx.problemTestSetReplica.findFirst({ where: {
          id: item.replicaId, judgeId, manifestHash: item.manifestHash, status: 'READY',
          readyConnectionId: connectionId, readyProcessBootId: node.processBootId, readyDataVolumeId: node.expectedDataVolumeId,
        } })
        if (replica?.homeEpoch !== null && replica && item.verifiedObjectCount === replica.expectedObjectCount)
          await tx.problemTestSetReplica.update({ where: { id: replica.id }, data: { heartbeatAt: new Date() } })
      })
    }
  }
  await prisma.problemTestSetReplica.updateMany({
    where: { judgeId, status: 'READY', id: { notIn: [...ids] }, JudgeNode: { connectionId } },
    data: { status: 'PLANNED', readyAt: null, readyConnectionId: null, readyProcessBootId: null, readyDataVolumeId: null },
  })
  const connection = connections.get(judgeId)
  if (!connection?.references || connection.connectionId !== connectionId) return
  // 库存证明独立于 GC 引用授权。未知缓存、任务 pin 或未完成同步均不能用于下一题导入。
  const reference = parseDatasetReferenceInventory(inventory.references)
  if (reference.connectionId === connectionId && reference.taskPins.length === 0
    && entries.every(entry => entry.status === 'ready')) {
    const node = await prisma.judgeNode.findUnique({ where: { judgeId } })
    const placements = await prisma.problemTestSetReplica.findMany({ where: { judgeId } })
    const homes = await prisma.problemJudgeHome.findMany({ where: { judgeId } })
    const byId = new Map(placements.map(row => [row.id, row]))
    const byProblem = new Map(homes.map(row => [row.problemId, row]))
    const exact = entries.every(entry => {
      const row = byId.get(entry.replicaId), home = byProblem.get(Number(entry.problemId))
      return row && home && row.homeEpoch === home.homeEpoch && row.status === 'READY'
        && row.problemId === Number(entry.problemId) && row.slot === entry.slot && row.manifestHash === entry.manifestHash
        && row.expectedObjectCount === entry.verifiedObjectCount && row.reservationState === 'RELEASED'
        && row.readyConnectionId === connectionId && row.readyProcessBootId === reference.processBootId
        && row.readyDataVolumeId === reference.dataVolumeId
    }) && placements.every(row => ids.has(row.id) && row.reservationState === 'RELEASED')
    if (exact && node && node.connectionId === connectionId && node.processBootId === reference.processBootId
      && node.expectedDataVolumeId === reference.dataVolumeId
      && nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: homes.length }, new Date(), false)
      && connections.get(judgeId) === connection)
      connection.verifiedInventory = { connectionId, processBootId: reference.processBootId,
        dataVolumeId: reference.dataVolumeId, verifiedAt: Date.now() }
  }
  const sequence = ++connection.referenceSequence
  let snapshot
  try { snapshot = await collectDatasetReferences(judgeId, connectionId, inventory.references, entries, sequence) }
  catch {
    // 新一次对账不完整时立即撤回旧授权，不能沿用上一次可删除结论。
    const reference = parseDatasetReferenceInventory(inventory.references)
    snapshot = { complete: false, sessionId: connectionId, processBootId: reference.processBootId, dataVolumeId: reference.dataVolumeId,
      sequence, expiresAt: Date.now() + 45_000, protectedManifestHashes: [], unreferencedManifestHashes: [], protectedObjects: [], releasedTaskLeaseIds: [] }
  }
  if (connections.get(judgeId) === connection && connection.referenceSequence === sequence)
    connection.send({ type: 'dataset_reference_snapshot', payload: snapshot })
}

export async function markWriterReplicasStale(tx: Database, writerId: string) {
  await tx.problemTestSetReplica.updateMany({ where: { writerId }, data: { status: 'STALE' } })
}

export async function activateDatasetReplicas(problemId: number, slot: 'STABLE' | 'EVOLVING', manifestHash: string) {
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
    if (singleHomeMode() === 'strict') {
      await dispatchHomeDataset(manifest)
      continue
    }
    await planDatasetReplicas(manifest)
    const replica = await prisma.problemTestSetReplica.findUnique({ where: { judgeId_problemId_slot_manifestHash: { judgeId, problemId: Number(slot.problemId), slot: slot.slot, manifestHash: manifest.manifestHash } } })
    if (!replica) continue
    plans.push({ replicaId: replica.id, problemId: slot.problemId, slot: slot.slot, manifest })
  }
  return { complete: true, plans }
}

export async function acceptHomeDatasetQuote(judgeId: string, connectionId: string, input: unknown) {
  const quote = parseJudgeCapacityQuote(input)
  const node = await prisma.judgeNode.findUnique({ where: { judgeId } })
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: Number(quote.problemId) } })
  if (!node?.connected || !home || home.judgeId !== judgeId || home.homeEpoch.toString() !== quote.homeEpoch
    || node.connectionId !== connectionId || quote.connectionId !== connectionId
    || node.processBootId !== quote.processBootId || node.expectedDataVolumeId !== quote.dataVolumeId
    || quote.expiresAt <= Date.now()) throw new Error('CAPACITY_QUOTE_STALE')
  capacityQuotes.set(quoteKey(judgeId, quote.manifestHash), quote)
  const existing = await prisma.problemTestSetReplica.findFirst({ where: {
    judgeId, problemId: Number(quote.problemId), manifestHash: quote.manifestHash,
    reservationState: { in: ['HELD', 'SETTLING'] }, reservationConnectionId: connectionId,
  } })
  if (existing?.reservationToken) await increaseHomeCapacityReservation(existing.reservationToken, quote)
  // Quotes are tied to the latest capacity report. Plan immediately instead of
  // waiting for the next scan, by which time a newer report may stale the quote.
  const [slot, writer] = await Promise.all([
    prisma.problemTestSetSlot.findFirst({ where: { problemId: Number(quote.problemId), datasetManifestHash: quote.manifestHash }, select: { problemId: true } }),
    prisma.problemTestSetWriter.findFirst({ where: { problemId: Number(quote.problemId), datasetManifestHash: quote.manifestHash, status: 'REPLICATING' }, select: { id: true } }),
  ])
  if (!slot && !writer) throw new Error('CAPACITY_QUOTE_SOURCE_CHANGED')
  const manifest = await readDatasetManifest(quote.manifestHash)
  await dispatchHomeDataset(manifest, writer?.id)
}

export async function dispatchHomeDataset(manifest: JudgeDatasetManifest, writerId?: string) {
  const home = await prisma.problemJudgeHome.findUnique({ where: { problemId: Number(manifest.problemId) } })
  // 已有题的归属只能来自受控核验；定时同步不能顺便认领旧题。
  if (!home) return
  const node = await prisma.judgeNode.findUnique({ where: { judgeId: home.judgeId } })
  const connection = connections.get(home.judgeId)
  if (!node?.connected || !connection?.replicates || connection.connectionId !== node.connectionId
    || !node.processBootId || !node.expectedDataVolumeId
    || !nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, new Date(), false)) return
  const identity: JudgeHomeTaskReference = {
    homeJudgeId: home.judgeId, homeEpoch: home.homeEpoch.toString(), connectionId: connection.connectionId,
    processBootId: node.processBootId, dataVolumeId: node.expectedDataVolumeId,
  }
  const existing = await prisma.problemTestSetReplica.findUnique({ where: {
    judgeId_problemId_slot_manifestHash: { judgeId: home.judgeId, problemId: Number(manifest.problemId), slot: manifest.slot, manifestHash: manifest.manifestHash },
  } })
  if (existing?.status === 'READY' && existing.readyConnectionId === identity.connectionId
    && existing.readyProcessBootId === identity.processBootId && existing.readyDataVolumeId === identity.dataVolumeId
    && existing.heartbeatAt && existing.heartbeatAt.getTime() >= Date.now() - 30_000) return
  let replica = existing
  if (!replica) {
    const key = quoteKey(home.judgeId, manifest.manifestHash), quote = capacityQuotes.get(key)
    if (!quote || quote.expiresAt <= Date.now() || quote.connectionId !== identity.connectionId
      || quote.processBootId !== identity.processBootId || quote.dataVolumeId !== identity.dataVolumeId
      || quote.reportSeq !== node.capacityReportSeq.toString()) {
      capacityQuotes.delete(key)
      connection.send({ type: 'capacity_quote_request', payload: { manifest, home: identity } })
      return
    }
    const slots = await prisma.problemTestSetSlot.findMany({ where: { problemId: Number(manifest.problemId), datasetManifestHash: { not: null } } })
    const manifests = [manifest]
    for (const slot of slots) if (slot.datasetManifestHash !== manifest.manifestHash)
      manifests.push(await readDatasetManifest(slot.datasetManifestHash!))
    const plan = await planSingleHomeDataset({ manifests, targetManifestHash: manifest.manifestHash, writerId, quote, assignedBy: home.assignedBy })
    if (plan.kind !== 'planned') return
    replica = plan.replica
  }
  // A completed reservation can re-verify its exact cached dataset after reconnect.
  // It cannot authorize new writes, another volume, or a different Home epoch.
  const reverifyReady = replica.status === 'READY' && replica.reservationState === 'RELEASED'
  if (replica.homeEpoch !== home.homeEpoch || !replica.reservationToken
    || !reverifyReady && (replica.reservationConnectionId !== identity.connectionId
      || replica.reservationProcessBootId !== identity.processBootId)
    || replica.reservationDataVolumeId !== identity.dataVolumeId
    || !['HELD', 'SETTLING', 'RELEASED'].includes(replica.reservationState ?? '')) return
  connection.send({ type: 'dataset_sync_plan', payload: {
    replicaId: replica.id, problemId: Number(manifest.problemId), slot: manifest.slot, manifest, home: identity,
    reservationToken: replica.reservationToken, reservedPeakBytes: replica.reservedBytes.toString(),
    operationId: 'sync:' + replica.reservationToken,
  } })
}

export async function bootstrapCurrentProblemHome(input: {
  judgeId: string; problemId: string; actorUserId: string; reason: string; manifestHashes: string[]
  confirmation: { confirmed: true; judgeId: string; problemId: string; action: 'BOOTSTRAP_CURRENT_HOME' }
}) {
  if (!input || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(input.judgeId)
    || typeof input.problemId !== 'string' || !input.problemId || input.problemId.length > 128
    || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500
    || !Array.isArray(input.manifestHashes) || !input.manifestHashes.length
    || input.manifestHashes.some(hash => !isDatasetDigest(hash))
    || new Set(input.manifestHashes).size !== input.manifestHashes.length)
    throw new Error('JUDGE_NODE_MANAGEMENT_INVALID')
  if (input.confirmation?.confirmed !== true || input.confirmation.judgeId !== input.judgeId
    || input.confirmation.problemId !== input.problemId || input.confirmation.action !== 'BOOTSTRAP_CURRENT_HOME')
    throw new Error('JUDGE_NODE_CONFIRMATION_REQUIRED')
  const connection = connections.get(input.judgeId), proof = connection?.verifiedInventory
  if (!connection?.replicates || !proof || proof.connectionId !== connection.connectionId
    || Date.now() - proof.verifiedAt > 30_000) {
    connection?.send({ type: 'dataset_inventory_request', payload: {} })
    throw new Error('HOME_IMPORT_INVENTORY_REQUIRED')
  }
  const slots = await prisma.problemTestSetSlot.findMany({ where: { problemId: Number(input.problemId) },
    orderBy: { slot: 'asc' } })
  if (!slots.length || slots.some(slot => !slot.datasetManifestHash)
    || JSON.stringify(slots.map(slot => slot.datasetManifestHash).sort())
      !== JSON.stringify([...input.manifestHashes].sort())) throw new Error('HOME_IMPORT_SOURCE_CHANGED')
  const manifests = []
  for (const slot of slots) manifests.push(await readDatasetManifest(slot.datasetManifestHash!))
  if (connections.get(input.judgeId) !== connection || connection.verifiedInventory !== proof)
    throw new Error('HOME_IMPORT_INVENTORY_REQUIRED')
  const plan = await planSingleHomeDataset({
    manifests, targetManifestHash: manifests[0].manifestHash, assignedBy: input.actorUserId,
    importApproval: { ...proof, judgeId: input.judgeId, reason: input.reason, manifestHashes: input.manifestHashes },
  })
  if (plan.kind !== 'planned') return plan
  if (!plan.home) throw new Error('HOME_IMPORT_WRONG_HOME')
  for (const manifest of manifests) await dispatchHomeDataset(manifest)
  return { kind: 'planned' as const, problemId: input.problemId, judgeId: plan.home.judgeId,
    homeEpoch: plan.home.homeEpoch.toString(), reused: plan.reused,
    // 规划与发送不是 READY；客户端必须等待整题精确 READY 和持久回执全部结算。
    completed: false as const, manifestHashes: manifests.map(manifest => manifest.manifestHash),
    reservationToken: plan.replica.reservationToken }
}
