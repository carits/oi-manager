import { describe, expect, it } from 'vitest'
import { assignmentSubmissionAccess, type Assignment, type AssignmentRecipient } from './types'

const now = Date.parse('2026-10-26T00:00:00Z')
const assignment = { status: 'OPEN', openAt: new Date(now - 60000).toISOString(), latePolicy: 'DISALLOW' } as Pick<Assignment, 'status' | 'openAt' | 'latePolicy'>
const recipient = { status: 'ACTIVE', dueAtEffective: new Date(now + 60000).toISOString(), closeAtEffective: new Date(now + 120000).toISOString() } as Pick<AssignmentRecipient, 'status' | 'dueAtEffective' | 'closeAtEffective'>
describe('学生作业提交入口与名单状态', () => {
  it('进行中的有效名单允许常规提交和当前题目订正', () => {
    expect(assignmentSubmissionAccess(assignment, recipient, now)).toEqual({ normal: true, correction: true })
  })
  it('完成后不再显示常规提交，但允许当前题目有效订正', () => {
    expect(assignmentSubmissionAccess(assignment, { ...recipient, status: 'COMPLETED' }, now)).toEqual({ normal: false, correction: true })
  })
  it('免做、移除、未知或缺失名单均不开放提交', () => {
    for (const status of ['EXEMPT', 'REMOVED', 'unknown']) {
      expect(assignmentSubmissionAccess(assignment, { ...recipient, status }, now)).toEqual({ normal: false, correction: false })
    }
    expect(assignmentSubmissionAccess(assignment, undefined, now)).toEqual({ normal: false, correction: false })
  })
  it('作业关闭后仅保留有效订正，成绩发布和归档后关闭全部提交', () => {
    expect(assignmentSubmissionAccess({ ...assignment, status: 'CLOSED' }, recipient, now)).toEqual({ normal: false, correction: true })
    for (const status of ['DRAFT', 'CANCELLED', 'RELEASED', 'ARCHIVED'] as const) {
      expect(assignmentSubmissionAccess({ ...assignment, status }, recipient, now)).toEqual({ normal: false, correction: false })
    }
  })
  it('开放时间、名单关闭时间和迟交规则共同约束常规提交', () => {
    expect(assignmentSubmissionAccess({ ...assignment, openAt: new Date(now + 1).toISOString() }, recipient, now)).toEqual({ normal: false, correction: false })
    expect(assignmentSubmissionAccess(assignment, { ...recipient, closeAtEffective: new Date(now - 1).toISOString() }, now).normal).toBe(false)
    const late = { ...recipient, dueAtEffective: new Date(now - 1).toISOString() }
    expect(assignmentSubmissionAccess(assignment, late, now).normal).toBe(false)
    expect(assignmentSubmissionAccess({ ...assignment, latePolicy: 'ALLOW' }, late, now).normal).toBe(true)
  })
})
