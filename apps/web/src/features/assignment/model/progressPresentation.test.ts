import { describe, expect, it } from 'vitest'
import type { AssignmentProgressCell } from '@oi-manager/contracts'
import { assignmentProgressLabel, assignmentProgressNotes } from './progressPresentation'
import { assignmentStatusMeta } from './types'
const cell = (overrides: Partial<AssignmentProgressCell> = {}): AssignmentProgressCell => ({
  assignmentProblemId: 1, learningStatus: 'NOT_STARTED', correctionStatus: 'NONE',
  timelinessStatus: 'ON_TIME', attemptCount: 0, manualCompletionVersion: 0, ...overrides,
})
describe('作业完成情况的真实状态展示', () => {
  it('完全未作答留空，真实零分不隐藏', () => {
    expect(assignmentProgressLabel(cell())).toBe('')
    expect(assignmentProgressLabel(cell({ finalScore: 0, attemptCount: 1 }))).toBe('0 分')
    expect(assignmentProgressLabel(cell({ bestScore: 0, attemptCount: 1 }))).toBe('评测 0 分')
  })
  it('提交状态保持统一反馈，不显示评测过程文案', () => {
    expect(assignmentProgressLabel(cell({ submissionStatus: 'submitted' }))).toBe('已提交')
    expect(assignmentProgressLabel(cell({ submissionStatus: 'judging' }))).toBe('已提交')
    expect(assignmentProgressLabel(cell({ submissionStatus: 'syncing' }))).toBe('已提交')
  })
  it('新版作业只展示完成、分数和迟交信息', () => {
    const pending = cell({ finalScore: 20, submissionStatus: 'judging', timelinessStatus: 'LATE', correctionStatus: 'CORRECTING' })
    expect(assignmentProgressLabel(pending)).toBe('20 分')
    expect(assignmentProgressNotes(pending)).toBe('迟交 · 已提交')
    expect(assignmentProgressLabel(cell({ learningStatus: 'COMPLETED' }))).toBe('已完成')
  })
  it('内部结束阶段统一展示，取消仍有独立语义', () => {
    for (const status of ['CLOSED', 'REVIEWING', 'RELEASED'] as const) expect(assignmentStatusMeta[status].label).toBe('已结束')
    expect(assignmentStatusMeta.CANCELLED.label).toBe('已取消')
  })
})
