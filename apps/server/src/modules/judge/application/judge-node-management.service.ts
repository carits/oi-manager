import crypto from 'node:crypto'
import path from 'node:path'
import { type JudgeNode, type Prisma, type PrismaClient } from '@prisma/client'
import { capacityInteger } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import { withHomeCapacityTransaction } from './judge-home-capacity.service'
import { availableWindow, nodeCapacityEligible, type HomeCapacityNode } from './judge-home-capacity.policy'

type Action = 'ENABLE_NEW_HOMES' | 'PAUSE_NEW_HOMES' | 'CONFIGURE_CAPACITY' | 'SET_CONTEST_ELIGIBILITY' | 'DRAIN' | 'RESUME_EXECUTION' | 'RETRY_HOME_SYNC'
interface CommandBase {
  judgeId: string
  actorUserId: string
  reason: string
  confirmation: { confirmed: true; judgeId: string; action: Action }
}
interface CapacityConfiguration {
  expectedDataVolumeId: string
  expectedDataMount: string
  datasetBudgetBytes: string
  physicalReserveBytes: string
  runtimeScratchReserveBytes: string
  effectiveJudgeSlots: number
}
export type JudgeNodeManagementCommand = CommandBase & (
  { action: 'ENABLE_NEW_HOMES' | 'PAUSE_NEW_HOMES' | 'DRAIN' | 'RESUME_EXECUTION' }
  | { action: 'CONFIGURE_CAPACITY'; capacity: CapacityConfiguration }
  | { action: 'RETRY_HOME_SYNC'; problemId: string; homeEpoch: string; replicaId: string }
  | { action: 'SET_CONTEST_ELIGIBILITY'; contestEligible: boolean }
)
const ACTIONS: readonly Action[] = ['ENABLE_NEW_HOMES', 'PAUSE_NEW_HOMES', 'CONFIGURE_CAPACITY', 'SET_CONTEST_ELIGIBILITY', 'DRAIN', 'RESUME_EXECUTION', 'RETRY_HOME_SYNC']
const id = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
function validate(input: JudgeNodeManagementCommand) {
  if (!ACTIONS.includes(input.action) || typeof input.judgeId !== 'string' || !id.test(input.judgeId)
    || typeof input.actorUserId !== 'string' || !input.actorUserId.trim()
    || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 500)
    throw new Error('JUDGE_NODE_MANAGEMENT_INVALID')
  if (input.confirmation?.confirmed !== true || input.confirmation.judgeId !== input.judgeId
    || input.confirmation.action !== input.action) throw new Error('JUDGE_NODE_CONFIRMATION_REQUIRED')
  if (input.action === 'SET_CONTEST_ELIGIBILITY' && typeof input.contestEligible !== 'boolean')
    throw new Error('JUDGE_NODE_MANAGEMENT_INVALID')
}
function configuration(input: CapacityConfiguration) {
  if (!input || typeof input.expectedDataVolumeId !== 'string' || !id.test(input.expectedDataVolumeId) || typeof input.expectedDataMount !== 'string'
    || input.expectedDataMount === '/' || !path.posix.isAbsolute(input.expectedDataMount)
    || /[\\\x00-\x1f]/.test(input.expectedDataMount) || path.posix.normalize(input.expectedDataMount) !== input.expectedDataMount
    || input.expectedDataMount.split('/').includes('..') || !Number.isInteger(input.effectiveJudgeSlots)
    || input.effectiveJudgeSlots < 1 || input.effectiveJudgeSlots > 4096) throw new Error('CAPACITY_POLICY_INVALID')
  const datasetBudgetBytes = capacityInteger(input.datasetBudgetBytes)
  const physicalReserveBytes = capacityInteger(input.physicalReserveBytes)
  const runtimeScratchReserveBytes = capacityInteger(input.runtimeScratchReserveBytes)
  if (!datasetBudgetBytes || !runtimeScratchReserveBytes) throw new Error('CAPACITY_POLICY_INVALID')
  return { expectedDataVolumeId: input.expectedDataVolumeId, expectedDataMount: input.expectedDataMount,
    datasetBudgetBytes, physicalReserveBytes, runtimeScratchReserveBytes, effectiveJudgeSlots: input.effectiveJudgeSlots }
}
function policy(node: JudgeNode) {
  return {
    enabled: node.enabled, acceptNewProblems: node.acceptNewProblems, draining: node.draining, contestEligible: node.contestEligible,
    dataVolumeId: node.expectedDataVolumeId, dataMount: node.expectedDataMount,
    datasetBudgetBytes: node.datasetBudgetBytes?.toString() ?? null,
    physicalReserveBytes: node.physicalReserveBytes?.toString() ?? null,
    runtimeScratchReserveBytes: node.runtimeScratchReserveBytes?.toString() ?? null,
    effectiveJudgeSlots: node.effectiveJudgeSlots,
    budgetApprovedAt: node.budgetApprovedAt?.toISOString() ?? null, budgetApprovedBy: node.budgetApprovedBy,
  }
}
function usable(node: HomeCapacityNode, now: Date, forNewHome = true) {
  return nodeCapacityEligible(node, now, false) && node.capabilities.includes('task_progress_v1')
    && node.capabilities.includes('dataset_replication_v1') && (!forNewHome || availableWindow(node).newProblemBytes > 0n)
}
function fixedLocalAdmissionAvailable(node: JudgeNode, now: Date) {
  // 固定本地模式不使用 replicated/capacity_v1 的容量协议；仍要求在线、启用、未排空、心跳新鲜，
  // 并通过 task_progress 能力确认节点能接收严格固定 Home 的任务。动作本身必须走本管理服务并写审计。
  return process.env.JUDGE_DATA_MODE === 'single_home_local'
    && process.env.JUDGE_FIXED_HOME_MODE === 'strict'
    && node.enabled && node.connected && !node.draining
    && node.capabilities.includes('task_progress_v1')
    && !!node.lastSeenAt && now.getTime() - node.lastSeenAt.getTime() >= 0
    && now.getTime() - node.lastSeenAt.getTime() <= 60_000
}
function fixedLocalResumeAvailable(node: JudgeNode, now: Date) {
  // 排空后仍允许恢复已分配题目的执行；不重新开放新 Home。
  return process.env.JUDGE_DATA_MODE === 'single_home_local'
    && process.env.JUDGE_FIXED_HOME_MODE === 'strict'
    && node.enabled && node.connected && node.draining
    && node.capabilities.includes('task_progress_v1')
    && !!node.lastSeenAt && now.getTime() - node.lastSeenAt.getTime() >= 0
    && now.getTime() - node.lastSeenAt.getTime() <= 60_000
}
function hasNoCapacityMetadata(node: JudgeNode) {
  return node.expectedDataVolumeId === null && node.expectedDataMount === null
    && node.datasetBudgetBytes === null && node.runtimeScratchReserveBytes === null
    && node.physicalReserveBytes === null && node.effectiveJudgeSlots === null
}

async function retryHomeSync(tx: Prisma.TransactionClient, node: JudgeNode,
  input: Extract<JudgeNodeManagementCommand, { action: 'RETRY_HOME_SYNC' }>, now: Date) {
  if (typeof input.problemId !== 'string' || !input.problemId || input.problemId.length > 128
    || typeof input.replicaId !== 'string' || !input.replicaId || input.replicaId.length > 128
    || typeof input.homeEpoch !== 'string' || !/^[1-9][0-9]{0,18}$/.test(input.homeEpoch)
    || BigInt(input.homeEpoch) > 9223372036854775807n) throw new Error('JUDGE_HOME_RETRY_INVALID')
  const home = await tx.problemJudgeHome.findUnique({ where: { problemId: Number(input.problemId) } })
  if (!home || home.judgeId !== node.judgeId || home.homeEpoch.toString() !== input.homeEpoch) throw new Error('JUDGE_HOME_RETRY_STALE')
  const row = await tx.problemTestSetReplica.findUnique({ where: { id: input.replicaId } })
  if (!row || row.judgeId !== home.judgeId || row.problemId !== home.problemId || row.homeEpoch !== home.homeEpoch)
    throw new Error('JUDGE_HOME_RETRY_STALE')
  if (['STALE', 'CANCELLED'].includes(row.status) || !row.reservationToken
    || !['HELD', 'SETTLING'].includes(row.reservationState ?? '')) throw new Error('JUDGE_HOME_SYNC_REPLAN_REQUIRED')
  if (row.reservationConnectionId !== node.connectionId || row.reservationProcessBootId !== node.processBootId
    || row.reservationDataVolumeId !== node.expectedDataVolumeId) throw new Error('CAPACITY_RESERVATION_SESSION_STALE')
  if (!node.enabled || !node.connected || node.draining || !node.connectionId || !node.processBootId
    || !nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, now, false))
    throw new Error('JUDGE_HOME_SYNC_UNAVAILABLE')
  // 仅重试当前槽或仍在复制的原 Writer，不能把任意历史缓存重新变成调度根。
  const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: row.problemId, slot: row.slot } } })
  let currentTarget = slot?.datasetManifestHash === row.manifestHash
  if (!currentTarget && row.writerId) {
    const writer = await tx.problemTestSetWriter.findUnique({ where: { id: row.writerId } })
    const manifest = writer?.datasetManifest
    currentTarget = writer?.problemId === row.problemId && writer.slot === row.slot && writer.status === 'REPLICATING'
      && !!manifest && typeof manifest === 'object' && !Array.isArray(manifest) && manifest.manifestHash === row.manifestHash
  }
  if (!currentTarget) throw new Error('JUDGE_HOME_SYNC_TARGET_NOT_ACTIVE')
  // 不改 token、R、session、Writer 或 Home；下一轮既有 dispatch 复用原授权发送 sync:token。
  await tx.problemTestSetReplica.update({ where: { id: row.id }, data: {
    status: 'PLANNED', nextCheckAt: now, errorCode: null,
    readyAt: null, readyConnectionId: null, readyProcessBootId: null, readyDataVolumeId: null,
  } })
  return { replicaId: row.id, problemId: row.problemId, slot: row.slot, manifestHash: row.manifestHash,
    homeEpoch: home.homeEpoch.toString(), operationId: 'sync:' + row.reservationToken,
    reservedBytes: row.reservedBytes.toString(), previousStatus: row.status, status: 'PLANNED' as const }
}

// 路由仍需平台权限；服务也核对真实 actor，写配置和审计共用既有容量事务。
export async function manageJudgeNode(input: JudgeNodeManagementCommand, now = new Date(), database: PrismaClient = prisma) {
  validate(input)
  const config = input.action === 'CONFIGURE_CAPACITY' ? configuration(input.capacity) : null
  return withHomeCapacityTransaction(async tx => {
    const actor = await tx.user.findUnique({ where: { id: Number(input.actorUserId) }, select: { role: true, status: true } })
    if (!actor || actor.status !== 'active' || !['platform_admin', 'super_admin'].includes(actor.role))
      throw new Error('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
    // 与分配器保持容量 -> 题目 -> 节点锁序；行锁同时阻止任务领取穿透 drain。
    if (input.action === 'RETRY_HOME_SYNC') await tx.$executeRaw`SELECT pg_advisory_xact_lock(731803::integer, hashtext(${'problem:' + input.problemId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(731803::integer, hashtext(${'node:' + input.judgeId}))`
    await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${input.judgeId} FOR UPDATE`
    const node = await tx.judgeNode.findUnique({ where: { judgeId: input.judgeId } })
    if (!node) throw new Error('JUDGE_NODE_NOT_FOUND')
    const previous = policy(node)
    let updated = node
    let retry: Awaited<ReturnType<typeof retryHomeSync>> | null = null
    let admissionBlocked = false
    if (input.action === 'RETRY_HOME_SYNC') retry = await retryHomeSync(tx, node, input, now)
    else if (input.action === 'SET_CONTEST_ELIGIBILITY') {
      if (input.contestEligible && !usable({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, now, false))
        throw new Error('JUDGE_NODE_CONTEST_NOT_AVAILABLE')
      updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId },
        data: { contestEligible: input.contestEligible } })
    }
    else if (input.action === 'PAUSE_NEW_HOMES') updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId }, data: { acceptNewProblems: false } })
    else if (input.action === 'DRAIN') {
      // 只请求停止新领取；不声称 active task/sandbox 已排空，也不关闭 WS 或重置结果身份。
      updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId }, data: { draining: true, acceptNewProblems: false } })
    } else if (input.action === 'ENABLE_NEW_HOMES' && fixedLocalAdmissionAvailable(node, now)) {
      if (!hasNoCapacityMetadata(node) && (!node.budgetApprovedAt || !node.budgetApprovedBy))
        throw new Error('JUDGE_NODE_FIXED_LOCAL_NOT_AVAILABLE')
      // Legacy fixed-local 没有 replicated 容量报告；仍记录管理员审批时间和身份，
      // 由数据库约束区分这条受限路径与完整容量策略，禁止无审计地打开接纳。
      updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId }, data: {
        enabled: true, acceptNewProblems: true,
        budgetApprovedAt: node.budgetApprovedAt ?? now,
        budgetApprovedBy: node.budgetApprovedBy ?? input.actorUserId,
      } })
    } else if (input.action === 'ENABLE_NEW_HOMES'
      && process.env.JUDGE_DATA_MODE === 'single_home_local' && process.env.JUDGE_FIXED_HOME_MODE === 'strict') {
      throw new Error('JUDGE_NODE_FIXED_LOCAL_NOT_AVAILABLE')
    } else {
      const reserved = await tx.problemTestSetReplica.aggregate({ where: { judgeId: node.judgeId,
        reservationState: { in: ['HELD', 'SETTLING'] } }, _sum: { reservedBytes: true } })
      const reservedBytes = reserved._sum.reservedBytes ?? 0n
      if (config) {
        if (config.expectedDataVolumeId !== node.expectedDataVolumeId || config.expectedDataMount !== node.expectedDataMount) {
          if (await tx.problemJudgeHome.count({ where: { judgeId: node.judgeId } })
            || await tx.problemTestSetReplica.count({ where: { judgeId: node.judgeId } }))
            throw new Error('HOME_VOLUME_CHANGE_REQUIRES_MAINTENANCE')
          if (node.reportedDataVolumeId && node.reportedDataVolumeId !== config.expectedDataVolumeId)
            throw new Error('VOLUME_MISMATCH')
          if (node.reportedDataMount && node.reportedDataMount !== config.expectedDataMount)
            throw new Error('VOLUME_MISMATCH')
        }
        const candidate = { ...node, ...config, reservedBytes, assignedProblemCount: 0 }
        if (node.reportedDataVolumeId === config.expectedDataVolumeId && node.reportedTotalBytes !== null
          && config.datasetBudgetBytes > node.reportedTotalBytes) throw new Error('CAPACITY_POLICY_INVALID')
        admissionBlocked = !usable(candidate, now)
        updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId }, data: {
          ...config, budgetApprovedAt: now, budgetApprovedBy: input.actorUserId,
          // 收缩仅阻断新接纳；保留题、任务和全 R，不删除或搬迁，扩容也不自动恢复暂停。
          acceptNewProblems: node.acceptNewProblems && !admissionBlocked,
        } })
      } else {
        const resume = input.action === 'RESUME_EXECUTION'
        if (!node.budgetApprovedAt || !node.budgetApprovedBy
          || (!(resume && fixedLocalResumeAvailable(node, now))
            && !usable({ ...node, enabled: resume ? node.enabled : true, draining: resume ? false : node.draining,
              reservedBytes, assignedProblemCount: 0 }, now, !resume)))
          throw new Error(resume ? 'JUDGE_NODE_EXECUTION_NOT_APPROVED_OR_AVAILABLE' : 'JUDGE_NODE_CAPACITY_NOT_APPROVED_OR_AVAILABLE')
        // 恢复现有题执行不意味着重新开放新 Home；预算收缩不驱逐现有数据和任务。
        updated = await tx.judgeNode.update({ where: { judgeId: node.judgeId },
          data: resume ? { draining: false } : { enabled: true, acceptNewProblems: true } })
      }
    }
    const approved = policy(updated)
    await tx.platformAuditLog.create({ data: {
      actorUserId: Number(input.actorUserId), action: 'JUDGE_NODE_' + input.action,
      targetType: 'JudgeNode', targetId: node.judgeId,
      metadata: { reason: input.reason.trim(), confirmed: true, previous, approved,
        ...(retry ? { retry } : {}), admissionBlocked,
        ...(input.action === 'DRAIN' ? { drainRequested: true, sandboxStopped: false } : {}) },
    } })
    return { judgeId: node.judgeId, action: input.action, policy: approved, admissionBlocked,
      drainRequested: updated.draining, drained: false as const, retry }
  }, database)
}
