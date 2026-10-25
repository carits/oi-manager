import { describe, expect, it } from 'vitest'
import { PersonalLearningTaskSchema } from '@oi-manager/contracts'
import { personalLearningTask } from './learningTasks'

const base = { id: 'assignment:8', resourceId: 8, title: '练习', organizationId: 42,
  organizationName: '测试组织', problemId: 18, problemCount: 2, actionAt: null, dueAt: null }
describe('本人学习任务入口', () => {
  it('作业与订正使用 AssignmentProblem 身份，不将题目转成个人提交', () => {
    const assignment = personalLearningTask({ ...base, kind: 'assignment', status: 'OPEN' })
    expect(assignment.href).toBe('/org/42/homeworks/8?problem=18')
    const correction = personalLearningTask({ ...base, kind: 'correction', status: 'REVIEWING' })
    expect(correction.actionLabel).toBe('继续订正')
    expect(correction.href).toBe(assignment.href)
    expect(correction.detail).not.toContain('REVIEWING')
  })
  it('训练链接固定本人已确认的阶段、分组和会话题目', () => {
    const training = personalLearningTask({ ...base, kind: 'training', status: 'PAUSED', stageId: 3, groupId: 5 })
    const url = new URL(training.href, 'http://localhost')
    expect(url.pathname).toBe('/org/42/training-sessions/8')
    expect(Object.fromEntries(url.searchParams)).toEqual({ problem: '18', stage: '3', group: '5', tab: 'problems' })
    expect(training.detail).toContain('训练已暂停')
    expect(personalLearningTask({ ...base, organizationId: null, kind: 'training', status: 'RUNNING', stageId: 3, groupId: 5 }).href).toContain('/personal/training-sessions/8?')
  })
  it('没有待做题时进入任务本身，不猜测题目；契约拒绝缺失上下文', () => {
    expect(personalLearningTask({ ...base, kind: 'assignment', status: 'SCHEDULED', problemId: null }).href).toBe('/org/42/homeworks/8')
    expect(PersonalLearningTaskSchema.safeParse({ ...base, kind: 'assignment', status: 'OPEN', organizationId: null }).success).toBe(false)
    expect(PersonalLearningTaskSchema.safeParse({ ...base, kind: 'training', status: 'RUNNING' }).success).toBe(false)
    expect(PersonalLearningTaskSchema.safeParse({ ...base, kind: 'correction', status: 'REVIEWING', problemId: null }).success).toBe(false)
  })
})
