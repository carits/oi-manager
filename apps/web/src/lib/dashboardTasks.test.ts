import { describe, expect, it } from 'vitest'
import { assignmentDashboardTask, compareDashboardTasks, contestDashboardTask, resolveLearningFeedAvailability, taskUrgency, trainingDashboardTask, type LearningTask } from './dashboardTasks'

const base: LearningTask = { id: 'x', type: 'assignment', title: '任务', status: 'OPEN', href: '/', actionLabel: '继续', detail: '' }

describe('dashboard task priority', () => {
  const now = Date.parse('2026-09-12T08:00:00Z')

  it('puts overdue review, active events and near deadlines before drafts', () => {
    const tasks: LearningTask[] = [
      { ...base, id: 'draft', status: 'DRAFT' },
      { ...base, id: 'tomorrow', dueAt: '2026-09-13T07:00:00Z' },
      { ...base, id: 'review', status: 'REVIEWING' },
      { ...base, id: 'contest', type: 'contest', status: 'ONGOING' },
    ]
    expect(tasks.sort((a, b) => compareDashboardTasks(a, b, now)).map(item => item.id)).toEqual(['review', 'contest', 'tomorrow', 'draft'])
  })

  it('uses the next action time inside the same priority', () => {
    const later = { ...base, id: 'later', dueAt: '2026-09-14T10:00:00Z' }
    const sooner = { ...base, id: 'sooner', dueAt: '2026-09-14T09:00:00Z' }
    expect(compareDashboardTasks(sooner, later, now)).toBeLessThan(0)
    expect(taskUrgency({ ...base, dueAt: '2026-09-12T07:00:00Z' }, now)).toBe(0)
  })
})

describe('shared learning task projections', () => {
  it('keeps assignment progress and deadline in the shared detail', () => {
    const task = assignmentDashboardTask({
      id: 42, title: '函数练习', status: 'OPEN', href: '/org/7/homeworks/42',
      dueAt: '2026-09-13T07:00:00Z', problemCount: 5, completedRequired: 2, requiredCount: 4,
    })
    expect(task).toMatchObject({ id: '42', type: 'assignment', status: 'OPEN', actionLabel: '继续作业' })
    expect(task.detail).toContain('已完成 2/4 道必做题')
    expect(task.detail).toContain('截止')
  })

  it('uses one status-to-action mapping for training and contests', () => {
    expect(trainingDashboardTask({ id: 't1', title: '阶段训练', status: 'PAUSED', href: '/training-sessions/t1', detail: '阶段 1' }).actionLabel).toBe('阶段已暂停')
    expect(contestDashboardTask({ id: 9, title: '校内赛', status: 'ONGOING', href: '/contests/9', detail: '3 道题' }).actionLabel).toBe('进入比赛')
  })
})

describe('learning feed availability', () => {
  it('keeps an all-pending feed unknown', () => {
    expect(resolveLearningFeedAvailability([
      { state: 'pending' },
      { state: 'pending' },
      { state: 'pending' },
    ])).toEqual({ status: 'loading', hasPending: true, hasError: false })
  })

  it('only treats fully resolved sources as authoritative', () => {
    expect(resolveLearningFeedAvailability([
      { state: 'ready' },
      { state: 'empty' },
      { state: 'ready' },
    ])).toEqual({ status: 'ready', hasPending: false, hasError: false })
  })

  it('distinguishes total failure from a partial feed', () => {
    expect(resolveLearningFeedAvailability([
      { state: 'error' },
      { state: 'error' },
      { state: 'error' },
    ])).toEqual({ status: 'error', hasPending: false, hasError: true })

    expect(resolveLearningFeedAvailability([
      { state: 'ready' },
      { state: 'error' },
      { state: 'pending' },
    ])).toEqual({ status: 'partial', hasPending: true, hasError: true })
  })

  it('keeps stale previous data visible but marks the feed degraded', () => {
    expect(resolveLearningFeedAvailability([
      { state: 'error', hasData: true },
      { state: 'error' },
    ])).toEqual({ status: 'partial', hasPending: false, hasError: true })
  })
})
