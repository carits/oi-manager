import { describe, expect, it } from 'vitest'
import { assignmentSubmissionAccess, type Assignment, type AssignmentRecipient } from './types'

const now = Date.parse('2026-10-26T00:00:00Z')
const assignment = { status: 'OPEN', workflowVersion: 'PRACTICE_V1', openAt: new Date(now - 60000).toISOString(), latePolicy: 'ALLOW_NO_PENALTY' } as Pick<Assignment, 'status' | 'openAt' | 'latePolicy'>
const recipient = { status: 'ACTIVE', dueAtEffective: new Date(now + 60000).toISOString(), closeAtEffective: new Date(now + 120000).toISOString() } as Pick<AssignmentRecipient, 'status' | 'dueAtEffective' | 'closeAtEffective'>
describe('新版学生作业提交入口', () => {
  it('进行中名单允许提交，完成后仍允许继续提交', () => {
    expect(assignmentSubmissionAccess(assignment, recipient, now)).toEqual({ normal: true, correction: false })
    expect(assignmentSubmissionAccess(assignment, { ...recipient, status: 'COMPLETED' }, now)).toEqual({ normal: true, correction: false })
  })
  it('截止时间和历史关闭字段不再阻止新版提交', () => {
    const late = { ...recipient, dueAtEffective: new Date(now - 1).toISOString(), closeAtEffective: new Date(now - 1).toISOString() }
    expect(assignmentSubmissionAccess(assignment, late, now).normal).toBe(true)
    expect(assignmentSubmissionAccess({ ...assignment, status: 'CLOSED' }, recipient, now).normal).toBe(true)
  })
  it('未开放、取消或无效名单不开放提交', () => {
    expect(assignmentSubmissionAccess({ ...assignment, openAt: new Date(now + 1).toISOString() }, recipient, now).normal).toBe(false)
    for (const status of ['EXEMPT', 'REMOVED', 'unknown']) expect(assignmentSubmissionAccess(assignment, { ...recipient, status }, now).normal).toBe(false)
    expect(assignmentSubmissionAccess(assignment, undefined, now)).toEqual({ normal: false, correction: false })
    expect(assignmentSubmissionAccess({ ...assignment, status: 'CANCELLED' }, recipient, now).normal).toBe(false)
  })
})