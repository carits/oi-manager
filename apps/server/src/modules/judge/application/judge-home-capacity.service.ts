import crypto from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  verifyJudgeDatasetManifest, parseJudgeCapacityReport, parseJudgeCapacityQuote, parseJudgeCapacityReceipt,
  capacityInteger, type JudgeDatasetManifest, type JudgeCapacityReport, type JudgeCapacityQuote,
} from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import {
  HOME_POLICY_VERSION, chooseProblemHome, nodeCapacityEligible, availableWindow, wholeProblemPeak, quoteMatches,
  type HomeCapacityNode,
} from './judge-home-capacity.policy'

type Database = Prisma.TransactionClient
const LOCK_NAMESPACE = 731803
export function singleHomeMode() {
  const value = process.env.JUDGE_HOME_MODE || 'observe'
  if (!['observe', 'strict'].includes(value)) throw new Error('JUDGE_HOME_MODE_INVALID')
  if (value === 'strict' && process.env.JUDGE_DATA_MODE !== 'replicated') throw new Error('JUDGE_HOME_REQUIRES_REPLICATED_DATA')
  return value as 'observe' | 'strict'
}
// 统一锁序：容量分配锁 -> 题目锁 -> 节点锁。任何容量预算、回执、归属写入必须经过此边界。
export async function withHomeCapacityTransaction<T>(run: (tx: Database) => Promise<T>, database: PrismaClient = prisma): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await database.$transaction(async tx => {
        await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'")
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::integer, ${1}::integer)`
        return run(tx)
      }, { maxWait: 5000, timeout: 12_000 })
    } catch (error) {
      const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : ''
      const retryable = code === 'P2034' || (code === 'P2010' && ['55P03', '40P01', '40001'].includes(String((error as Prisma.PrismaClientKnownRequestError).meta?.code)))
      if (!retryable || attempt >= 2) throw error
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)))
    }
  }
}
async function problemLock(tx: Database, problemId: string | number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::integer, hashtext(${'problem:' + problemId}))`
}
async function nodeLock(tx: Database, judgeId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::integer, hashtext(${'node:' + judgeId}))`
}
async function capacityNode(tx: Database, judgeId: string, excludingToken?: string): Promise<HomeCapacityNode | null> {
  const node = await tx.judgeNode.findUnique({ where: { judgeId } })
  if (!node) return null
  const reserved = await tx.problemTestSetReplica.aggregate({
    where: { judgeId, reservationState: { in: ['HELD', 'SETTLING'] },
      ...(excludingToken ? { reservationToken: { not: excludingToken } } : {}) },
    _sum: { reservedBytes: true },
  })
  return { ...node, reservedBytes: reserved._sum.reservedBytes ?? 0n, assignedProblemCount: await tx.problemJudgeHome.count({ where: { judgeId } }) }
}
function reportMatchesSession(node: { connectionId: string | null; processBootId: string | null; connected: boolean }, report: JudgeCapacityReport) {
  return node.connected && node.connectionId === report.connectionId && node.processBootId === report.processBootId
}
async function applyCapacityReport(tx: Database, judgeId: string, report: JudgeCapacityReport, now: Date) {
  const node = await tx.judgeNode.findUnique({ where: { judgeId } })
  if (!node || !reportMatchesSession(node, report)) throw new Error('CAPACITY_SESSION_STALE')
  if (node.expectedDataVolumeId !== report.dataVolumeId || node.expectedDataMount !== report.dataMount) {
    await tx.judgeNode.update({ where: { judgeId }, data: { capacityHealthy: false, capacityWritable: false } })
    return { accepted: false as const, reason: 'VOLUME_MISMATCH' }
  }
  if (BigInt(report.reportSeq) <= node.capacityReportSeq) throw new Error('CAPACITY_REPORT_STALE')
  await tx.judgeNode.update({ where: { judgeId }, data: {
    capacityReportSeq: BigInt(report.reportSeq), capacityReportedAt: now,
    reportedConnectionId: report.connectionId, reportedProcessBootId: report.processBootId,
    reportedDataVolumeId: report.dataVolumeId, reportedDataMount: report.dataMount,
    reportedTotalBytes: BigInt(report.totalBytes), reportedAvailableBytes: BigInt(report.availableBytes),
    reportedDatasetUsedBytes: BigInt(report.datasetUsedBytes), reportedAvailableInodes: BigInt(report.availableInodes),
    capacityWritable: report.writable, capacityHealthy: report.healthy,
    executionProfile: report.execution ? report.execution as unknown as Prisma.InputJsonObject : Prisma.DbNull,
  } })
  return { accepted: true as const }
}
export async function acceptHomeCapacityReport(judgeId: string, connectionId: string, input: unknown, now = new Date()) {
  const report = parseJudgeCapacityReport(input)
  if (report.connectionId !== connectionId) throw new Error('CAPACITY_SESSION_STALE')
  const result = await withHomeCapacityTransaction(async tx => {
    await nodeLock(tx, judgeId)
    const accepted = await applyCapacityReport(tx, judgeId, report, now)
    if (!accepted.accepted) return accepted
    // 同卷、同 Home 的节点持久凭证证明原占位仍存在；只换授权会话，不释放或减少 R。
    const resumedReservationCount = report.unsettledReservations.length ? await tx.$executeRaw`
      UPDATE "ProblemTestSetReplica" replica SET
        "reservationConnectionId" = ${connectionId}, "reservationProcessBootId" = ${report.processBootId},
        "reservationReportSeq" = ${BigInt(report.reportSeq)}, "lastProgressAt" = ${now}, "nextCheckAt" = ${now}
      WHERE replica."judgeId" = ${judgeId} AND replica."reservationDataVolumeId" = ${report.dataVolumeId}
        AND replica."reservationState" IN ('HELD', 'SETTLING')
        AND replica."reservationToken" = ANY(${report.unsettledReservations}::text[])
        AND EXISTS (SELECT 1 FROM "ProblemJudgeHome" home WHERE home."problemId" = replica."problemId"
          AND home."judgeId" = replica."judgeId" AND home."homeEpoch" = replica."homeEpoch")
        AND (replica."reservationConnectionId" IS DISTINCT FROM ${connectionId}
          OR replica."reservationProcessBootId" IS DISTINCT FROM ${report.processBootId})
    ` : 0
    return { ...accepted, resumedReservationCount }
  })
  if (!result.accepted) throw new Error(result.reason)
  return result
}
export async function planSingleHomeDataset(input: {
  manifests: JudgeDatasetManifest[]
  targetManifestHash: string
  writerId?: string
  quote?: JudgeCapacityQuote
  assignedBy: string
  importApproval?: {
    judgeId: string; reason: string; connectionId: string; processBootId: string
    dataVolumeId: string; verifiedAt: number; manifestHashes: string[]
  }
}, now = new Date(), database: PrismaClient = prisma) {
  if (!input.assignedBy.trim()) throw new Error('HOME_ACTOR_REQUIRED')
  if (!input.manifests.length || input.manifests.length > 1000) throw new Error('DATASET_MANIFEST_REQUIRED')
  for (const manifest of input.manifests) if (!await verifyJudgeDatasetManifest(manifest)) throw new Error('DATASET_MANIFEST_INVALID')
  const target = input.manifests.find(manifest => manifest.manifestHash === input.targetManifestHash)
  if (!target) throw new Error('DATASET_MANIFEST_REQUIRED')
  const wholePeak = wholeProblemPeak(input.manifests)
  const quote = input.quote === undefined ? null : parseJudgeCapacityQuote(input.quote)
  return withHomeCapacityTransaction(async tx => {
    await problemLock(tx, target.problemId)
    const approval = input.importApproval
    if (approval) {
      const actor = await tx.user.findUnique({ where: { id: Number(input.assignedBy) }, select: { role: true, status: true } })
      if (!actor || actor.status !== 'active' || !['platform_admin', 'super_admin'].includes(actor.role))
        throw new Error('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
      if (!approval.reason.trim() || approval.reason.trim().length > 500
        || now.getTime() - approval.verifiedAt < 0 || now.getTime() - approval.verifiedAt > 30_000)
        throw new Error('HOME_IMPORT_INVENTORY_REQUIRED')
      const node = await capacityNode(tx, approval.judgeId)
      if (!node || node.connectionId !== approval.connectionId || node.processBootId !== approval.processBootId
        || node.expectedDataVolumeId !== approval.dataVolumeId || !nodeCapacityEligible(node, now, false))
        throw new Error('HOME_IMPORT_INVENTORY_REQUIRED')
      const slots = await tx.problemTestSetSlot.findMany({ where: { problemId: Number(target.problemId) } })
      const hashes = slots.map(slot => slot.datasetManifestHash).sort()
      if (!hashes.length || hashes.some(hash => !hash)
        || JSON.stringify(hashes) !== JSON.stringify([...approval.manifestHashes].sort())
        || JSON.stringify(hashes) !== JSON.stringify(input.manifests.map(manifest => manifest.manifestHash).sort())
        || input.manifests.some(manifest => !slots.some(slot => slot.slot === manifest.slot
          && slot.datasetManifestHash === manifest.manifestHash && slot.graphHash === manifest.graphHash
          && slot.judgeConfigHash === manifest.judgeConfigHash)))
        throw new Error('HOME_IMPORT_SOURCE_CHANGED')
      if (await tx.problemTestSetWriter.count({ where: { problemId: Number(target.problemId),
        status: { notIn: ['SUCCEEDED', 'CANCELLED', 'FAILED'] } } }))
        throw new Error('HOME_IMPORT_WRITER_ACTIVE')
      if (await tx.problemTestSetReplica.count({ where: { judgeId: approval.judgeId,
        problemId: { not: Number(target.problemId) }, reservationState: { in: ['HELD', 'SETTLING'] } } }))
        throw new Error('HOME_IMPORT_PREVIOUS_SYNC_PENDING')
    }
    const home = await tx.problemJudgeHome.findUnique({ where: { problemId: Number(target.problemId) } })
    if (approval && home && home.judgeId !== approval.judgeId) throw new Error('HOME_IMPORT_WRONG_HOME')
    const existing = home ? await tx.problemTestSetReplica.findUnique({
      where: { judgeId_problemId_slot_manifestHash: { judgeId: home.judgeId, problemId: Number(target.problemId), slot: target.slot, manifestHash: target.manifestHash } },
    }) : null
    if (existing) {
      // 同清单重复请求和 Writer 扫描保持身份、占用与已结算回执不变。
      return { kind: 'planned' as const, home, replica: existing, reused: true }
    }
    let selected: HomeCapacityNode | null
    let peakBytes: bigint
    if (home) {
      selected = await capacityNode(tx, home.judgeId)
      if (!selected || !nodeCapacityEligible(selected, now, false)) return { kind: 'blocked' as const, reason: 'HOME_OFFLINE' as const }
      const node = await tx.judgeNode.findUniqueOrThrow({ where: { judgeId: home.judgeId } })
      if (!quote || !node.connectionId || !node.processBootId || !quoteMatches(quote, {
        problemId: target.problemId, manifestHash: target.manifestHash, homeEpoch: home.homeEpoch,
        connectionId: node.connectionId, processBootId: node.processBootId, dataVolumeId: node.expectedDataVolumeId!,
        reportSeq: node.capacityReportSeq, now,
      })) return { kind: 'blocked' as const, reason: 'DATA_PREPARING' as const }
      peakBytes = capacityInteger(quote.peakBytes)
      if (availableWindow(selected).existingProblemBytes < peakBytes) return { kind: 'blocked' as const, reason: 'NO_PLACEMENT_CAPACITY' as const }
    } else {
      // 已存在旧放置必须先由只读库存审计和受控导入核对，绝不默认认领。
      if (await tx.problemTestSetReplica.count({ where: { problemId: Number(target.problemId) } })) {
        return { kind: 'blocked' as const, reason: 'HOME_INVENTORY_IMPORT_REQUIRED' as const }
      }
      peakBytes = wholePeak.peakBytes
      const nodes = await tx.judgeNode.findMany({ where: {
        enabled: true, connected: true, draining: false, acceptNewProblems: true,
        ...(approval ? { judgeId: approval.judgeId } : {}),
        budgetApprovedAt: { not: null }, protocolVersion: { gte: 3 }, capabilities: { has: 'single_home_capacity_v1' },
      }, orderBy: { judgeId: 'asc' }, take: 1000 })
      const candidates: HomeCapacityNode[] = []
      for (const node of nodes) {
        const candidate = await capacityNode(tx, node.judgeId)
        if (candidate) candidates.push(candidate)
      }
      selected = chooseProblemHome(target.problemId, peakBytes, candidates, now)
      if (!selected) return { kind: 'blocked' as const, reason: 'NO_PLACEMENT_CAPACITY' as const }
    }
    await nodeLock(tx, selected.judgeId)
    const currentNode = await tx.judgeNode.findUniqueOrThrow({ where: { judgeId: selected.judgeId } })
    if (!currentNode.connectionId || !currentNode.processBootId || !currentNode.expectedDataVolumeId) throw new Error('CAPACITY_SESSION_STALE')
    const assigned = home ?? await tx.problemJudgeHome.create({ data: {
      problemId: Number(target.problemId), judgeId: selected.judgeId, homeEpoch: 1n,
      assignedBy: input.assignedBy, reason: 'CAPACITY_WEIGHTED_WHOLE_PROBLEM', policyVersion: HOME_POLICY_VERSION,
    } })
    if (approval && !home) await tx.platformAuditLog.create({ data: {
      actorUserId: Number(input.assignedBy), action: 'JUDGE_HOME_BOOTSTRAP',
      targetType: 'Problem', targetId: String(target.problemId), metadata: {
        reason: approval.reason.trim(), confirmed: true, judgeId: assigned.judgeId,
        connectionId: approval.connectionId, processBootId: approval.processBootId,
        dataVolumeId: approval.dataVolumeId, inventoryVerifiedAt: approval.verifiedAt,
        manifestHashes: [...approval.manifestHashes].sort(), reservedPeakBytes: peakBytes.toString(),
      },
    } })
    const replica = await tx.problemTestSetReplica.create({ data: {
      judgeId: assigned.judgeId, problemId: assigned.problemId, homeEpoch: assigned.homeEpoch,
      slot: target.slot, manifestHash: target.manifestHash, graphHash: target.graphHash,
      writerId: input.writerId ?? null, expectedObjectCount: target.objectCount, expectedBytes: BigInt(target.totalBytes),
      reservationToken: crypto.randomUUID(), reservedBytes: peakBytes, reservationState: 'HELD',
      reservationConnectionId: currentNode.connectionId, reservationProcessBootId: currentNode.processBootId,
      reservationDataVolumeId: currentNode.expectedDataVolumeId, reservationReportSeq: currentNode.capacityReportSeq,
      reservationQuoteId: quote?.quoteId ?? null, reservedAt: now, lastProgressAt: now, nextCheckAt: now,
    } })
    return { kind: 'planned' as const, home: assigned, replica, reused: false }
  }, database)
}
export async function settleHomeCapacityReservation(judgeId: string, connectionId: string, input: unknown, now = new Date()) {
  const receipt = parseJudgeCapacityReceipt(input)
  if (receipt.report.connectionId !== connectionId) throw new Error('CAPACITY_SESSION_STALE')
  const result = await withHomeCapacityTransaction(async tx => {
    const row = await tx.problemTestSetReplica.findUnique({ where: { reservationToken: receipt.reservationToken } })
    if (!row || row.judgeId !== judgeId) throw new Error('CAPACITY_RESERVATION_NOT_OWNED')
    await problemLock(tx, row.problemId)
    await nodeLock(tx, judgeId)
    const node = await tx.judgeNode.findUniqueOrThrow({ where: { judgeId } })
    if (!reportMatchesSession(node, receipt.report)) throw new Error('CAPACITY_SESSION_STALE')
    if (row.reservationState === 'RELEASED') {
      if (row.settledOperationId !== receipt.operationId || row.settledDisposition !== receipt.disposition
        || row.reservationDataVolumeId !== receipt.report.dataVolumeId || node.expectedDataVolumeId !== receipt.report.dataVolumeId) throw new Error('CAPACITY_RECEIPT_CONFLICT')
      return { accepted: true as const, reused: true }
    }
    if (row.reservationConnectionId !== connectionId || row.reservationProcessBootId !== receipt.report.processBootId
      || row.reservationDataVolumeId !== receipt.report.dataVolumeId) throw new Error('CAPACITY_RESERVATION_SESSION_STALE')
    if (receipt.report.unsettledReservations.includes(receipt.reservationToken)) throw new Error('CAPACITY_RECEIPT_INCOMPLETE')
    const report = await applyCapacityReport(tx, judgeId, receipt.report, now)
    if (!report.accepted) return report
    await tx.problemTestSetReplica.update({ where: { id: row.id }, data: {
      reservationState: 'RELEASED', settledAt: now, settledOperationId: receipt.operationId,
      settledDisposition: receipt.disposition, lastProgressAt: now,
      ...(receipt.disposition === 'cancelled' ? { status: 'CANCELLED' as const } : {}),
    } })
    return { accepted: true as const, reused: false }
  })
  if (!result.accepted) throw new Error(result.reason)
  return result
}
export async function reservationResumeCapacity(reservationToken: string, now = new Date()) {
  return withHomeCapacityTransaction(async tx => {
    const row = await tx.problemTestSetReplica.findUnique({ where: { reservationToken } })
    if (!row || !['HELD', 'SETTLING'].includes(row.reservationState ?? '')) throw new Error('CAPACITY_RESERVATION_NOT_HELD')
    await problemLock(tx, row.problemId)
    await nodeLock(tx, row.judgeId)
    const node = await capacityNode(tx, row.judgeId, reservationToken)
    return node && nodeCapacityEligible(node, now, false) ? availableWindow(node).existingProblemBytes : null
  })
}
export async function scheduleReservationReconcile(now = new Date()) {
  // TTL 只是触发对账，不归还可能已写入但回执丢失的占用。
  return withHomeCapacityTransaction(tx => tx.problemTestSetReplica.updateMany({
    where: { reservationState: { in: ['HELD', 'SETTLING'] }, nextCheckAt: { lte: now } },
    data: { nextCheckAt: new Date(now.getTime() + 60_000) },
  }))
}
export async function approveHomeCapacityPolicy(input: {
  judgeId: string; expectedDataVolumeId: string; expectedDataMount: string
  datasetBudgetBytes: bigint; physicalReserveBytes: bigint; runtimeScratchReserveBytes: bigint
  effectiveJudgeSlots: number; acceptNewProblems: boolean; approvedBy: string
}, now = new Date()) {
  if (!input.approvedBy.trim() || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(input.expectedDataVolumeId)
    || !input.expectedDataMount.startsWith('/') || input.expectedDataMount.split('/').includes('..')
    || input.datasetBudgetBytes <= 0n || input.physicalReserveBytes < 0n || input.runtimeScratchReserveBytes <= 0n
    || !Number.isInteger(input.effectiveJudgeSlots) || input.effectiveJudgeSlots < 1 || input.effectiveJudgeSlots > 4096) throw new Error('CAPACITY_POLICY_INVALID')
  ;[input.datasetBudgetBytes, input.physicalReserveBytes, input.runtimeScratchReserveBytes].forEach(value => capacityInteger(String(value)))
  return withHomeCapacityTransaction(async tx => {
    const actor = await tx.user.findUnique({ where: { id: Number(input.approvedBy) }, select: { role: true, status: true } })
    if (!actor || !['platform_admin', 'super_admin'].includes(actor.role) || actor.status !== 'active') throw new Error('CAPACITY_POLICY_FORBIDDEN')
    await nodeLock(tx, input.judgeId)
    const node = await tx.judgeNode.findUniqueOrThrow({ where: { judgeId: input.judgeId } })
    if (node.expectedDataVolumeId && node.expectedDataVolumeId !== input.expectedDataVolumeId
      && await tx.problemJudgeHome.count({ where: { judgeId: input.judgeId } })) throw new Error('HOME_VOLUME_CHANGE_REQUIRES_MAINTENANCE')
    const approved = await tx.judgeNode.update({ where: { judgeId: input.judgeId }, data: {
      expectedDataVolumeId: input.expectedDataVolumeId, expectedDataMount: input.expectedDataMount,
      datasetBudgetBytes: input.datasetBudgetBytes, physicalReserveBytes: input.physicalReserveBytes,
      runtimeScratchReserveBytes: input.runtimeScratchReserveBytes, effectiveJudgeSlots: input.effectiveJudgeSlots,
      acceptNewProblems: input.acceptNewProblems, budgetApprovedAt: now, budgetApprovedBy: input.approvedBy,
    } })
    await tx.platformAuditLog.create({ data: {
      actorUserId: Number(input.approvedBy), action: 'JUDGE_CAPACITY_POLICY_APPROVED',
      targetType: 'JudgeNode', targetId: input.judgeId, metadata: {
        previous: {
          budgetBytes: node.datasetBudgetBytes?.toString() ?? null, slots: node.effectiveJudgeSlots,
          acceptNewProblems: node.acceptNewProblems, dataVolumeId: node.expectedDataVolumeId,
        },
        approved: {
          budgetBytes: input.datasetBudgetBytes.toString(), runtimeReserveBytes: input.runtimeScratchReserveBytes.toString(),
          physicalReserveBytes: input.physicalReserveBytes.toString(), slots: input.effectiveJudgeSlots,
          acceptNewProblems: input.acceptNewProblems, dataVolumeId: input.expectedDataVolumeId,
        },
      },
    } })
    return approved
  })
}

export async function planSingleHomeBatch(inputs: Array<Parameters<typeof planSingleHomeDataset>[0]>, now = new Date()) {
  // 先安排最大峰值题，每个请求进入事务后重新计算其他预留，不共用容量快照。
  const sorted = inputs.map(input => ({ input, peak: wholeProblemPeak(input.manifests).peakBytes }))
    .sort((a, b) => a.peak > b.peak ? -1 : a.peak < b.peak ? 1
      : a.input.manifests[0].problemId < b.input.manifests[0].problemId ? -1 : 1)
  const results: Array<{ problemId: string; result: Awaited<ReturnType<typeof planSingleHomeDataset>> }> = []
  for (const item of sorted) results.push({
    problemId: item.input.manifests[0].problemId, result: await planSingleHomeDataset(item.input, now),
  })
  return results
}
export async function increaseHomeCapacityReservation(reservationToken: string, input: unknown, now = new Date()) {
  const quote = parseJudgeCapacityQuote(input)
  return withHomeCapacityTransaction(async tx => {
    const row = await tx.problemTestSetReplica.findUnique({ where: { reservationToken } })
    if (!row || !['HELD', 'SETTLING'].includes(row.reservationState ?? '') || row.homeEpoch === null) throw new Error('CAPACITY_RESERVATION_NOT_HELD')
    await problemLock(tx, row.problemId)
    await nodeLock(tx, row.judgeId)
    const node = await tx.judgeNode.findUniqueOrThrow({ where: { judgeId: row.judgeId } })
    if (!node.connectionId || !node.processBootId || !node.expectedDataVolumeId || !quoteMatches(quote, {
      problemId: String(row.problemId), manifestHash: row.manifestHash, homeEpoch: row.homeEpoch,
      connectionId: node.connectionId, processBootId: node.processBootId, dataVolumeId: node.expectedDataVolumeId,
      reportSeq: node.capacityReportSeq, now,
    })) throw new Error('CAPACITY_QUOTE_STALE')
    if (row.reservationConnectionId !== node.connectionId || row.reservationProcessBootId !== node.processBootId
      || row.reservationDataVolumeId !== node.expectedDataVolumeId) throw new Error('CAPACITY_RESERVATION_SESSION_STALE')
    const peak = capacityInteger(quote.peakBytes)
    if (peak <= row.reservedBytes) return row
    const candidate = await capacityNode(tx, row.judgeId, reservationToken)
    if (!candidate || !nodeCapacityEligible(candidate, now, false) || availableWindow(candidate).existingProblemBytes < peak) {
      throw new Error('NO_PLACEMENT_CAPACITY')
    }
    return tx.problemTestSetReplica.update({ where: { id: row.id }, data: {
      reservedBytes: peak, reservationQuoteId: quote.quoteId, reservationReportSeq: node.capacityReportSeq,
      lastProgressAt: now, nextCheckAt: new Date(now.getTime() + 60_000),
    } })
  })
}
