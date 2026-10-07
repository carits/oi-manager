import { describe, expect, it } from 'vitest'
import type { ContributionTask } from '@oi-manager/contracts'
import { contributionDataStatus, contributionTaskOngoing, contributionTaskReference, contributionTaskStatus, rewardStatusLabels, taskStatusCounts } from './contribution-task-display'

const task = (overrides: Partial<ContributionTask> = {}): ContributionTask => ({
  id: '00000000-0000-4000-8000-123456789abc', kind: 'generation', createdAt: '2026-10-07T00:00:00.000Z', finishedAt: null,
  technicalStatus: 'completed', problem: null, organizationName: null, checks: [], data: [], recognition: [], rewards: [], ...overrides,
})

describe('贡献源任务事实展示', () => {
  it('编号与列表排序无关，数据与 Hack 使用不同前缀', () => {
    expect(contributionTaskReference(task())).toBe('D-123456789ABC')
    expect(contributionTaskReference(task({ kind: 'hack' }))).toBe('H-123456789ABC')
  })
  it('检查完成不等于采用、认可或到账', () => {
    expect(contributionTaskStatus(task())).toBe('检查完成')
    expect(taskStatusCounts([], rewardStatusLabels, '尚无奖励记录')).toBe('尚无奖励记录')
  })
  it('分别展示当前正式、演进和历史退出事实', () => {
    expect(contributionDataStatus([{ status: 'PROMOTED', adoptedAt: null, usage: 'formal' }])).toBe('已用于正式评测')
    expect(contributionDataStatus([{ status: 'PROMOTED', adoptedAt: null, usage: 'evolving' }])).toContain('尚未用于正式评测')
    expect(contributionDataStatus([{ status: 'PROMOTED', adoptedAt: null, usage: 'retired' }])).toContain('当前已不在评测数据中')
  })
  it('未来未知枚举不直接出现在界面', () => {
    expect(contributionTaskStatus(task({ technicalStatus: 'INTERNAL_FUTURE_VALUE' }))).toBe('状态待确认')
    expect(contributionDataStatus([{ status: 'INTERNAL_FUTURE_VALUE', adoptedAt: null }])).toBe('状态待确认')
  })
  it('仅未完成的技术、采用或奖励事实持续读取', () => {
    expect(contributionTaskOngoing(task())).toBe(false)
    expect(contributionTaskOngoing(task({ technicalStatus: 'running' }))).toBe(true)
    expect(contributionTaskOngoing(task({ data: [{ status: 'WAITING_REPLACEMENT', adoptedAt: null }] }))).toBe(true)
  })
})
