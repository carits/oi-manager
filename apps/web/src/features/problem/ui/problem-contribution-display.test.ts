import { describe, expect, it } from 'vitest'
import {
  buildContributionTimeline,
  candidateLifecyclePresentation,
  contributionStageLabel,
  hackCanonicalPresentation,
} from '../model/problem-contribution-display'

describe('problem contribution lifecycle display', () => {
  it('strictly distinguishes technical Hack validity, EVOLVING pending update, and STABLE formal adoption', () => {
    expect(hackCanonicalPresentation({ technicalStatus: 'accepted', canonicalStatus: 'pending', candidateStatus: 'ELIGIBLE' }).label)
      .toContain('待质量评估')
    expect(hackCanonicalPresentation({ technicalStatus: 'accepted', canonicalStatus: 'promoted', promotedGraphHash: 'abcdef123456' }).label)
      .toBe('等待更新')
    expect(hackCanonicalPresentation({ technicalStatus: 'accepted', canonicalStatus: 'promoted', usage: 'formal' }).label)
      .toBe('已正式采用')
  })

  it('separates invalid input, invalid hack, duplicate, low-value, system error, and stale states', () => {
    expect(candidateLifecyclePresentation('REJECTED', 'validator').label).toBe('检查失败')
    expect(hackCanonicalPresentation({ technicalStatus: 'rejected' }).label).toBe('反例无效')
    expect(candidateLifecyclePresentation('REDUNDANT', 'canonical_duplicate').label).toBe('重复数据')
    expect(candidateLifecyclePresentation('ELIGIBLE_NOT_SELECTED', 'selector_not_selected').label).toBe('未被采用')
    expect(candidateLifecyclePresentation('FAILED', 'evaluation_system_error').label).toBe('系统异常')
    expect(hackCanonicalPresentation({ technicalStatus: 'system_error' }).label).toBe('系统异常')
    expect(candidateLifecyclePresentation('STALE', 'base_revision_stale').label).toBe('已过期')
    expect(hackCanonicalPresentation({ technicalStatus: 'stale' }).label).toBe('已过期')
    expect(candidateLifecyclePresentation('WAITING_REPLACEMENT', 'waiting_replacement').label).toBe('待正式采用')
    expect(candidateLifecyclePresentation('PROMOTED', 'promoted', 'formal').label).toBe('已正式采用')
  })

  it('fails closed for unknown backend stages without leaking raw enums', () => {
    const internal = 'FUTURE_INTERNAL_VALUE'
    const timeline = buildContributionTimeline({ sourceMode: 'input', status: 'running', stage: internal })
    expect(timeline).toEqual([{ stage: 'unknown', label: '处理状态待确认', state: 'current' }])
    expect(JSON.stringify(timeline)).not.toContain(internal)
    expect(contributionStageLabel(internal)).not.toContain(internal)
    expect(candidateLifecyclePresentation(internal, internal).label).not.toContain(internal)
    expect(hackCanonicalPresentation({ technicalStatus: internal, canonicalStatus: internal }).label).not.toContain(internal)
  })
})
