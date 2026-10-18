/**
 * WebSocket 评测机服务端
 *
 * 处理评测机连接，采用 Hydro 风格的持久化队列模式：
 * - 评测机主动消费 current JudgeAttempt（QUEUED → RUNNING）
 * - 支持动态并发调整（config 消息）
 * - 断连时精准恢复任务
 * - 心跳检测 + 超时扫描
 */

import { Router, Request, Response } from 'express'
import { WebSocketServer, WebSocket } from 'ws'
import { prisma } from '../prisma'
import { Prisma } from '@prisma/client'
import crypto from 'node:crypto'
import { initializeExecutionLease, renewExecutionLease, executionWallBudget, validTaskProgress } from '../modules/judge/application/judge-task-lease.service'
import { JUDGE_TASK_PROGRESS_CAPABILITY, JUDGE_RESULT_PERSISTED_ACK_CAPABILITY, isJudgeResultPersistedAck,
  type JudgeTaskProgress, type JudgeExecutionTaskType, type JudgeResultPersistedAck } from '@carits/oi-manager-judge-protocol'
import { executionQueueCandidates, captureExecutionHome, executionHomePredicate, executionHomeJson, sameExecutionHome, executionSessionWhere, type JudgeExecutionSession } from '../modules/judge/application/judge-home-execution.service'
import type { JudgeHomeTaskReference } from '@carits/oi-manager-judge-protocol'
import { portableProblemConfig } from '../modules/judge/application/judge-portable-config'
import { registerReplicaNode, disconnectReplicaNode, heartbeatReplicaNode, dispatchReplicaPlans, acceptReplicaStatus, acceptHomeDatasetQuote, reconcileReplicaInventory, judgeCanReadDataset, replicatedJudgeData } from '../modules/judge/application/judge-data-replica.service'
import { singleHomeMode, acceptHomeCapacityReport, settleHomeCapacityReservation } from '../modules/judge/application/judge-home-capacity.service'
import { parseJudgeNodeCredentials, authenticateJudgeNode } from '../modules/judge/domain/judge-node-auth.policy'
import { logger } from '../lib/logger'
import { onSubmissionJudged } from '../lib/submission-sync'
import { normalizeResult } from '../lib/result-enum'
import path from 'path'
import yaml from 'js-yaml'
import { resolveSubmissionIoSnapshot } from '../modules/judge/domain/submission-io'
import { getHeartbeatAction } from './judge-protocol'
import { isCompatibleJudgeRegistration, JUDGE_PROTOCOL_RANGE, type RegisterMessage, type JudgeRequest, type HackJudgeRequest, type ProblemConfig } from '@carits/oi-manager-judge-protocol'
import type { OpsJudgeFacts, OpsJudgeRequest } from '@oi-manager/contracts'
import { finalizeHackResult } from '../modules/problem/problem.hack.service'
import {
  transitionHackAttempt,
  transitionHackAttempts,
  updateHackAttemptMetadata,
} from '../modules/problem/problem.hack-state'
import {
  claimNextQueuedSubmission,
  finalizeOwnedJudgeAttempt,
  recoverStaleJudgeAttempts,
  rejudgeSubmissionWithRun,
  retryOwnedJudgeAttempt,
} from '../modules/judge/application/judge-run.service'
import { claimDataGenerationJob, finalizeDataGenerationJob } from '../modules/problem/problem.data-generation.service'
import { claimJudgeProgramVerificationJob, finalizeJudgeProgramVerificationJob, recoverJudgeProgramVerificationJobs } from '../modules/problem/problem.judge-program.service'
import { judgeLaneForDispatch } from '../modules/judge/domain/judge-lane-policy'
import { claimCandidateEvaluationRun, finalizeCandidateEvaluationRun, recoverCandidateEvaluationRuns } from '../modules/problem/problem.candidate-evaluation.service'
import { claimQualityVerificationJob, finalizeQualityVerificationJob, recoverQualityVerificationJobs } from '../modules/problem/problem.quality.service'
import { acquireProblemMutationLock, acquireTestSetReaderTx, testSetSlotAbsolutePath } from '../modules/problem/problem.testset-slot.service'
import { judgeServerNonterminal } from '../modules/judge/application/judge-ops-nonterminal.service'
import { requestOpsJudgeDrain, resumeOpsJudge } from '../modules/judge/application/judge-ops-control.service'

// 简单的随机 ID 生成（替代 nanoid）
const generateId = () => Math.random().toString(36).substring(2, 10)

// 评测机连接信息
interface JudgeConnection {
  ws: WebSocket
  judgeId: string
  languages: string[]
  judgeVersion: string
  protocolVersion: number
  capabilities: string[]
  replicaConnectionId: string | null
  processBootId: string | null
  releaseId: string | null
  consumer: JudgeConsumer | null
}

function executionSessionFor(connection: JudgeConnection | undefined): JudgeExecutionSession | undefined {
  if (!connection?.replicaConnectionId || !connection.processBootId) return undefined
  return { judgeId: connection.judgeId, connectionId: connection.replicaConnectionId, processBootId: connection.processBootId, languages: connection.languages }
}

// 连接的评测机
const judges = new Map<WebSocket, JudgeConnection>()
const judgeHeartbeats = new Map<WebSocket, number>()

let wss: WebSocketServer | null = null
let acceptingJudgeTasks = true
let replicaTimer: ReturnType<typeof setInterval> | null = null
let replicaDispatching = false
const judgeClaims = new Map<string, number>()
const judgeResultWrites = new Map<string, number>()
const OPS_PROBE_CAPABILITY = 'ops_probe_v1'
type LocalProbe = NonNullable<OpsJudgeFacts['localProbe']>
const pendingOpsProbes = new Map<string, { connection: JudgeConnection; generation: string;
  resolve: (probe: LocalProbe | null) => void; timer: ReturnType<typeof setTimeout> }>()

function probeJudge(connection: JudgeConnection, generation: string, reconcileServerZero: boolean): Promise<LocalProbe | null> {
  if (!connection.capabilities.includes(OPS_PROBE_CAPABILITY) || connection.ws.readyState !== WebSocket.OPEN
    || !connection.replicaConnectionId || !connection.processBootId) return Promise.resolve(null)
  const nonce = crypto.randomUUID()
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      pendingOpsProbes.delete(nonce)
      resolve(null)
    }, 2_000)
    pendingOpsProbes.set(nonce, { connection, generation, resolve, timer })
    try {
      connection.ws.send(JSON.stringify({ type: 'ops_status_request', payload: {
        schemaVersion: 1, nonce, generation, connectionId: connection.replicaConnectionId,
        processBootId: connection.processBootId, reconcileServerZero,
      } }))
    } catch {
      clearTimeout(timer)
      pendingOpsProbes.delete(nonce)
      resolve(null)
    }
  })
}

function acceptOpsProbe(ws: WebSocket, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const payload = value as Record<string, unknown>
  if (payload.schemaVersion !== 1 || typeof payload.nonce !== 'string') return
  const pending = pendingOpsProbes.get(payload.nonce)
  if (!pending || pending.connection.ws !== ws || judges.get(ws) !== pending.connection
    || payload.generation !== pending.generation
    || payload.connectionId !== pending.connection.replicaConnectionId
    || payload.processBootId !== pending.connection.processBootId
    || typeof payload.observedAt !== 'string' || !Number.isFinite(Date.parse(payload.observedAt))
    || Math.abs(Date.now() - Date.parse(payload.observedAt)) > 5_000
    || !Number.isSafeInteger(payload.executing) || Number(payload.executing) < 0
    || !Number.isSafeInteger(payload.awaitingAck) || Number(payload.awaitingAck) < 0
    || typeof payload.unknownSinceBoot !== 'boolean' || typeof payload.serverAckSupported !== 'boolean') return
  clearTimeout(pending.timer)
  pendingOpsProbes.delete(payload.nonce)
  pending.resolve({ connectionId: payload.connectionId as string, processBootId: payload.processBootId as string,
    observedAt: payload.observedAt, executing: payload.executing as number,
    awaitingAck: payload.awaitingAck as number, unknownSinceBoot: payload.unknownSinceBoot,
    serverAckSupported: payload.serverAckSupported })
}

function changeCount(counts: Map<string, number>, judgeId: string, delta: number) {
  const next = (counts.get(judgeId) ?? 0) + delta
  if (next < 0) throw new Error('JUDGE_OPS_COUNTER_UNDERFLOW')
  if (next === 0) counts.delete(judgeId)
  else counts.set(judgeId, next)
}

function sendPersistedResultAck(ws: WebSocket, connection: JudgeConnection,
  taskType: JudgeExecutionTaskType, taskId: string, payload: any) {
  if (!connection.capabilities.includes(JUDGE_RESULT_PERSISTED_ACK_CAPABILITY)) return
  if (judges.get(ws) !== connection || ws.readyState !== WebSocket.OPEN
    || !connection.processBootId || !connection.replicaConnectionId
    || !taskId || typeof payload?.fencingToken !== 'string' || !payload.fencingToken) return
  const ack: JudgeResultPersistedAck = {
    taskType, taskId, fencingToken: payload.fencingToken,
    ...(typeof payload.judgeAttemptId === 'string' ? { judgeAttemptId: payload.judgeAttemptId } : {}),
    ...(payload.home ? { home: payload.home } : {}),
    connectionId: connection.replicaConnectionId, processBootId: connection.processBootId,
  }
  if (!isJudgeResultPersistedAck(ack)) return
  ws.send(JSON.stringify({ type: 'result_persisted_ack', payload: ack }))
}

/** Ops 只读事实。六类未终态来自数据库，当前认证会话的 probe 才能证明本机已停。 */
export async function getJudgeOpsFacts(request: OpsJudgeRequest): Promise<OpsJudgeFacts> {
  if (request.action === 'judge.drain') {
    const before = await getJudgeOpsFacts({ action: 'judge.status', judgeId: request.judgeId,
      allowedPeerJudgeIds: request.allowedPeerJudgeIds })
    if (!before.supported || !before.connected || !before.connectionId || !before.processBootId)
      throw new Error('JUDGE_DRAIN_PROTOCOL_UNAVAILABLE')
    await requestOpsJudgeDrain(request, { connectionId: before.connectionId, processBootId: before.processBootId })
    return getJudgeOpsFacts({ action: 'judge.status', judgeId: request.judgeId,
      allowedPeerJudgeIds: request.allowedPeerJudgeIds })
  }
  if (request.action === 'judge.resume') {
    const before = await getJudgeOpsFacts({ action: 'judge.status', judgeId: request.judgeId,
      allowedPeerJudgeIds: request.allowedPeerJudgeIds })
    if (!before.drained || before.generation !== request.generation
      || before.releaseId !== request.expectedReleaseId || !before.connectionId || !before.processBootId)
      throw new Error('JUDGE_RESUME_PROOF_INCOMPLETE')
    await resumeOpsJudge(request, { connectionId: before.connectionId, processBootId: before.processBootId })
    return getJudgeOpsFacts({ action: 'judge.status', judgeId: request.judgeId,
      allowedPeerJudgeIds: request.allowedPeerJudgeIds })
  }
  const connection = [...judges.values()].find(candidate => candidate.judgeId === request.judgeId)
  const [node, nonterminal] = await Promise.all([
    prisma.judgeNode.findUnique({ where: { judgeId: request.judgeId },
      select: { enabled: true, connected: true, draining: true, drainGeneration: true, connectionId: true,
        effectiveJudgeSlots: true } }),
    judgeServerNonterminal(prisma, request.judgeId),
  ])
  const connected = Boolean(connection && connection.ws.readyState === WebSocket.OPEN
    && node?.enabled && node.connected && node.connectionId === connection.replicaConnectionId)
  const claiming = judgeClaims.get(request.judgeId) ?? 0
  const pendingWrites = judgeResultWrites.get(request.judgeId) ?? 0
  const processing = connection?.consumer?.processing.size ?? 0
  const accepting = Boolean(connected && acceptingJudgeTasks && !node?.draining && connection?.consumer?.consuming)
  const stoppedReceivingConfirmed = Boolean(connected && node?.draining && node.drainGeneration
    && singleHomeMode() === 'strict' && !accepting && claiming === 0)
  const probe = stoppedReceivingConfirmed && connection && node?.drainGeneration
    ? await probeJudge(connection, node.drainGeneration,
      nonterminal.total === 0 && pendingWrites === 0 && processing === 0)
    : null
  // A socket round trip can overlap an administrator resume or a reconnect. Re-read
  // the durable gate and all six lanes before making the final drained assertion.
  const [latestNode, latestNonterminal] = probe ? await Promise.all([
    prisma.judgeNode.findUnique({ where: { judgeId: request.judgeId },
      select: { enabled: true, connected: true, draining: true, drainGeneration: true, connectionId: true,
        effectiveJudgeSlots: true } }),
    judgeServerNonterminal(prisma, request.judgeId),
  ]) : [node, nonterminal]
  const currentConnection = Boolean(connected && connection && judges.get(connection.ws) === connection
    && connection.ws.readyState === WebSocket.OPEN && latestNode?.enabled && latestNode.connected
    && latestNode.connectionId === connection.replicaConnectionId)
  const finalClaiming = judgeClaims.get(request.judgeId) ?? 0
  const finalPendingWrites = judgeResultWrites.get(request.judgeId) ?? 0
  const finalProcessing = connection?.consumer?.processing.size ?? 0
  const finalAccepting = Boolean(currentConnection && acceptingJudgeTasks && !latestNode?.draining
    && connection?.consumer?.consuming)
  const protocolSupported = Boolean(currentConnection && connection?.processBootId
    && singleHomeMode() === 'strict' && connection?.releaseId
    && connection.capabilities.includes(OPS_PROBE_CAPABILITY)
    && connection.capabilities.includes(JUDGE_RESULT_PERSISTED_ACK_CAPABILITY))
  const finalStopped = Boolean(protocolSupported && stoppedReceivingConfirmed && latestNode?.draining
    && latestNode.drainGeneration === node?.drainGeneration && !finalAccepting && finalClaiming === 0)
  const localProbe = finalStopped ? probe : null
  const localReady = Boolean(localProbe && localProbe.connectionId === connection?.replicaConnectionId
    && localProbe.processBootId === connection?.processBootId
    && localProbe.executing === 0 && localProbe.awaitingAck === 0
    && !localProbe.unknownSinceBoot && localProbe.serverAckSupported)
  const drained = Boolean(finalStopped && localReady && latestNonterminal.total === 0
    && finalPendingWrites === 0 && finalProcessing === 0 && connection?.releaseId)
  return {
    schemaVersion: 2, judgeId: request.judgeId, generation: latestNode?.drainGeneration ?? null,
    supported: protocolSupported,
    accepting: finalAccepting, claiming: finalClaiming, pendingWrites: finalPendingWrites,
    processing: finalProcessing, serverNonterminal: latestNonterminal.total,
    serverNonterminalByType: latestNonterminal.byType, localProbe,
    connected: currentConnection,
    connectionId: currentConnection ? connection?.replicaConnectionId ?? null : null,
    processBootId: currentConnection ? connection?.processBootId ?? null : null,
    stoppedReceivingConfirmed: finalStopped, drained,
    releaseId: currentConnection ? connection?.releaseId ?? null : null,
    remainingSlots: currentConnection ? Math.max(0, (latestNode?.effectiveJudgeSlots ?? 0) - latestNonterminal.total) : 0,
    observedAt: new Date().toISOString(),
  }
}

/**
 * JudgeConsumer 类：轮询 JudgeAttempt，分发任务到评测机
 */
export async function claimNextQueuedHack(judgeId: string, session?: JudgeExecutionSession): Promise<HackTask | null> {
  try {
    return await prisma.$transaction(async tx => {
      for await (const candidate of executionQueueCandidates<{ id: number; queueId: number; queueTime: Date }>(tx, Prisma.sql`
        SELECT candidate.id, candidate.id AS "queueId", candidate."createdAt" AS "queueTime"
        FROM "ProblemHackAttempt" candidate
        WHERE candidate.status = 'queuing'
          ${executionHomePredicate({ problem: Prisma.sql`candidate."problemId"`, judgeId: judgeId, session: session,
            slot: Prisma.sql`'EVOLVING'::"ProblemTestSetSlotKind"`,
            manifest: Prisma.sql`(SELECT slot."datasetManifestHash" FROM "ProblemTestSetSlot" slot WHERE slot."problemId" = candidate."problemId" AND slot.slot = 'EVOLVING')`,
            language: Prisma.sql`candidate."hackLanguage"` })}
          AND (${!replicatedJudgeData()} OR EXISTS (
            SELECT 1 FROM "ProblemTestSetSlot" slot
            JOIN "ProblemTestSetReplica" replica ON replica."problemId" = slot."problemId" AND replica.slot = slot.slot AND replica."manifestHash" = slot."datasetManifestHash"
            JOIN "JudgeNode" node ON node."judgeId" = replica."judgeId"
            WHERE slot."problemId" = candidate."problemId" AND slot.slot = 'EVOLVING'
              AND replica."judgeId" = ${judgeId} AND replica.status = 'READY'
              AND replica."heartbeatAt" >= ${new Date(Date.now() - Number(process.env.JUDGE_REPLICA_STATUS_STALE_SECONDS || 180) * 1000)}
              AND node.enabled AND node.connected AND NOT node.draining AND node."allowEvolving"
          ))
          AND NOT EXISTS (
            SELECT 1 FROM "ProblemHackAttempt" active
            WHERE active."problemId" = candidate."problemId"
              AND active.status IN ('judging', 'finalizing')
          )
      `, { time: Prisma.sql`candidate."createdAt"`, id: Prisma.sql`candidate.id`, lock: Prisma.sql`candidate` })) {
      const attempt = await tx.problemHackAttempt.findUnique({ where: { id: candidate.id } })
      if (!attempt) continue
      const [problem, hackConfig] = await Promise.all([
        tx.problem.findUnique({ where: { id: attempt.problemId }, select: { judgeConfig: true, testGraphRevision: true } }),
        tx.problemHackConfig.findUnique({ where: { problemId: attempt.problemId } }),
      ])
      const reader = attempt.testSetReaderId
        ? await tx.problemTestSetReader.findUnique({ where: { id: attempt.testSetReaderId }, include: { Slot: true } })
        : null
      await acquireProblemMutationLock(tx, attempt.problemId)
      const baseSlot = reader?.Slot ?? await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: attempt.problemId, slot: 'EVOLVING' } } })
      if (!baseSlot || baseSlot.writerGateClosed) continue
      if (!problem || !hackConfig?.enabled || (reader && reader.status !== 'ACTIVE') || hackConfig.revision !== attempt.hackConfigRevision ||
          baseSlot.judgeConfigHash !== attempt.judgeConfigHash ||
          (hackConfig.mode === 'oi' && problem.testGraphRevision !== attempt.testGraphRevision)) {
        await transitionHackAttempt(tx, {
          id: attempt.id,
          from: 'queuing',
          to: 'stale',
          data: { failureStage: 'stale', message: 'Hack 配置已变化，请重新发起', finishedAt: new Date() },
        })
        continue
      }
      if (!await judgeCanReadDataset(tx, judgeId, attempt.problemId, baseSlot.slot, baseSlot.datasetManifestHash)) continue
      const config = replicatedJudgeData() ? await portableProblemConfig(yaml.load(baseSlot.judgeConfig || '{}'), testSetSlotAbsolutePath(attempt.problemId, baseSlot)) : yaml.load(baseSlot.judgeConfig || '{}') as ProblemConfig
      const home = await captureExecutionHome(tx, {
        problemId: String(attempt.problemId), judgeId, session, config,
        dataset: { slot: baseSlot.slot, manifestHash: baseSlot.datasetManifestHash },
        languages: [attempt.hackLanguage, hackConfig.standardLanguage, hackConfig.validatorLanguage,
          ...[attempt.generatorSource ? attempt.generatorLanguage : null, hackConfig.classifierSource ? hackConfig.classifierLanguage : null].filter((language): language is string => Boolean(language))],
      })
      if (home === null) continue
      if (!reader) {
        const acquired = await acquireTestSetReaderTx(tx, {
          problemId: attempt.problemId,
          slot: 'EVOLVING',
          ownerType: 'HACK_ATTEMPT',
          ownerId: String(attempt.id),
        })
        await updateHackAttemptMetadata(tx, {
          id: attempt.id,
          state: 'queuing',
          data: {
            testSetReaderId: acquired.reader.id,
            baseSlot: 'EVOLVING',
            baseGraphHash: acquired.slot.graphHash,
            baseFencingToken: acquired.slot.fencingToken,
            judgeConfigHash: acquired.slot.judgeConfigHash,
          },
        })
      }
      const fencingToken = crypto.randomUUID()
      const claimed = await transitionHackAttempt(tx, {
        id: attempt.id,
        from: 'queuing',
        to: 'judging',
        data: { judgeId: judgeId, fencingToken, executionDeadlineAt: null, leaseExpiresAt: new Date(Date.now() + 120_000), homeIdentity: executionHomeJson(home), judgeStarted: new Date() },
      })
      if (claimed.count !== 1) continue
      return {
        home,
        taskType: 'hack' as const,
        hackAttemptId: String(attempt.id),
        fencingToken,
        problemId: String(attempt.problemId),
        testdataPath: replicatedJudgeData() ? '' : testSetSlotAbsolutePath(attempt.problemId, baseSlot),
        ...(replicatedJudgeData() ? { datasetManifestHash: baseSlot.datasetManifestHash!, datasetSlot: baseSlot.slot } : {}),
        config,
        judgeConfigHash: attempt.judgeConfigHash,
        hackConfigRevision: attempt.hackConfigRevision,
        hackMode: hackConfig.mode as 'acm' | 'oi',
        testGraphRevision: attempt.testGraphRevision,
        inputMode: attempt.inputMode as 'data' | 'generator',
        inputData: attempt.inputData || undefined,
        generatorSource: attempt.generatorSource || undefined,
        generatorLanguage: (attempt.generatorLanguage || undefined) as HackJudgeRequest['generatorLanguage'],
        generatorProtocol: (attempt.generatorProtocol || 'legacy-empty-stdin-v1') as 'oj.generator/v1' | 'legacy-empty-stdin-v1',
        hackSource: attempt.hackSource,
        hackLanguage: attempt.hackLanguage,
        inputFilename: attempt.inputFilename,
        outputFilename: attempt.outputFilename,
        standardSource: hackConfig.standardSource,
        standardLanguage: hackConfig.standardLanguage as 'cpp17',
        validatorSource: hackConfig.validatorSource,
        validatorLanguage: hackConfig.validatorLanguage as 'cpp17' | 'python3',
        classifierSource: hackConfig.classifierSource || undefined,
        classifierLanguage: hackConfig.classifierLanguage as 'cpp17' | 'python3',
      }
      }
      return null
    }, { timeout: 30_000 })
  } catch (error: any) {
    logger.error('fetch_hack_task_error', { action: 'judge_consumer', metadata: { judgeId: judgeId, error: error.message } })
    return null
  }
}

class JudgeConsumer {
  consuming: boolean = false
  processing: Map<string, {
    taskType: 'submission' | 'hack' | 'data_generation' | 'candidate_evaluation' | 'judge_program_verification' | 'quality_evaluation_verification'
    id: string
    startTime: number
    progressSequence: number
    judgeAttemptId?: string
    fencingToken?: string
    home?: JudgeHomeTaskReference
  }> = new Map()
  concurrency: number = 1
  notify: ((value?: unknown) => void) | null = null
  ws: WebSocket
  judgeId: string
  laneCursor = 0

  constructor(ws: WebSocket, judgeId: string, concurrency: number = 1) {
    this.ws = ws
    this.judgeId = judgeId
    this.concurrency = concurrency
  }

  get executionSession() { return executionSessionFor(judges.get(this.ws)) }

  async consume() {
    while (this.consuming) {
      if (!acceptingJudgeTasks) {
        await new Promise(resolve => setTimeout(resolve, 100))
        continue
      }
      if (this.processing.size >= this.concurrency) {
        await new Promise(resolve => { this.notify = resolve })
        continue
      }

      // 从 Submission 表取任务（原子：查询 + 更新状态）
      changeCount(judgeClaims, this.judgeId, 1)
      let task: DispatchTask | null
      try { task = await this.fetchNextTask() }
      finally { changeCount(judgeClaims, this.judgeId, -1) }
      if (!task) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        continue
      }

      const taskType: 'submission' | 'hack' | 'data_generation' | 'candidate_evaluation' | 'judge_program_verification' | 'quality_evaluation_verification' = task.taskType
      const taskId = String(task.taskType === 'hack' ? task.hackAttemptId : task.taskType === 'candidate_evaluation' ? task.runId : task.taskType === 'data_generation' || task.taskType === 'judge_program_verification' || task.taskType === 'quality_evaluation_verification' ? task.jobId : task.submissionId)
      const taskKey = `${taskType}:${taskId}`
      const dispatchedAt = Date.now()
      const executionTask = {
        taskType, taskId, judgeAttemptId: 'judgeAttemptId' in task ? task.judgeAttemptId : undefined,
        fencingToken: task.fencingToken, home: task.home,
        dataset: { slot: 'datasetSlot' in task ? task.datasetSlot : undefined,
          manifestHash: 'datasetManifestHash' in task ? task.datasetManifestHash : undefined },
      }
      this.processing.set(taskKey, {
        taskType,
        id: taskId,
        startTime: dispatchedAt,
        progressSequence: 0,
        judgeAttemptId: 'judgeAttemptId' in task ? task.judgeAttemptId : undefined,
        fencingToken: 'fencingToken' in task ? task.fencingToken : undefined,
        home: task.home,
      })

      let deadline: number | null = null
      try {
        deadline = await prisma.$transaction(tx => initializeExecutionLease(
          tx, executionTask, this.judgeId, this.executionSession, executionWallBudget(task),
        ))
      } catch (error: any) {
        logger.error('judge_task_lease_init_failed', { action: 'judge_consumer', metadata: { taskType, taskId, error: error.message } })
      }
      if (!deadline) { await this.destroy(); this.ws.close(1011, 'task ownership unavailable'); return }

      if (!this.consuming || this.ws.readyState !== WebSocket.OPEN) {
        await this.destroy()
        return
      }
      logger.info('consumer_task_dispatched', {
        action: 'judge_consumer',
        metadata: { judgeId: this.judgeId, taskType, taskId, processingSize: this.processing.size }
      })

      // 发送任务到评测机
      this.ws.send(JSON.stringify({
        type: taskType === 'hack' ? 'hack' : taskType === 'data_generation' ? 'data_generation' : taskType === 'candidate_evaluation' ? 'candidate_evaluation' : taskType === 'judge_program_verification' ? 'judge_program_verification' : taskType === 'quality_evaluation_verification' ? 'quality_evaluation_verification' : 'judge',
        payload: { ...task, executionDeadlineAt: deadline, ...(taskType === 'submission' ? { dispatchedAt } : {}) }
      }))
    }
  }

  async fetchNextTask(): Promise<DispatchTask | null> {
    const node = await prisma.judgeNode.findUnique({ where: { judgeId: this.judgeId }, select: { enabled: true, connected: true, draining: true } }).catch(() => null)
    if (!node?.enabled || !node.connected || node.draining) return null
    if (singleHomeMode() === 'strict' && !judges.get(this.ws)?.capabilities.includes(JUDGE_TASK_PROGRESS_CAPABILITY)) return null
    const preferred = judgeLaneForDispatch(this.laneCursor)
    this.laneCursor = (this.laneCursor + 1) % 10
    const lanes = [preferred, ...['submission', 'hack', 'generation'].filter(lane => lane !== preferred)]
    for (const lane of lanes) {
      const task = lane === 'submission'
        ? await this.fetchNextSubmissionTask()
        : lane === 'hack'
          ? await this.fetchNextHackTask()
          : await claimQualityVerificationJob(this.judgeId, this.executionSession) || await claimJudgeProgramVerificationJob(this.judgeId, this.executionSession) || await claimDataGenerationJob(this.judgeId, this.executionSession) || await claimCandidateEvaluationRun(this.judgeId, this.executionSession)
      if (task) return task
    }
    return null
  }

  async fetchNextSubmissionTask(): Promise<JudgeTask | null> {
    let claimed: Awaited<ReturnType<typeof claimNextQueuedSubmission>> = null
    try {
      claimed = await claimNextQueuedSubmission(this.judgeId, this.executionSession)
      if (!claimed) return null
      if (!claimed.testSetSlot) throw new Error('JudgeRun 缺少测试数据槽')
      const slot = await prisma.problemTestSetSlot.findUnique({
        where: { problemId_slot: { problemId: Number(claimed.problemInternalId), slot: claimed.testSetSlot } },
      })
      if (!slot || slot.fencingToken !== claimed.testSetFencingToken || slot.graphHash !== claimed.testSetGraphHash) {
        throw new Error('JudgeRun 的测试数据槽已失效')
      }
      const rawConfig = yaml.load(claimed.judgeConfigSnapshot || slot.judgeConfig || '{}') as any
      const config = replicatedJudgeData() ? await portableProblemConfig(rawConfig, testSetSlotAbsolutePath(Number(claimed.problemInternalId), slot)) : rawConfig
      const io = resolveSubmissionIoSnapshot(claimed, config)
      return {
        home: claimed.home,
        taskType: 'submission' as const,
        submissionId: String(claimed.submissionId),
        problemId: String(claimed.problemInternalId),
        code: claimed.code,
        language: claimed.language,
        judgeRunId: String(claimed.judgeRunId),
        judgeAttemptId: String(claimed.judgeAttemptId),
        fencingToken: claimed.fencingToken,
        testdataPath: replicatedJudgeData() ? '' : testSetSlotAbsolutePath(Number(claimed.problemInternalId), slot),
        ...(replicatedJudgeData() ? { datasetManifestHash: claimed.testSetManifestHash!, datasetSlot: slot.slot } : {}),
        config,
        ioAdapterVersion: io.ioAdapterVersion,
        io: { inputFile: io.inputFile, outputFile: io.outputFile },
      }
    } catch (e: any) {
      if (claimed) {
        await retryOwnedJudgeAttempt({
          submissionId: claimed.submissionId,
          judgeAttemptId: Number(claimed.judgeAttemptId),
          judgeId: this.judgeId,
          home: claimed.home, session: this.executionSession,
          reason: `Task construction failed: ${e.message}`,
        }).catch(() => undefined)
      }
      logger.error('fetch_task_error', new Error(e instanceof Error ? e.name + ': ' + e.message : JSON.stringify(e)), {
        action: 'judge_consumer',
        metadata: { judgeId: this.judgeId }
      })
      return null
    }
  }

  async fetchNextHackTask(): Promise<HackTask | null> {
    return claimNextQueuedHack(this.judgeId, this.executionSession)
  }

  handleResult(taskType: 'submission' | 'hack' | 'data_generation' | 'candidate_evaluation' | 'judge_program_verification' | 'quality_evaluation_verification', id: string, payload: { home?: unknown; fencingToken?: string }) {
    const active = this.processing.get(`${taskType}:${id}`)
    if (!active || (active.home && !sameExecutionHome(active.home, payload.home))
      || (active.fencingToken && active.fencingToken !== payload.fencingToken)) return
    this.processing.delete(`${taskType}:${id}`)
    this.notify?.()
  }

  async handleProgress(payload: JudgeTaskProgress) {
    if (!validTaskProgress(payload)) return false
    const active = this.processing.get(`${payload.taskType}:${payload.taskId}`)
    if (!active || active.fencingToken !== payload.fencingToken
      || active.judgeAttemptId !== payload.judgeAttemptId
      || (active.home && !sameExecutionHome(active.home, payload.home))
      || payload.sequence <= active.progressSequence) return false
    // 先占用序号，避免同一连接的并发重复脉冲绕过去重。
    active.progressSequence = payload.sequence
    return prisma.$transaction(tx => renewExecutionLease(tx, payload, this.judgeId, this.executionSession))
  }

  setConcurrency(n: number) {
    this.concurrency = n
    this.notify?.()
    logger.info('consumer_concurrency_updated', {
      action: 'judge_consumer',
      metadata: { judgeId: this.judgeId, concurrency: n }
    })
  }

  async destroy() {
    this.consuming = false
    this.notify?.()

    // 精准恢复该评测机的任务（断连时）
    const recoveredCount = this.processing.size
    for (const [, task] of this.processing) {
      try {
        if (task.taskType === 'submission') {
          await retryOwnedJudgeAttempt({
            submissionId: parseInt(task.id),
            judgeAttemptId: Number(task.judgeAttemptId),
            judgeId: this.judgeId,
            home: task.home, session: this.executionSession,
            reason: 'Judge connection closed before result persistence',
          })
        } else {
          if (task.taskType === 'data_generation') await prisma.problemDataGenerationJob.updateMany({
            where: { id: Number(task.id), judgeId: this.judgeId, fencingToken: task.fencingToken, status: { in: ['running', 'finalizing'] }, ...executionSessionWhere(this.executionSession) },
            data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null },
          })
          else if (task.taskType === 'candidate_evaluation') await recoverCandidateEvaluationRuns(this.judgeId, this.executionSession)
          else if (task.taskType === 'judge_program_verification') await recoverJudgeProgramVerificationJobs(this.judgeId, this.executionSession)
          else if (task.taskType === 'quality_evaluation_verification') await recoverQualityVerificationJobs(this.judgeId, this.executionSession)
          else await transitionHackAttempts(prisma, {
            from: ['judging', 'finalizing'],
            to: 'queuing',
            where: { id: Number(task.id), judgeId: this.judgeId, fencingToken: task.fencingToken, ...executionSessionWhere(this.executionSession) },
            data: { judgeId: null, judgeStarted: null, fencingToken: null, leaseExpiresAt: null },
          })
        }
      } catch (e: any) {
        logger.error('reset_task_error', {
          action: 'judge_consumer',
          metadata: { taskType: task.taskType, taskId: task.id, error: e.message }
        })
      }
    }

    logger.info('consumer_destroyed', {
      action: 'judge_consumer',
      metadata: { judgeId: this.judgeId, recoveredCount }
    })
  }
}

type JudgeTask = JudgeRequest & {
  taskType: 'submission'
  judgeRunId: string
  judgeAttemptId: string
  fencingToken: string
  ioAdapterVersion: number
  io: { inputFile: string | null; outputFile: string | null }
}

type HackTask = HackJudgeRequest & { hackMode: 'acm' | 'oi'; testGraphRevision: number }

type DataGenerationTask = NonNullable<Awaited<ReturnType<typeof claimDataGenerationJob>>>
type CandidateEvaluationTask = NonNullable<Awaited<ReturnType<typeof claimCandidateEvaluationRun>>>
type JudgeProgramVerificationTask = NonNullable<Awaited<ReturnType<typeof claimJudgeProgramVerificationJob>>>
type QualityEvaluationVerificationTask = NonNullable<Awaited<ReturnType<typeof claimQualityVerificationJob>>>
type DispatchTask = JudgeTask | HackTask | DataGenerationTask | CandidateEvaluationTask | JudgeProgramVerificationTask | QualityEvaluationVerificationTask

/**
 * 初始化 WebSocket 服务器
 */
export function initJudgeWebSocket(server: import('node:http').Server) {
  acceptingJudgeTasks = true
  const strictHome = singleHomeMode() === 'strict'
  const nodeCredentials = strictHome ? parseJudgeNodeCredentials(process.env.JUDGE_NODE_TOKENS_JSON) : null
  const judgeToken = process.env.JUDGE_TOKEN?.trim()
  const allowUnauthenticatedLocalJudge =
    process.env.ALLOW_UNAUTHENTICATED_JUDGE === 'true'

  if (!strictHome && !judgeToken && !allowUnauthenticatedLocalJudge) {
    logger.error('judge_ws_no_token', {
      message: 'JUDGE_TOKEN must be set unless loopback-only development is explicitly enabled'
    })
    throw new Error('JUDGE_TOKEN is required')
  }

  wss = new WebSocketServer({ server, path: '/ws/judge' })

  // 服务启动时恢复悬空任务
  if (process.env.SKIP_JUDGE_RECOVERY !== 'true') recoverAllStaleTasks()

  // 心跳检测定时器（每 30 秒）
  setInterval(() => {
    const now = Date.now()
    for (const [ws, lastPing] of judgeHeartbeats) {
      if (now - lastPing > 60 * 1000) { // 60 秒无心跳
        const judgeId = judges.get(ws)?.judgeId
        logger.warn('judge_heartbeat_timeout', { action: 'judge_ws', metadata: { judgeId } })
        ws.close() // 触发断连恢复
      }
    }
  }, 30 * 1000)

  // 超时任务扫描定时器（每 1 分钟）
  setInterval(async () => {
    try {
      const staleSubmissionCount = await recoverStaleJudgeAttempts({
        leaseBefore: new Date(),
        reason: 'Judge attempt lease expired',
      })
      const staleHacks = await transitionHackAttempts(prisma, {
        from: ['judging', 'finalizing'],
        to: 'queuing',
        where: { leaseExpiresAt: { lt: new Date() } },
        data: { judgeId: null, judgeStarted: null, fencingToken: null, leaseExpiresAt: null },
      })
      const staleGeneration = await prisma.problemDataGenerationJob.updateMany({
        where: { status: { in: ['running', 'finalizing'] }, leaseExpiresAt: { lt: new Date() } },
        data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null },
      })
      const staleVerification = await prisma.problemJudgeProgramVerificationJob.updateMany({
        where: { status: 'running', leaseExpiresAt: { lt: new Date() } },
        data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null },
      })
      const staleCandidateEvaluation = await prisma.candidateEvaluationRun.updateMany({
        where: { status: 'running', leaseExpiresAt: { lt: new Date() } },
        data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null },
      })
      const staleQualityVerification = await prisma.qualityEvaluationJob.updateMany({
        where: { status: 'QUEUED', verificationStatus: 'running', verificationLeaseExpiresAt: { lt: new Date() } },
        data: { verificationStatus: 'pending', verificationJudgeId: null, verificationFencingToken: null, verificationLeaseExpiresAt: null },
      })

      if (staleSubmissionCount > 0 || staleHacks.count > 0 || staleGeneration.count > 0 || staleVerification.count > 0 || staleCandidateEvaluation.count > 0 || staleQualityVerification.count > 0) {
        logger.warn('stale_tasks_recovered', {
          action: 'judge_ws',
          metadata: { submissionCount: staleSubmissionCount, hackCount: staleHacks.count, dataGenerationCount: staleGeneration.count, programVerificationCount: staleVerification.count, candidateEvaluationCount: staleCandidateEvaluation.count, qualityVerificationCount: staleQualityVerification.count }
        })
      }
    } catch (e: any) {
      logger.error('stale_scan_error', {
        action: 'judge_ws',
        metadata: { error: e.message }
      })
    }
  }, 60 * 1000)

  wss.on('connection', (ws, req) => {
    const clientIp = req.socket.remoteAddress
    const isLoopback =
      clientIp === '127.0.0.1' ||
      clientIp === '::1' ||
      clientIp === '::ffff:127.0.0.1'
    const requiresAuth =
      strictHome || Boolean(judgeToken) || !allowUnauthenticatedLocalJudge || !isLoopback

    // 从 URL query 或 first message 中获取 token
    let authenticated = !requiresAuth
    let authenticatedJudgeId: string | null = null

    logger.info('judge_ws_connected', {
      action: 'judge_ws',
      metadata: { clientIp, requiresAuth }
    })

    if (requiresAuth && !judgeToken && !nodeCredentials) {
      ws.send(JSON.stringify({
        type: 'error',
        payload: { message: 'Judge authentication is not configured' }
      }))
      ws.close()
      return
    }

    // 认证超时：10 秒内必须完成认证
    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        logger.warn('judge_ws_auth_timeout', { action: 'judge_ws' })
        ws.send(JSON.stringify({ type: 'error', payload: { message: 'Authentication timeout' } }))
        ws.close()
      }
    }, 10000)

    let storageMessages: Promise<void> = Promise.resolve()
    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data.toString())

        // 认证消息
        if (msg.type === 'auth') {
          const nodeIdentity = nodeCredentials ? authenticateJudgeNode(nodeCredentials, msg.payload) : null
          if ((nodeCredentials && !nodeIdentity) || (!nodeCredentials && judgeToken && msg.payload?.token !== judgeToken)) {
            logger.warn('judge_ws_auth_failed', { action: 'judge_ws' })
            clearTimeout(authTimeout)
            ws.send(JSON.stringify({ type: 'error', payload: { message: 'Invalid token' } }))
            ws.close()
            return
          }
          authenticated = true
          authenticatedJudgeId = nodeIdentity
          clearTimeout(authTimeout)
          ws.send(JSON.stringify({ type: 'auth_success' }))
          return
        }

        // 未认证时拒绝其他消息
        if (!authenticated) {
          ws.send(JSON.stringify({ type: 'error', payload: { message: 'Not authenticated' } }))
          return
        }

        if (strictHome && msg.type === 'register' && msg.payload?.judgeId !== authenticatedJudgeId) {
          ws.close(1008, 'Judge identity does not match credential')
          return
        }
        // 同一节点的报告、Quote 和回执按到达顺序处理；等待期间不阻塞心跳与结果。
        if (/^(capacity_|dataset_)/.test(msg.type)) {
          const pending = storageMessages.then(() => handleMessage(ws, msg))
          storageMessages = pending.catch(() => {})
          await pending
        } else if (['result', 'hack_result', 'data_generation_result', 'candidate_evaluation_result',
          'judge_program_verification_result', 'quality_evaluation_verification_result'].includes(msg.type)) {
          const connection = judges.get(ws)
          if (!connection) { await handleMessage(ws, msg); return }
          changeCount(judgeResultWrites, connection.judgeId, 1)
          try { await handleMessage(ws, msg) }
          catch (error) {
            logger.error('judge_result_persistence_failed', error instanceof Error ? error : new Error(String(error)),
              { action: 'judge_ws', metadata: { judgeId: connection.judgeId, resultType: msg.type } })
            ws.close(1011, 'result persistence unavailable')
          }
          finally { changeCount(judgeResultWrites, connection.judgeId, -1) }
        } else await handleMessage(ws, msg)
      } catch (e: any) {
        logger.error('judge_ws_parse_error', {
          action: 'judge_ws',
          metadata: { error: e.message }
        })
      }
    })

    ws.on('close', async () => {
      clearTimeout(authTimeout)
      const judge = judges.get(ws)
      if (judge) {
        // 断连时精准恢复该评测机的任务
        await judge.consumer?.destroy()
        if (judge.replicaConnectionId) await disconnectReplicaNode(judge.judgeId, judge.replicaConnectionId)

        logger.info('judge_ws_disconnected', {
          action: 'judge_ws',
          metadata: { judgeId: judge.judgeId }
        })
        judges.delete(ws)
      }
      judgeHeartbeats.delete(ws)
    })

    ws.on('error', (error) => {
      logger.error('judge_ws_error', {
        action: 'judge_ws',
        metadata: { error: error.message }
      })
    })
  })

  if (replicaTimer) clearInterval(replicaTimer)
  replicaTimer = setInterval(() => {
    if (replicaDispatching) return
    replicaDispatching = true
    void dispatchReplicaPlans().catch(error => logger.error('judge_replica_dispatch_failed', error instanceof Error ? error : new Error(String(error)), { action: 'judge_replica', metadata: {} })).finally(() => { replicaDispatching = false })
  }, 30_000)
  replicaTimer.unref()
  logger.info('judge_ws_started', {
    action: 'judge_ws',
    metadata: { path: '/ws/judge' }
  })
}

/**
 * Stop taking new work, allow in-flight Judge/Hack tasks to finish, then make
 * clients reconnect (1012 = service restart). Used by blue/green API promote.
 */
export async function drainJudgeWebSocket(timeoutMs = 30_000) {
  acceptingJudgeTasks = false
  for (const judge of judges.values()) judge.consumer?.notify?.()
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const processing = [...judges.values()].reduce((total, judge) => total + (judge.consumer?.processing.size || 0), 0)
    if (processing === 0) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const remaining = [...judges.values()].reduce((total, judge) => total + (judge.consumer?.processing.size || 0), 0)
  if (replicaTimer) clearInterval(replicaTimer)
  replicaTimer = null
  for (const ws of judges.keys()) ws.close(1012, 'API deployment')
  if (wss) await new Promise<void>(resolve => wss!.close(() => resolve()))
  logger.info('judge_ws_drained', { action: 'judge_ws', metadata: { remaining } })
  return { remaining }
}

/**
 * 服务启动时恢复所有悬空任务
 */
async function recoverAllStaleTasks() {
  try {
    const strict = process.env.JUDGE_HOME_MODE === 'strict'
    const now = new Date()
    const recoveredCount = await recoverStaleJudgeAttempts({
      reason: 'API restart recovered an unfinished Judge attempt',
      ...(strict ? { leaseBefore: now } : {}),
    })
    const recoveredHacks = await transitionHackAttempts(prisma, {
      from: ['judging', 'finalizing'],
      to: 'queuing',
      ...(strict ? { where: { leaseExpiresAt: { lt: now } } } : {}),
      data: { judgeId: null, judgeStarted: null, fencingToken: null, leaseExpiresAt: null },
    })
    const recoveredGeneration = await prisma.problemDataGenerationJob.updateMany({ where: { status: { in: ['running', 'finalizing'] }, ...(strict ? { leaseExpiresAt: { lt: now } } : {}) }, data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null } })
    const recoveredVerification = await prisma.problemJudgeProgramVerificationJob.updateMany({ where: { status: 'running', ...(strict ? { leaseExpiresAt: { lt: now } } : {}) }, data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null } })
    const recoveredCandidateEvaluation = await prisma.candidateEvaluationRun.updateMany({ where: { status: 'running', ...(strict ? { leaseExpiresAt: { lt: now } } : {}) }, data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null } })
    const recoveredQualityVerification = await prisma.qualityEvaluationJob.updateMany({ where: { status: 'QUEUED', verificationStatus: 'running', ...(strict ? { verificationLeaseExpiresAt: { lt: now } } : {}) }, data: { verificationStatus: 'pending', verificationJudgeId: null, verificationFencingToken: null, verificationLeaseExpiresAt: null } })

    if (recoveredCount > 0 || recoveredHacks.count > 0 || recoveredGeneration.count > 0 || recoveredVerification.count > 0 || recoveredCandidateEvaluation.count > 0 || recoveredQualityVerification.count > 0) {
      logger.info('startup_recovered_stale_tasks', {
        action: 'judge_ws',
        metadata: { submissionCount: recoveredCount, hackCount: recoveredHacks.count, dataGenerationCount: recoveredGeneration.count, programVerificationCount: recoveredVerification.count, candidateEvaluationCount: recoveredCandidateEvaluation.count, qualityVerificationCount: recoveredQualityVerification.count }
      })
    }
  } catch (e: any) {
    logger.error('startup_recovery_error', {
      action: 'judge_ws',
      metadata: { error: e.message }
    })
  }
}

/**
 * 处理消息
 */
async function handleMessage(ws: WebSocket, msg: any) {
  const heartbeat = getHeartbeatAction(msg.type)
  if (heartbeat.handled) {
    judgeHeartbeats.set(ws, Date.now())
    const connection = judges.get(ws)
    if (connection?.replicaConnectionId) await heartbeatReplicaNode(connection.judgeId, connection.replicaConnectionId)
    if (heartbeat.reply) {
      ws.send(JSON.stringify({ type: heartbeat.reply }))
    }
    return
  }

  switch (msg.type) {
    case 'capacity_quote': {
      const connection = judges.get(ws)
      if (!connection?.replicaConnectionId || !connection.capabilities.includes('single_home_capacity_v1')) throw new Error('CAPACITY_SESSION_REQUIRED')
      await acceptHomeDatasetQuote(connection.judgeId, connection.replicaConnectionId, msg.payload)
      break
    }
    case 'capacity_report':
    case 'capacity_receipt': {
      const connection = judges.get(ws)
      if (!connection?.replicaConnectionId || connection.protocolVersion < 3
        || !connection.capabilities.includes('single_home_capacity_v1')) throw new Error('CAPACITY_SESSION_REQUIRED')
      if (msg.type === 'capacity_report') {
        await acceptHomeCapacityReport(connection.judgeId, connection.replicaConnectionId, msg.payload)
        ws.send(JSON.stringify({ type: 'capacity_report_ack', payload: { connectionId: connection.replicaConnectionId, reportSeq: msg.payload.reportSeq } }))
      } else {
        await settleHomeCapacityReservation(connection.judgeId, connection.replicaConnectionId, msg.payload)
        ws.send(JSON.stringify({ type: 'capacity_receipt_ack', payload: { connectionId: connection.replicaConnectionId, reservationToken: msg.payload.reservationToken, operationId: msg.payload.operationId } }))
      }
      break
    }
    case 'dataset_sync_status':
    case 'dataset_replica_report': {
      const connection = judges.get(ws)
      if (!connection?.replicaConnectionId || !connection.capabilities.includes('dataset_replication_v1')) throw new Error('REPLICA_SESSION_REQUIRED')
      let payload = msg.payload
      if (msg.type === 'dataset_replica_report' && !payload?.replicaId) {
        const row = await prisma.problemTestSetReplica.findUnique({ where: { judgeId_problemId_slot_manifestHash: { judgeId: connection.judgeId, problemId: payload?.problemId, slot: payload?.slot, manifestHash: payload?.manifestHash } } })
        if (!row) throw new Error('REPLICA_NOT_OWNED')
        payload = { ...payload, replicaId: row.id }
      }
      await acceptReplicaStatus(connection.judgeId, connection.replicaConnectionId, payload)
      break
    }
    case 'dataset_inventory': {
      const connection = judges.get(ws)
      if (!connection?.replicaConnectionId || !connection.capabilities.includes('dataset_replication_v1')) throw new Error('REPLICA_SESSION_REQUIRED')
      await reconcileReplicaInventory(connection.judgeId, connection.replicaConnectionId, msg.payload)
      break
    }
    case 'register':
      await handleRegister(ws, msg.payload)
      break
    case 'start':
      await handleStart(ws, msg.payload)
      break
    case 'config':
      await handleConfig(ws, msg.payload)
      break
    case 'ops_status_response':
      acceptOpsProbe(ws, msg.payload)
      break
    case 'result':
      await handleResult(ws, msg.payload)
      break
    case 'task_progress': {
      const connection = judges.get(ws)
      if (!connection || !validTaskProgress(msg.payload)) throw new Error('INVALID_TASK_PROGRESS')
      const accepted = await connection.consumer?.handleProgress(msg.payload) || false
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({
        type: 'task_progress_ack', payload: {
          taskType: msg.payload.taskType, taskId: msg.payload.taskId, fencingToken: msg.payload.fencingToken,
          sequence: msg.payload.sequence, accepted,
        },
      }))
      break
    }
    case 'hack_result':
      await handleHackResult(ws, msg.payload)
      break
    case 'data_generation_result':
      await handleDataGenerationResult(ws, msg.payload)
      break
    case 'candidate_evaluation_result':
      await handleCandidateEvaluationResult(ws, msg.payload)
      break
    case 'judge_program_verification_result':
      await handleJudgeProgramVerificationResult(ws, msg.payload)
      break
    case 'quality_evaluation_verification_result':
      await handleQualityEvaluationVerificationResult(ws, msg.payload)
      break
    default:
      logger.warn('judge_ws_unknown_message', {
        action: 'judge_ws',
        metadata: { type: msg.type }
      })
  }
}

async function handleDataGenerationResult(ws: WebSocket, payload: any) {
  const connection = judges.get(ws)
  if (!connection) return
  const outcome = await finalizeDataGenerationJob(connection.judgeId, payload, executionSessionFor(connection))
  if (outcome.stale) { ws.close(1011, 'data generation ownership unavailable'); return }
  connection.consumer?.handleResult('data_generation', String(payload?.jobId || ''), payload)
  sendPersistedResultAck(ws, connection, 'data_generation', String(payload?.jobId || ''), payload)
}

async function handleCandidateEvaluationResult(ws: WebSocket, payload: any) {
  const connection = judges.get(ws)
  if (!connection) return
  let outcome: Awaited<ReturnType<typeof finalizeCandidateEvaluationRun>>
  try { outcome = await finalizeCandidateEvaluationRun(connection.judgeId, payload, executionSessionFor(connection)) }
  catch (error: any) {
    logger.error('candidate_evaluation_finalize_error', { action: 'judge_consumer', metadata: { runId: payload?.runId, error: error.message } })
    ws.close(1011, 'candidate evaluation persistence unavailable')
    return
  }
  if (outcome.stale) { ws.close(1011, 'candidate evaluation ownership unavailable'); return }
  connection.consumer?.handleResult('candidate_evaluation', String(payload?.runId || ''), payload)
  sendPersistedResultAck(ws, connection, 'candidate_evaluation', String(payload?.runId || ''), payload)
}

async function handleJudgeProgramVerificationResult(ws: WebSocket, payload: any) {
  const connection = judges.get(ws)
  if (!connection) return
  const outcome = await finalizeJudgeProgramVerificationJob(connection.judgeId, payload, executionSessionFor(connection))
  if (outcome.stale) { ws.close(1011, 'program verification ownership unavailable'); return }
  connection.consumer?.handleResult('judge_program_verification', String(payload?.jobId || ''), payload)
  sendPersistedResultAck(ws, connection, 'judge_program_verification', String(payload?.jobId || ''), payload)
}

async function handleQualityEvaluationVerificationResult(ws: WebSocket, payload: any) {
  const connection = judges.get(ws)
  if (!connection) return
  const persisted = await finalizeQualityVerificationJob(connection.judgeId, payload, executionSessionFor(connection))
  if (!persisted) { ws.close(1011, 'quality verification ownership unavailable'); return }
  connection.consumer?.handleResult('quality_evaluation_verification', String(payload?.jobId || ''), payload)
  sendPersistedResultAck(ws, connection, 'quality_evaluation_verification', String(payload?.jobId || ''), payload)
}

/**
 * 处理评测机注册
 */
async function handleRegister(ws: WebSocket, payload: RegisterMessage['payload']) {
  if (!isCompatibleJudgeRegistration(payload)) {
    ws.send(JSON.stringify({ type: 'error', payload: { code: 'JUDGE_PROTOCOL_INCOMPATIBLE', message: 'Judge protocol or capabilities are incompatible', acceptedProtocol: JUDGE_PROTOCOL_RANGE } }))
    ws.close(1002, 'Incompatible judge protocol')
    return
  }
  const { judgeId, languages, judgeVersion, protocolVersion, capabilities } = payload

  if (judges.has(ws) || [...judges.values()].some(connection => connection.judgeId === judgeId)) {
    ws.close(1008, 'Duplicate judge identity')
    return
  }
  const replicaConnectionId = await registerReplicaNode(payload, message => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)) })
  judges.set(ws, {
    ws,
    judgeId,
    languages,
    judgeVersion,
    protocolVersion,
    capabilities,
    replicaConnectionId,
    processBootId: payload.processBootId ?? null,
    releaseId: payload.releaseId ?? null,
    consumer: null
  })

  judgeHeartbeats.set(ws, Date.now())

  logger.info('judge_ws_registered', {
    action: 'judge_ws',
    metadata: { judgeId, languages, judgeVersion, protocolVersion, capabilities }
  })

  // 发送确认
  ws.send(JSON.stringify({
    type: 'registered',
    payload: { judgeId, connectionId: replicaConnectionId, processBootId: payload.processBootId ?? null,
      capabilities: payload.processBootId
        ? [JUDGE_RESULT_PERSISTED_ACK_CAPABILITY, OPS_PROBE_CAPABILITY]
          .filter(capability => capabilities.includes(capability)) : [] }
  }))
}

/**
 * 处理评测机启动消费
 */
async function handleStart(ws: WebSocket, payload: { concurrency?: number; judgeId?: string }) {
  const judge = judges.get(ws)
  if (!judge) {
    ws.send(JSON.stringify({ type: 'error', payload: { message: 'Not registered' } }))
    return
  }

  if (payload.judgeId && payload.judgeId !== judge.judgeId) {
    ws.close(1008, 'Judge identity cannot change')
    return
  }
  const judgeId = judge.judgeId
  const concurrency = await approvedConcurrency(judge, payload.concurrency)
  if (judge.consumer) {
    judge.consumer.setConcurrency(concurrency)
  } else {
    const consumer = new JudgeConsumer(ws, judgeId, concurrency)
    judge.consumer = consumer
    consumer.consuming = true
    void consumer.consume().catch(error => {
      logger.error('judge_consumer_failed', new Error(error instanceof Error ? error.name + ': ' + error.message : JSON.stringify(error)), { metadata: { judgeId } })
      ws.close(1011, 'Judge consumer unavailable')
    })
  }

  ws.send(JSON.stringify({
    type: 'started',
    payload: { judgeId, concurrency }
  }))

  logger.info('judge_consumer_started', {
    action: 'judge_ws',
    metadata: { judgeId, concurrency }
  })
}

/**
 * 处理动态调整并发
 */
async function approvedConcurrency(judge: JudgeConnection, requested?: number) {
  const value = Number.isSafeInteger(requested) && requested! > 0 ? requested! : 1
  if (singleHomeMode() !== 'strict') return value
  const node = await prisma.judgeNode.findUnique({ where: { judgeId: judge.judgeId } })
  if (!node?.budgetApprovedAt || !node.effectiveJudgeSlots || node.connectionId !== judge.replicaConnectionId
    || node.processBootId !== judge.processBootId) throw new Error('JUDGE_EXECUTION_BUDGET_REQUIRED')
  return Math.min(value, node.effectiveJudgeSlots)
}

async function handleConfig(ws: WebSocket, payload: { concurrency?: number }) {
  const judge = judges.get(ws)
  if (!judge?.consumer) {
    logger.warn('config_no_consumer', {
      action: 'judge_ws',
      metadata: { judgeId: judge?.judgeId }
    })
    return
  }

  if (payload.concurrency && Number.isSafeInteger(payload.concurrency) && payload.concurrency > 0) {
    judge.consumer.setConcurrency(await approvedConcurrency(judge, payload.concurrency))
  }
}

/**
 * 处理评测结果
 */
async function handleResult(ws: WebSocket, payload: any) {
  const { submissionId, result, time, wallTime, memory, score, timeoutReason, metricSource } = payload

  const connection = judges.get(ws)
  const resultReceivedAt = new Date()

  logger.info('judge_ws_result', {
    action: 'judge_ws',
    metadata: { submissionId, result, time, wallTime, memory, score, timeoutReason, metricSource }
  })

  // 更新数据库
  try {
    if (!connection?.judgeId) return
    const claimed = await retryJudgePersistence(
      () => persistOwnedSubmissionResult(payload, connection.judgeId, resultReceivedAt, executionSessionFor(connection)),
      { taskType: 'submission', taskId: String(submissionId) },
    )
    if (!claimed) {
      logger.warn('judge_ws_stale_result_ignored', {
        action: 'judge_ws', metadata: { submissionId, judgeId: connection.judgeId },
      })
      ws.close(1011, 'submission ownership unavailable')
      return
    }

    connection.consumer?.handleResult('submission', String(submissionId), payload)
    sendPersistedResultAck(ws, connection, 'submission', String(submissionId), payload)

    logger.info('judge_ws_db_updated', { action: 'judge_ws', metadata: { submissionId } })

  } catch (e: any) {
    logger.error('judge_ws_update_error', {
      action: 'judge_ws',
      metadata: { submissionId, error: e.message }
    })
    // Keep the task in the Consumer ownership map. Closing the socket invokes
    // conditional destroy() recovery; it can no longer overwrite a terminal
    // result that won the CAS while the connection was closing.
    ws.close(1011, 'database persistence unavailable')
  }
}

export async function retryJudgePersistence<T>(
  operation: () => Promise<T>,
  context: { taskType: 'submission' | 'hack'; taskId: string },
): Promise<T> {
  const timeoutMs = Math.max(1_000, Number(process.env.JUDGE_RESULT_DB_RETRY_MS || 60_000))
  const deadline = Date.now() + timeoutMs
  let attempt = 0
  while (true) {
    try {
      return await operation()
    } catch (error: any) {
      attempt++
      if (Date.now() >= deadline) throw error
      const delayMs = Math.min(2_000, 100 * (2 ** Math.min(attempt - 1, 5)))
      logger.warn('judge_result_persistence_retry', {
        action: 'judge_ws',
        metadata: { ...context, attempt, delayMs, error: error.message },
      })
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }
}

export async function persistOwnedSubmissionResult(payload: any, judgeId: string, resultReceivedAt = new Date(), session?: JudgeExecutionSession): Promise<boolean> {
  const submissionId = Number.parseInt(String(payload?.submissionId || ''), 10)
  const judgeRunId = Number(payload?.judgeRunId || 0)
  const judgeAttemptId = Number(payload?.judgeAttemptId || 0)
  const fencingToken = String(payload?.fencingToken || '')
  if (!Number.isSafeInteger(submissionId) || !judgeId || !Number.isSafeInteger(judgeRunId) || !Number.isSafeInteger(judgeAttemptId) || judgeRunId <= 0 || judgeAttemptId <= 0 || !fencingToken) return false
  const result = normalizeResult(payload.result)
  const submission = await finalizeOwnedJudgeAttempt({
    submissionId,
    judgeRunId,
    judgeAttemptId,
    fencingToken,
    judgeId,
    home: payload.home,
    session,
    performance: {
      resultReceivedAt,
      dispatchLatencyMs: payload.phaseMetrics?.dispatchMs,
      compileLatencyMs: payload.phaseMetrics?.compileMs,
      runLatencyMs: payload.phaseMetrics?.runMs,
    },
    projection: {
      result,
      timeUsed: payload.time,
      wallTimeUsed: payload.wallTime ?? null,
      memoryUsed: payload.memory ?? null,
      timeoutReason: payload.timeoutReason ?? null,
      metricSource: payload.metricSource ?? null,
      score: payload.score ?? null,
      cases: payload.cases ? JSON.stringify(payload.cases) : null,
      subtasks: payload.subtasks ? JSON.stringify(payload.subtasks) : null,
      errorMessage: payload.message,
    },
  })
  if (!submission) return false
  try {
    await onSubmissionJudged(submission)
  } catch (syncErr: any) {
    logger.error('judge_ws_sync_error', {
      action: 'judge_ws', metadata: { submissionId, error: syncErr.message },
    })
  }
  return true
}

async function handleHackResult(ws: WebSocket, payload: any) {
  const hackAttemptId = String(payload?.hackAttemptId || '')
  if (!hackAttemptId) return
  const connection = judges.get(ws)
  logger.info('judge_ws_hack_result', {
    action: 'judge_ws',
    metadata: {
      hackAttemptId,
      outcome: payload.outcome,
      baselineResult: payload.baselineResult,
      candidateResult: payload.candidateResult,
    },
  })
  try {
    await retryJudgePersistence(
      () => finalizeHackResult(payload, { judgeId: connection?.judgeId, session: executionSessionFor(connection) }),
      { taskType: 'hack', taskId: hackAttemptId },
    )
    const stored = await prisma.problemHackAttempt.findUnique({ where: { id: Number(hackAttemptId) },
      select: { status: true, fencingToken: true } })
    if (!stored || stored.fencingToken !== payload?.fencingToken
      || !['accepted', 'rejected', 'stale', 'system_error'].includes(stored.status)) {
      ws.close(1011, 'hack result persistence unconfirmed')
      return
    }
    connection?.consumer?.handleResult('hack', hackAttemptId, payload)
    if (connection) sendPersistedResultAck(ws, connection, 'hack', hackAttemptId, payload)
  } catch (error: any) {
    logger.error('judge_ws_hack_finalize_error', {
      action: 'judge_ws',
      metadata: { hackAttemptId, error: error.message },
    })
    ws.close(1011, 'database persistence unavailable')
  }
}

/**
 * 重新评测提交（rejudge）
 * 将提交状态重置为 queuing，Consumer 会自动消费
 */
export async function rejudgeSubmission(submissionId: number, requestedBy = 'system'): Promise<{ success: boolean; message: string }> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId }
  })

  if (!submission) {
    return { success: false, message: '提交不存在' }
  }

  if (!submission.problemInternalId) {
    return { success: false, message: '提交缺少题目内部 ID' }
  }

  const queued = await rejudgeSubmissionWithRun(submissionId, requestedBy)
  if (!queued) return { success: false, message: '提交正在排队或评测中，未重复加入队列' }

  logger.info('rejudge_queued', {
    action: 'rejudge',
    metadata: { submissionId }
  })

  return { success: true, message: '已加入评测队列' }
}

/**
 * 获取评测机状态
 */
export function getJudgeStatus() {
  return {
    totalJudges: judges.size,
    activeConsumers: Array.from(judges.values()).filter(j => j.consumer?.consuming).length,
    judges: Array.from(judges.values()).map(j => ({
      judgeId: j.judgeId,
      languages: j.languages,
      consuming: j.consumer?.consuming || false,
      concurrency: j.consumer?.concurrency || 0,
      processingCount: j.consumer?.processing.size || 0
    }))
  }
}

// 导出 dispatchJudgeTask 为空函数（兼容旧代码）
export async function dispatchJudgeTask(params: any): Promise<any> {
  // 新模式：不再直接分发，任务入队后由 Consumer 自动消费
  throw new Error('dispatchJudgeTask 已废弃，请使用 Submission 入队模式')
}
