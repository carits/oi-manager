import type { ContributionTask } from '@oi-manager/contracts'

export const technicalStatusLabels: Record<string, string> = { queued: '排队中', queuing: '排队中', running: '检查中', judging: '检查中', finalizing: '正在完成', completed: '检查完成', validated: '检查通过', generated: '输入已生成', promoted: '数据已采用', promotion_pending: '等待数据更新', accepted: '检查通过', success: '检查通过', system_error: '系统处理失败', stale: '配置已变化，需重新检查', failed: '检查失败', rejected: '未通过', cancelled: '已取消' }
export const adoptionStatusLabels: Record<string, string> = { UPLOADED: '已上传', ADMITTED: '等待检查', VALIDATING: '检查中', VALIDATED: '检查通过', ELIGIBLE: '等待采用', SELECTED: '质量评估中', EVALUATING_DELTA: '质量评估中', EVALUATING_FULL: '质量评估中', WAITING_REPLACEMENT: '等待替换窗口', ELIGIBLE_NOT_SELECTED: '本次未采用', PROMOTED: '已采用', REDUNDANT: '数据重复', REJECTED: '未通过', FAILED: '处理失败', STALE: '需要重新检查', EXPIRED: '已过期' }
export const recognitionStatusLabels: Record<string, string> = { pending: '待审核', accepted: '已认可', rejected: '未认可', revoked: '已撤销' }
export const rewardStatusLabels: Record<string, string> = { not_created: '尚未创建奖励', pending: '待结算', deferred_budget: '额度受限，已延后', posted: '已到账', failed: '结算失败', reversed: '已冲正', reversing: '冲正中', cancelled: '已取消' }
export const failureStageLabels: Record<string, string> = { input: '输入检查未通过', generator: '生成输入失败', validator: '输入不符合约束', classifier: '子任务分类未通过', standard: '生成答案失败', checker: '答案检查未通过', duplicate: '数据重复', assets: '程序不可用', baseline: '基准检查未通过', candidate: '反例检查未通过', persist: '数据保存失败', stale: '评测配置已变化', hack: '反例检查未通过' }

export function taskStatusCounts(rows: Array<{ status: string }>, labels: Record<string, string>, empty: string) {
  if (!rows.length) return empty
  const grouped = new Map<string, number>()
  for (const row of rows) {
    const label = labels[row.status] || '状态待确认'
    grouped.set(label, (grouped.get(label) || 0) + 1)
  }
  return [...grouped].map(([label, count]) => count === 1 ? label : `${label} ${count}`).join('；')
}

export function contributionTaskReference(task: Pick<ContributionTask, 'kind' | 'id'>) {
  return `${task.kind === 'hack' ? 'H' : 'D'}-${task.id.replace(/[^a-zA-Z0-9]/g, '').slice(-12).toUpperCase()}`
}

export function contributionTaskStatus(task: ContributionTask) {
  if (!task.data.length) return technicalStatusLabels[task.technicalStatus] || '状态待确认'
  return contributionDataStatus(task.data)
}

export function contributionDataStatus(data: ContributionTask['data']) {
  const usageLabels: Record<string, string> = { formal: '已用于正式评测', evolving: '已进入演进评测，尚未用于正式评测', retired: '曾采用，当前已不在评测数据中', unknown: '使用状态待确认' }
  const rows = data.map(item => ({ status: item.usage && item.usage !== 'not_adopted' ? usageLabels[item.usage] || '使用状态待确认' : adoptionStatusLabels[item.status] || '状态待确认' }))
  return taskStatusCounts(rows, Object.fromEntries(rows.map(item => [item.status, item.status])), '尚未形成候选数据')
}

export const contributionTaskOngoing = (task: ContributionTask) => ['queued', 'queuing', 'running', 'judging', 'finalizing', 'promotion_pending'].includes(task.technicalStatus)
  || task.data.some(row => ['UPLOADED', 'ADMITTED', 'VALIDATING', 'SELECTED', 'EVALUATING_DELTA', 'EVALUATING_FULL', 'WAITING_REPLACEMENT'].includes(row.status))
  || task.rewards.some(row => row.status === 'pending' || row.status === 'reversing')