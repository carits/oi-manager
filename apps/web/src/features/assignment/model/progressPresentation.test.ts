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
  it('未产生分数的排队、评测和待投影分别展示，不伪造零分', () => {
    expect(assignmentProgressLabel(cell({ submissionStatus: 'submitted' }))).toBe('已提交')
    expect(assignmentProgressLabel(cell({ submissionStatus: 'judging' }))).toBe('评测中')
    expect(assignmentProgressLabel(cell({ submissionStatus: 'syncing' }))).toBe('结果同步中')
  })
  it('免做、订正和人工确认不因无提交而消失', () => {
    expect(assignmentProgressLabel(cell({ learningStatus: 'EXEMPT', finalScore: 0 }))).toBe('免做')
    expect(assignmentProgressLabel(cell({ correctionStatus: 'NEEDS_CORRECTION' }))).toBe('待订正')
    expect(assignmentProgressLabel(cell({ states: ['MANUAL_PENDING'] }))).toBe('待确认')
  })
  it('保留已有成绩并提示新的评测和待处理事项', () => {
    const pending = cell({ finalScore: 20, submissionStatus: 'judging', timelinessStatus: 'LATE', correctionStatus: 'CORRECTING' })
    expect(assignmentProgressLabel(pending)).toBe('20 分')
    expect(assignmentProgressNotes(pending)).toBe('迟交 · 待订正 · 评测中')
    expect(assignmentProgressLabel(cell({ learningStatus: 'COMPLETED' }))).toBe('已完成')
  })
  it('内部结束阶段统一展示，取消仍有独立语义', () => {
    for (const status of ['CLOSED', 'REVIEWING', 'RELEASED', 'ARCHIVED'] as const) expect(assignmentStatusMeta[status].label).toBe('已结束')
    expect(assignmentStatusMeta.CANCELLED.label).toBe('已取消')
  })
})
