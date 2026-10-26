import { describe, expect, it } from 'vitest'
import { learnerAssignmentHref, learnerAssignmentStatus, learnerCoachManagementHref, learnerStageStatus, learnerTrainingHref } from './learner-teaching'

describe('学员档案教学行动', () => {
  it('跳往原有作业页面，不创建第二套成绩详情', () => {
    expect(learnerAssignmentHref('12', 34)).toBe('/org/12/homeworks/34')
    expect(learnerAssignmentStatus('OPEN', 'ACTIVE')).toBe('进行中 · 进行中')
    expect(learnerAssignmentStatus('RELEASED', 'COMPLETED')).toBe('已公布 · 已完成')
  })
  it('训练链接携带已确认的阶段、分组和题目 Tab，支持刷新恢复', () => {
    const url = new URL(learnerTrainingHref('12', { id: 3, stageId: 4, groupId: 5 }), 'https://example.test')
    expect(url.pathname).toBe('/org/12/training-sessions/3')
    expect(Object.fromEntries(url.searchParams)).toEqual({ stage: '4', group: '5', tab: 'problems' })
    expect(learnerStageStatus('PAUSED')).toBe('已暂停')
  })
  it('教练行动复用可恢复的名单搜索，用户名特殊字符不会改变参数', () => {
    const url = new URL(learnerCoachManagementHref('12', '姓名&tab=teachers'), 'https://example.test')
    expect(url.pathname).toBe('/org/12/management')
    expect(url.searchParams.get('tab')).toBe('students')
    expect(url.searchParams.get('q')).toBe('姓名&tab=teachers')
  })
  it('未知状态不透传内部枚举', () => {
    expect(learnerStageStatus('FUTURE_INTERNAL_VALUE')).toBe('状态待确认')
    expect(learnerAssignmentStatus('FUTURE_INTERNAL_VALUE', 'FUTURE_INTERNAL_VALUE')).toBe('状态待确认 · 状态待确认')
  })
})
