import crypto from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { OpsJudgeRequest } from '@oi-manager/contracts'
import { prisma } from '../../../prisma'
import { withHomeCapacityTransaction } from './judge-home-capacity.service'
import { judgeServerNonterminal } from './judge-ops-nonterminal.service'

type Drain = Extract<OpsJudgeRequest, { action: 'judge.drain' }>
type Resume = Extract<OpsJudgeRequest, { action: 'judge.resume' }>

/** A single durable node gate serializes with strict-mode claims and all API slots. */
export async function requestOpsJudgeDrain(request: Drain, session: { connectionId: string; processBootId: string },
  now = new Date(), database: PrismaClient = prisma) {
  if (!request.maintenanceWindowAccepted || request.allowedPeerJudgeIds.length === 0
    || new Set(request.allowedPeerJudgeIds).size !== request.allowedPeerJudgeIds.length
    || request.allowedPeerJudgeIds.includes(request.judgeId)) throw new Error('JUDGE_DRAIN_PEER_POLICY_INVALID')
  return withHomeCapacityTransaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(731803::integer, hashtext(${'node:' + request.judgeId}))`
    await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${request.judgeId} FOR UPDATE`
    const node = await tx.judgeNode.findUnique({ where: { judgeId: request.judgeId } })
    if (!node || !node.enabled || !node.connected
      || node.connectionId !== session.connectionId || node.processBootId !== session.processBootId
      || !node.budgetApprovedAt) throw new Error('JUDGE_DRAIN_NODE_UNAVAILABLE')
    if (node.draining) {
      if (!node.drainGeneration) throw new Error('JUDGE_DRAIN_GENERATION_MISSING')
      return node.drainGeneration
    }
    const freshAfter = new Date(now.getTime() - 60_000)
    const peers = await tx.judgeNode.findMany({ where: { judgeId: { in: request.allowedPeerJudgeIds },
      enabled: true, connected: true, draining: false, capacityHealthy: true, capacityWritable: true,
      budgetApprovedAt: { not: null }, lastSeenAt: { gte: freshAfter } } })
    if (peers.length === 0) throw new Error('JUDGE_DRAIN_NO_PEER')
    let remaining = 0
    for (const peer of peers) {
      if (!peer.effectiveJudgeSlots || peer.effectiveJudgeSlots <= 0 || !peer.connectionId || !peer.processBootId
        || peer.reportedConnectionId !== peer.connectionId || peer.reportedProcessBootId !== peer.processBootId
        || peer.reportedDataVolumeId !== peer.expectedDataVolumeId
        || peer.reportedDataMount !== peer.expectedDataMount
        || !peer.capacityReportedAt || peer.capacityReportedAt < freshAfter || !peer.executionProfile
        || !peer.capabilities.includes('task_progress_v1')) continue
      const active = await judgeServerNonterminal(tx, peer.judgeId)
      remaining += Math.max(0, peer.effectiveJudgeSlots - active.total)
    }
    if (remaining < request.minimumRemainingSlots) throw new Error('JUDGE_DRAIN_PEER_CAPACITY_LOW')
    const generation = crypto.randomUUID()
    await tx.judgeNode.update({ where: { judgeId: request.judgeId }, data: {
      draining: true, acceptNewProblems: false, drainGeneration: generation, drainRequestedAt: now,
    } })
    await tx.platformAuditLog.create({ data: { action: 'JUDGE_NODE_OPS_DRAIN', targetType: 'JudgeNode',
      targetId: request.judgeId, metadata: { generation, peerJudgeIds: request.allowedPeerJudgeIds,
        minimumRemainingSlots: request.minimumRemainingSlots, observedRemainingSlots: remaining } } })
    return generation
  }, database)
}

/** Called only after a fresh drained proof for the same generation and release. */
export async function resumeOpsJudge(request: Resume, session: { connectionId: string; processBootId: string },
  now = new Date(), database: PrismaClient = prisma) {
  return withHomeCapacityTransaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(731803::integer, hashtext(${'node:' + request.judgeId}))`
    await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${request.judgeId} FOR UPDATE`
    const node = await tx.judgeNode.findUnique({ where: { judgeId: request.judgeId } })
    if (!node || !node.enabled || !node.connected || !node.draining
      || node.drainGeneration !== request.generation
      || node.connectionId !== session.connectionId || node.processBootId !== session.processBootId
      || !node.capacityHealthy || !node.capacityWritable || !node.budgetApprovedAt
      || !node.lastSeenAt || node.lastSeenAt < new Date(now.getTime() - 60_000))
      throw new Error('JUDGE_RESUME_STALE_OR_UNAVAILABLE')
    const active = await judgeServerNonterminal(tx, request.judgeId)
    if (active.total !== 0) throw new Error('JUDGE_RESUME_TASKS_NONTERMINAL')
    await tx.judgeNode.update({ where: { judgeId: request.judgeId }, data: {
      draining: false, drainGeneration: null, drainRequestedAt: null,
    } })
    await tx.platformAuditLog.create({ data: { action: 'JUDGE_NODE_OPS_RESUME', targetType: 'JudgeNode',
      targetId: request.judgeId, metadata: { generation: request.generation,
        expectedReleaseId: request.expectedReleaseId, serverNonterminal: 0 } } })
  }, database)
}
