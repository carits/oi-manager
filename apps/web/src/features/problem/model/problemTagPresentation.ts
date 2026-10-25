const dimensions: Record<string, string> = { K: '知识', S: '问题结构', T: '解题技术', P: '思维模式', Q: '任务类型', L: '学习用途' }
const statuses: Record<string, string> = { PROPOSED: '待审核', APPROVED: '已通过', REJECTED: '已拒绝' }
const decisions: Record<string, string> = { APPROVED: '审核通过', REQUEST_CHANGES: '退回修改', REJECTED: '审核拒绝', MERGED: '标签合并', DEPRECATED: '标签废弃', RESUBMITTED: '重新提交', SET: '教师设置', REMOVED: '移除教学用途' }
const roles: Record<string, string> = { PRIMARY: '主要', SECONDARY: '次要', REQUIRED: '必需知识', ALTERNATIVE: '替代解法', OPTIONAL: '可选' }
export const tagDimensionLabel = (value: string) => dimensions[value] || '其他维度'
export const tagStatusLabel = (value: string) => statuses[value] || '状态待确认'
export const tagDecisionLabel = (value: string) => decisions[value] || '评价记录'
export const tagRoleLabel = (value: string) => roles[value] || '未注明作用'
export const tagReviewChecks = [
  ['dimensionCorrect', '维度归属正确'], ['definitionMatches', '符合标签定义'],
  ['evidenceSufficient', '证据充分'], ['noDuplicate', '不与相邻标签重复'],
  ['noDifficultyLeak', '不泄露难度或比赛信息'],
  ['notAlternativeRequired', '不把替代解法误判为必需知识'],
  ['patternComplete', '解题模式的触发、操作和边界证据完整'],
  ['learningGoalClear', '学习用途与具体训练目标一致'],
] as const
export function tagReviewChecksFor(dimension?: string) {
  return tagReviewChecks.filter(([key]) => (key !== 'patternComplete' || dimension === 'P') && (key !== 'learningGoalClear' || dimension === 'L'))
}
export const tagEvidenceFields = [
  ['statement', '题面依据'], ['solution', '题解依据'], ['triggerCondition', '触发条件'],
  ['coreOperation', '核心操作'], ['applicabilityBoundary', '适用边界'],
  ['solutionEvidence', '题解证据'], ['migrationExample', '迁移示例'], ['learningGoal', '训练目标'],
] as const
export const patternEvidenceFields = tagEvidenceFields.slice(2, 7)
export function tagEvidenceSummary(evidence: Record<string, unknown>) {
  return tagEvidenceFields.flatMap(([key, label]) => typeof evidence[key] === 'string' && evidence[key].trim()
    ? [{ label, text: evidence[key] as string }] : [])
}
export function tagSnapshotStatus(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== 'object' || !('status' in snapshot) || typeof snapshot.status !== 'string') return null
  return tagStatusLabel(snapshot.status)
}
