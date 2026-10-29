import type { PersonalLearningTask } from '@oi-manager/contracts'
import { assignmentDashboardTask, trainingDashboardTask, type LearningTask } from '@/lib/dashboardTasks'

export function personalLearningTask(item: PersonalLearningTask): LearningTask {
  const base = item.organizationId ? '/org/' + item.organizationId : '/personal'
  const query = new URLSearchParams()
  if (item.problemId) query.set('problem', String(item.problemId))
  if (item.kind === 'training') {
    query.set('stage', String(item.stageId))
    query.set('group', String(item.groupId))
    query.set('tab', item.problemId ? 'problems' : 'problemList')
  }
  const path = item.kind === 'training' ? '/training-sessions/' : '/homeworks/'
  const status = item.kind === 'correction' ? '待订正' : item.kind === 'training'
    ? item.status === 'PAUSED' ? '训练已暂停' : '正在训练'
    : item.status === 'SCHEDULED' ? '尚未开放' : item.status === 'OVERDUE' ? '已逾期' : '待完成'
  const href = base + path + item.resourceId + (query.size ? '?' + query : '')
  if (item.kind === 'training') {
    return trainingDashboardTask({
      id: item.id, title: item.title, status: item.status, href, actionAt: item.actionAt, dueAt: item.dueAt,
      problemCount: item.problemCount, actionLabel: '进入训练', detail: (item.organizationName || '个人训练') + ' · ' + status,
    })
  }
  return assignmentDashboardTask({
    id: item.id, title: item.title, status: item.status, href, actionAt: item.actionAt, dueAt: item.dueAt,
    problemCount: item.problemCount, organizationName: item.organizationName, actionLabel: item.kind === 'correction' ? '继续订正' : '查看作业',
    detail: (item.organizationName || '个人训练') + ' · ' + status,
  })
}
