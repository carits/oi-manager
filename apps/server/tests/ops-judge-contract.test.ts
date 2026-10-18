import { describe, expect, it } from 'vitest'
import { OpsJudgeFactsSchema, OpsJudgeRequestSchema } from '@oi-manager/contracts'

const facts = {
  judgeId: 'aliyun-judge-1', generation: null, supported: false,
  accepting: false, claiming: 0, pendingWrites: 0, processing: 0,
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
  })
})
