import { describe, expect, it } from 'vitest'
import { ContributionContracts, ContributionEventSchema } from '@oi-manager/contracts'

const event = {
  id: 1, type: 'hack_promoted', sourceType: 'testcase_candidate', score: 150, status: 'accepted',
}
const candidateId = 'ad58c367-270b-41ca-8222-bbbf2579174b'

describe('贡献证据数字身份契约', () => {
  it('接受数字题目证据并保留候选的文本身份', () => {
    expect(ContributionEventSchema.safeParse({
      ...event, evidence: { problemId: 42, candidateId },
    }).success).toBe(true)
    const result = ContributionContracts.evidence.data.parse({
      kind: 'candidate', problemId: 42, candidate: { id: candidateId },
    })
    expect(result).toEqual({ kind: 'candidate', problemId: 42, candidate: { id: candidateId } })
  })

  it('事件和两类证据均拒绝文本及非法数字，不强制类型转换', () => {
    for (const problemId of ['42', candidateId, 0, -1, 1.5, 2_147_483_648, NaN, Infinity]) {
      expect(ContributionEventSchema.safeParse({ ...event, evidence: { problemId } }).success).toBe(false)
      expect(ContributionContracts.evidence.data.safeParse({
        kind: 'candidate', problemId, candidate: { id: candidateId },
      }).success).toBe(false)
      expect(ContributionContracts.evidence.data.safeParse({
        kind: 'evolving', problemId, graphHash: 'a'.repeat(64), isCurrent: false, current: null,
      }).success).toBe(false)
    }
  })

  it('个人事件可以不含内部证据，演进证据保持数字身份与当前状态', () => {
    const personal = ContributionEventSchema.parse(event)
    expect(personal).not.toHaveProperty('evidence')
    expect(ContributionContracts.evidence.data.parse({
      kind: 'evolving', problemId: 2_147_483_647, graphHash: 'a'.repeat(64), isCurrent: true,
      current: { graphHash: 'a'.repeat(64), fencingToken: 1, updatedAt: '2026-10-26T00:00:00.000Z' },
    })).toMatchObject({ kind: 'evolving', problemId: 2_147_483_647, isCurrent: true })
  })
})
