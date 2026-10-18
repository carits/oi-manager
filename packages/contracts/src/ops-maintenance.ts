import { z } from 'zod'

const judgeId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const releaseId = z.string().regex(/^[a-f0-9]{64}$/)

/** 本机 Ops socket 的固定请求；不接收命令、SQL 或任意路径。 */
export const OpsJudgeRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('judge.status'), judgeId, allowedPeerJudgeIds: z.array(judgeId).max(16) }),
  z.strictObject({ action: z.literal('judge.drain'), judgeId, allowedPeerJudgeIds: z.array(judgeId).max(16), minimumRemainingSlots: z.number().int().min(1).max(1024), maintenanceWindowAccepted: z.boolean() }),
  z.strictObject({ action: z.literal('judge.resume'), judgeId, allowedPeerJudgeIds: z.array(judgeId).max(16), generation: z.uuid(), expectedReleaseId: releaseId }),
])

export const OpsJudgeFactsSchema = z.strictObject({
  schemaVersion: z.literal(2),
  judgeId, generation: z.uuid().nullable(), supported: z.boolean(), accepting: z.boolean(),
  claiming: z.number().int().nonnegative(), pendingWrites: z.number().int().nonnegative(),
  processing: z.number().int().nonnegative(), connected: z.boolean(),
  connectionId: z.string().min(1).nullable(), processBootId: z.uuid().nullable(),
  serverNonterminal: z.number().int().nonnegative(),
  serverNonterminalByType: z.strictObject({
    submission: z.number().int().nonnegative(), hack: z.number().int().nonnegative(),
    data_generation: z.number().int().nonnegative(), candidate_evaluation: z.number().int().nonnegative(),
    judge_program_verification: z.number().int().nonnegative(),
    quality_evaluation_verification: z.number().int().nonnegative(),
  }),
  localProbe: z.strictObject({
    connectionId: z.string().min(1), processBootId: z.uuid(), observedAt: z.iso.datetime(),
    executing: z.number().int().nonnegative(), awaitingAck: z.number().int().nonnegative(),
    unknownSinceBoot: z.boolean(), serverAckSupported: z.boolean(),
  }).nullable(),
  stoppedReceivingConfirmed: z.boolean(), drained: z.boolean(), releaseId: releaseId.nullable(),
  remainingSlots: z.number().int().nonnegative(), observedAt: z.iso.datetime(),
}).superRefine((facts, context) => {
  const total = Object.values(facts.serverNonterminalByType).reduce((sum, count) => sum + count, 0)
  if (total !== facts.serverNonterminal)
    context.addIssue({ code: 'custom', message: 'Judge 服务端未终态总数与分类不一致' })
  if (facts.stoppedReceivingConfirmed && (!facts.supported || !facts.connected || !facts.generation || facts.accepting))
    context.addIssue({ code: 'custom', message: 'Judge 停止接单确认缺少代次或连接' })
  if (facts.drained && (!facts.supported || !facts.connected || !facts.generation
    || !facts.releaseId
    || !facts.stoppedReceivingConfirmed || facts.accepting || facts.claiming !== 0
    || facts.pendingWrites !== 0 || facts.processing !== 0 || facts.serverNonterminal !== 0
    || !facts.localProbe || !facts.connectionId || !facts.processBootId
    || facts.localProbe.connectionId !== facts.connectionId || facts.localProbe.processBootId !== facts.processBootId
    || facts.localProbe.executing !== 0 || facts.localProbe.awaitingAck !== 0
    || facts.localProbe.unknownSinceBoot || !facts.localProbe.serverAckSupported
    || Date.parse(facts.observedAt) - Date.parse(facts.localProbe.observedAt) > 5_000
    || Date.parse(facts.localProbe.observedAt) > Date.parse(facts.observedAt) + 5_000))
    context.addIssue({ code: 'custom', message: 'Judge 排空证明不完整' })
  if (facts.accepting && (!facts.connected || facts.generation !== null || facts.stoppedReceivingConfirmed))
    context.addIssue({ code: 'custom', message: 'Judge 接单状态矛盾' })
})

export type OpsJudgeRequest = z.infer<typeof OpsJudgeRequestSchema>
export type OpsJudgeFacts = z.infer<typeof OpsJudgeFactsSchema>
