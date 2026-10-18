import { describe, expect, it } from 'vitest'
import { OpsJudgeFactsSchema, OpsJudgeRequestSchema } from '@oi-manager/contracts'

const facts = {
  schemaVersion: 2,
  judgeId: 'aliyun-judge-1', generation: null, supported: false,
  accepting: false, claiming: 0, pendingWrites: 0, processing: 0,
  serverNonterminal: 0,
  serverNonterminalByType: { submission: 0, hack: 0, data_generation: 0, candidate_evaluation: 0,
    judge_program_verification: 0, quality_evaluation_verification: 0 },
  localProbe: null, connectionId: null, processBootId: null,
  connected: false, stoppedReceivingConfirmed: false, drained: false,
  releaseId: null, remainingSlots: 0, observedAt: '2026-10-17T00:00:00.000Z',
}

describe('Ops Judge 私有控制契约', () => {
  it('只接受固定动作与受限参数', () => {
    expect(OpsJudgeRequestSchema.safeParse({ action: 'judge.status', judgeId: facts.judgeId, allowedPeerJudgeIds: [] }).success).toBe(true)
    for (const request of [
      { action: 'shell', judgeId: facts.judgeId, allowedPeerJudgeIds: [], command: 'id' },
      { action: 'judge.status', judgeId: facts.judgeId, allowedPeerJudgeIds: [], path: '/etc/passwd' },
      { action: 'judge.drain', judgeId: facts.judgeId, allowedPeerJudgeIds: [], minimumRemainingSlots: 0, maintenanceWindowAccepted: true },
    ]) expect(OpsJudgeRequestSchema.safeParse(request).success).toBe(false)
  })
  it('不接受没有完整证据的已排空声明', () => {
    expect(OpsJudgeFactsSchema.safeParse(facts).success).toBe(true)
    expect(OpsJudgeFactsSchema.safeParse({ ...facts, drained: true }).success).toBe(false)
    expect(OpsJudgeFactsSchema.safeParse({ ...facts, accepting: true }).success).toBe(false)
    expect(OpsJudgeFactsSchema.safeParse({ ...facts, serverNonterminal: 1 }).success).toBe(false)
  })
  it('仅接受同一连接的新鲜本机证明和六类任务均为零的排空状态', () => {
    const drained = {
      ...facts, supported: true, connected: true, drained: true, stoppedReceivingConfirmed: true,
      generation: '8ef9e2f0-e42a-4d09-bd68-af4c6354ffbd',
      connectionId: 'session-1', processBootId: 'ae4b7492-1258-4816-b476-fcf90a87ce78',
      releaseId: 'f'.repeat(64),
      localProbe: { connectionId: 'session-1', processBootId: 'ae4b7492-1258-4816-b476-fcf90a87ce78',
        observedAt: facts.observedAt, executing: 0, awaitingAck: 0, unknownSinceBoot: false,
        serverAckSupported: true },
    }
    expect(OpsJudgeFactsSchema.safeParse(drained).success).toBe(true)
    expect(OpsJudgeFactsSchema.safeParse({ ...drained, localProbe: { ...drained.localProbe, awaitingAck: 1 } }).success).toBe(false)
    expect(OpsJudgeFactsSchema.safeParse({ ...drained, localProbe: { ...drained.localProbe, connectionId: 'old' } }).success).toBe(false)
    expect(OpsJudgeFactsSchema.safeParse({ ...drained, localProbe: { ...drained.localProbe, unknownSinceBoot: true } }).success).toBe(false)
  })
})
