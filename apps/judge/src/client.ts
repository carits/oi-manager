/**
 * WebSocket 客户端
 *
 * Hydro-style 持久化队列模式：
 * - 服务端 Consumer 主动从 Submission 表消费任务
 * - 客户端发送 start 消息启动服务端消费
 * - 并发由服务端通过 WebSocket config 消息控制
 * - 心跳检测（每 30 秒发送 ping）
 */

import WebSocket from 'ws'
import { AsyncLocalStorage } from 'node:async_hooks'
import { config } from './config'
import { judge } from './judge'
import { judgeHack } from './hack'
import type { HackMessage, HackResultMessage, JudgeMessage, JudgeRequest, ResultMessage, RegisterMessage, WSMessage } from './types'
import { getClientHeartbeatReply } from './protocol'
import { judgeTelemetry, type TaskType } from './telemetry'
import { generateTestdata } from './data-generation'
import type { DataGenerationMessage, DataGenerationResultMessage } from './types'
import type { JudgeProgramVerificationMessage, JudgeProgramVerificationResultMessage } from './types'
import { verifyJudgeProgram } from './judge-program-verification'
import { evaluateCandidate } from './candidate-evaluation'
import type { CandidateEvaluationMessage, CandidateEvaluationResultMessage } from './types'
import type { QualityEvaluationVerificationMessage, QualityEvaluationVerificationResultMessage } from './types'
import { verifyQualityEvaluation } from './quality-evaluation-verification'
import { prepareJudgeAssets } from './asset-cache'
import type { JudgeAssetManifest } from '@oi-manager/shared'

export function buildJudgeRequest(payload: JudgeMessage['payload']): JudgeRequest {
  return {
    ...payload,
    config: payload.config ?? payload.problemConfig ?? {},
  }
}

class JudgeClient {
  private ws: WebSocket | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private isConnected = false
  private isAuthenticated = false
  private judgeId: string | null = null
  private readonly deliveryContext = new AsyncLocalStorage<{ id: string; socket: WebSocket }>()

  connect() {
    const url = `${config.backendUrl}/ws/judge`

    console.log(`[Judge] Connecting to ${url}...`)
    judgeTelemetry.increment('connection.attempted')

    const socket = new WebSocket(url)
    this.ws = socket

    this.ws.on('open', () => {
      if (this.ws !== socket) { socket.close(); return }
      console.log('[Judge] Connected to backend')
      this.isConnected = true
      judgeTelemetry.setConnection(true)

      // 如果有 token，先发送认证消息
      if (config.judgeToken) {
        const authMsg = {
          type: 'auth',
          payload: { token: config.judgeToken }
        }
        socket.send(JSON.stringify(authMsg))
        console.log('[Judge] Sent authentication message')
      } else {
        // 开发环境无 token，直接注册
        this.register()
      }
    })

    this.ws.on('message', async (data: Buffer) => {
      if (this.ws !== socket) return
      try {
        const msg: WSMessage = JSON.parse(data.toString())
        const taskTypes: Record<string, TaskType> = { judge: 'submission', hack: 'hack', data_generation: 'data_generation', candidate_evaluation: 'candidate_evaluation', judge_program_verification: 'judge_program_verification', quality_evaluation_verification: 'quality_evaluation_verification' }
        const type = taskTypes[msg.type]
        const id = msg.payload?.opsDeliveryId
        if (type && typeof id === 'string') {
          judgeTelemetry.beginDelivery(id, type)
          const startedAt = type === 'submission' || type === 'hack' ? null : judgeTelemetry.startTask(type)
          await this.deliveryContext.run({ id, socket }, async () => {
            try { await this.handleMessage(msg) }
            catch (error) { socket.close(1011, 'task infrastructure unavailable'); throw error }
            finally {
              if (startedAt !== null) judgeTelemetry.finishTask(type, socket.readyState === WebSocket.OPEN ? 'finished' : 'infrastructure_retry', startedAt)
              if (socket.readyState !== WebSocket.OPEN || socket !== this.ws) judgeTelemetry.acknowledge(id)
            }
          })
        } else await this.handleMessage(msg)
      } catch (e: any) {
        judgeTelemetry.increment('message.parse_failed')
        console.error('[Judge] Failed to parse message:', e.message)
      }
    })

    this.ws.on('close', () => {
      if (this.ws !== socket) return
      console.log('[Judge] Disconnected from backend')
      this.isConnected = false
      this.isAuthenticated = false
      this.judgeId = null
      this.stopHeartbeat()
      judgeTelemetry.setConnection(false)
      judgeTelemetry.abandonAcknowledgments()
      this.scheduleReconnect()
    })

    this.ws.on('error', (err) => {
      judgeTelemetry.increment('connection.error')
      console.error('[Judge] WebSocket error:', err.message)
    })
  }

  private register() {
    // 注册评测机
    const registerMsg: RegisterMessage = {
      type: 'register',
      payload: {
        judgeId: config.judgeId,
        opsProtocolVersion: 1,
        runtime: { releaseId: judgeTelemetry.snapshot().runtime.releaseId, commitSha: judgeTelemetry.snapshot().runtime.commitSha, componentHash: judgeTelemetry.snapshot().runtime.componentHash },
        languages: ['c', 'c11', 'cpp', 'cpp11', 'cpp14', 'cpp17', 'cpp20', 'python3']
      }
    }
    this.send(registerMsg)
  }

  private async handleMessage(msg: WSMessage) {
    if (msg.type === 'result_ack') {
      if (msg.payload?.schemaVersion === 1 && typeof msg.payload?.opsDeliveryId === 'string') judgeTelemetry.acknowledge(msg.payload.opsDeliveryId)
      this.sendExecutionState()
      return
    }
    if (msg.type === 'node_control') {
      if (msg.payload?.schemaVersion === 1 && typeof msg.payload?.paused === 'boolean' && typeof msg.payload?.generation === 'string') {
        judgeTelemetry.setControl(msg.payload.paused, msg.payload.generation)
        this.sendExecutionState()
      }
      return
    }
    const payload = msg.payload as { assets?: JudgeAssetManifest; testdataPath?: string } | undefined
    if (payload?.assets) {
      try {
        payload.testdataPath = await prepareJudgeAssets(payload.assets, config.testdataDir, config.backendUrl)
      } catch {
        judgeTelemetry.increment('assets.infrastructure_failure')
        console.warn('[Judge] 评测文件准备失败，任务将重新排队')
        this.ws?.close(1011, 'judge assets unavailable')
        return
      }
    }
    const context = this.deliveryContext.getStore()
    if (context) judgeTelemetry.setStage(context.id, 'executing')
    judgeTelemetry.noteMessage()
    const heartbeatReply = getClientHeartbeatReply(msg.type)
    if (heartbeatReply !== undefined) {
      if (heartbeatReply) {
        this.send({ type: heartbeatReply, payload: {} })
      }
      return
    }

    switch (msg.type) {
      case 'auth_success':
        console.log('[Judge] Authentication successful')
        this.isAuthenticated = true
        judgeTelemetry.setAuthenticated(true)
        this.register()
        break
      case 'error':
        console.error('[Judge] Server error:', msg.payload?.message)
        if (msg.payload?.message?.includes('token') || msg.payload?.message?.includes('auth')) {
          this.isAuthenticated = false
          judgeTelemetry.setAuthenticated(false)
          this.ws?.close()
        }
        break
      case 'registered':
        // 服务端确认注册成功
        this.judgeId = msg.payload?.judgeId || config.judgeId
        judgeTelemetry.setJudgeId(this.judgeId || config.judgeId)
        judgeTelemetry.setCapacity(config.maxConcurrent)
        console.log('[Judge] Registration confirmed, judgeId:', this.judgeId)
        // 注册成功后发送 start 消息启动服务端 Consumer
        this.send({
          type: 'start',
          payload: {
            judgeId: this.judgeId,
            concurrency: config.maxConcurrent
          }
        })
        // 启动心跳
        this.startHeartbeat()
        break
      case 'started':
        console.log('[Judge] Consumer started, concurrency:', msg.payload?.concurrency)
        break
      case 'judge':
        await this.handleJudgeTask(msg as JudgeMessage)
        break
      case 'hack':
        await this.handleHackTask(msg as HackMessage)
        break
      case 'data_generation':
        await this.handleDataGenerationTask(msg as DataGenerationMessage)
        break
      case 'candidate_evaluation':
        await this.handleCandidateEvaluationTask(msg as CandidateEvaluationMessage)
        break
      case 'judge_program_verification':
        await this.handleJudgeProgramVerificationTask(msg as JudgeProgramVerificationMessage)
        break
      case 'quality_evaluation_verification':
        await this.handleQualityEvaluationVerificationTask(msg as QualityEvaluationVerificationMessage)
        break
      default:
        judgeTelemetry.increment('message.unknown')
        console.log('[Judge] Unknown message type:', msg.type)
    }
  }

  private async handleDataGenerationTask(msg: DataGenerationMessage) {
    const result = await generateTestdata(msg.payload)
    if (result.retryable) { this.ws?.close(1011, 'data generation infrastructure unavailable'); return }
    const response: DataGenerationResultMessage = { type: 'data_generation_result', payload: result }
    this.send(response)
  }

  private async handleCandidateEvaluationTask(msg: CandidateEvaluationMessage) {
    const result = await evaluateCandidate(msg.payload)
    const response: CandidateEvaluationResultMessage = { type: 'candidate_evaluation_result', payload: result }
    this.send(response)
  }

  private async handleQualityEvaluationVerificationTask(msg: QualityEvaluationVerificationMessage) {
    const result = await verifyQualityEvaluation(msg.payload)
    if (result.retryable) { this.ws?.close(1011, 'quality verification infrastructure unavailable'); return }
    const response: QualityEvaluationVerificationResultMessage = { type: 'quality_evaluation_verification_result', payload: result }
    this.send(response)
  }

  private async handleJudgeProgramVerificationTask(msg: JudgeProgramVerificationMessage) {
    const result = await verifyJudgeProgram(msg.payload)
    if (result.retryable) { this.ws?.close(1011, 'program verification infrastructure unavailable'); return }
    const response: JudgeProgramVerificationResultMessage = { type: 'judge_program_verification_result', payload: result }
    this.send(response)
  }

  private async handleHackTask(msg: HackMessage) {
    const { hackAttemptId, problemId } = msg.payload
    console.log(`[Judge] Received Hack task: attempt=${hackAttemptId}, problem=${problemId}`)
    const telemetryStartedAt = judgeTelemetry.startTask('hack')
    let payload
    try {
      payload = await judgeHack(msg.payload)
    } catch (error: any) {
      payload = { hackAttemptId, outcome: 'system_error' as const, message: error.message }
    }
    if (payload.retryable) {
      judgeTelemetry.finishTask('hack', 'infrastructure_retry', telemetryStartedAt)
      console.warn(`[Judge] Retryable Hack infrastructure failure: attempt=${hackAttemptId}; reconnecting for requeue`)
      this.ws?.close(1011, 'sandbox infrastructure unavailable')
      return
    }
    const result: HackResultMessage = { type: 'hack_result', payload }
    judgeTelemetry.finishTask('hack', payload.outcome || 'unknown', telemetryStartedAt)
    this.send(result)
  }

  private async handleJudgeTask(msg: JudgeMessage) {
    const request = buildJudgeRequest(msg.payload)
    const {
      submissionId,
      judgeRunId,
      judgeAttemptId,
      fencingToken,
      dispatchedAt,
      problemId,
      code,
      language,
      testdataPath,
    } = request

    console.log(`[Judge] Received task: submission=${submissionId}, problem=${problemId}, lang=${language}`)
    const telemetryStartedAt = judgeTelemetry.startTask('submission')
    const receivedAt = Date.now()
    const judgeStartedAt = performance.now()

    // 直接执行评测任务（无 PQueue，并发由服务端 Consumer 控制）
    try {
      const result = await judge(request)

      if (result.retryable) {
        judgeTelemetry.finishTask('submission', 'infrastructure_retry', telemetryStartedAt)
        console.warn(`[Judge] Retryable infrastructure failure: submission=${submissionId}; reconnecting for requeue`)
        this.ws?.close(1011, 'sandbox infrastructure unavailable')
        return
      }

      console.log(`[Judge] Task completed: submission=${submissionId}, result=${result.result}`)
      judgeTelemetry.finishTask('submission', result.result, telemetryStartedAt)

      const resultMsg: ResultMessage = {
        type: 'result',
        payload: {
          ...result,
          judgeRunId,
          judgeAttemptId,
          fencingToken,
          phaseMetrics: {
            ...result.phaseMetrics,
            dispatchMs: typeof dispatchedAt === 'number' ? Math.max(0, receivedAt - dispatchedAt) : undefined,
            judgeTotalMs: Math.max(0, Math.round(performance.now() - judgeStartedAt)),
            runMs: Math.max(0, Math.round(performance.now() - judgeStartedAt) - (result.phaseMetrics?.compileMs || 0)),
          },
        }
      }
      this.send(resultMsg)
    } catch (e: any) {
      judgeTelemetry.finishTask('submission', 'system_error', telemetryStartedAt)
      console.error(`[Judge] Task failed: submission=${submissionId}`, e.message)

      const resultMsg: ResultMessage = {
        type: 'result',
        payload: {
          submissionId,
          judgeRunId,
          judgeAttemptId,
          fencingToken,
          result: 'System Error',
          time: 0,
          memory: 0,
          score: 0,
          cases: [],
          message: e.message,
          phaseMetrics: {
            dispatchMs: typeof dispatchedAt === 'number' ? Math.max(0, receivedAt - dispatchedAt) : undefined,
            judgeTotalMs: Math.max(0, Math.round(performance.now() - judgeStartedAt)),
          }
        }
      }
      this.send(resultMsg)
    }
  }

  private send(msg: WSMessage) {
    const context = this.deliveryContext.getStore()
    if (context && ['result', 'hack_result', 'data_generation_result', 'candidate_evaluation_result', 'judge_program_verification_result', 'quality_evaluation_verification_result'].includes(msg.type)) {
      if (context.socket !== this.ws || context.socket.readyState !== WebSocket.OPEN) { judgeTelemetry.acknowledge(context.id); return }
      msg = { ...msg, payload: { ...msg.payload, opsDeliveryId: context.id } }
      judgeTelemetry.setStage(context.id, 'awaiting_ack')
    }
    if (this.ws && this.isConnected) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  private sendExecutionState() {
    this.send({ type: 'node_state', payload: { schemaVersion: 1, ...judgeTelemetry.executionSummary(), generation: judgeTelemetry.snapshot().control?.generation || 'unknown' } })
  }

  private startHeartbeat() {
    this.heartbeatTimer = setInterval(() => {
      if (this.isConnected) {
        this.send({ type: 'ping', payload: {} })
      }
    }, 30 * 1000) // 每 30 秒发送心跳
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    this.reconnectTimer = setTimeout(() => {
      console.log('[Judge] Reconnecting...')
      this.connect()
    }, 5000)
  }

  disconnect() {
    this.stopHeartbeat()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    this.isConnected = false
    judgeTelemetry.setConnection(false)
  }
}

export const client = new JudgeClient()
