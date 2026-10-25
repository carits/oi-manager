export const difficultyStatusLabel = (value: unknown) => {
  switch (value) {
    case 'PENDING': return '待评定'
    case 'SUGGESTED': return '已建议'
    case 'CONFIRMED': return '已确认'
    case 'REVIEW_REQUIRED': return '待复核'
    default: return '状态暂不可用'
  }
}
export const difficultyActionLabel = (value: unknown) => {
  switch (value) {
    case 'SUGGEST': return '建议难度'
    case 'CONFIRM': return '确认难度'
    case 'REVIEW_REQUIRED': return '要求复核'
    case 'CALIBRATE': return '校准难度'
    default: return '难度评价'
  }
}
export const difficultyMethodLabel = (value: unknown) => {
  switch (value) {
    case 'MANUAL': return '人工评定'
    case 'RULE': return '规则评定'
    case 'AI': return '智能辅助评定'
    default: return '评定方式未记录'
  }
}
export const difficultyEvidenceFields = [
  ['knowledge', '知识要求'], ['modeling', '建模要求'], ['implementation', '实现要求'],
  ['representativeSolution', '代表性解法'], ['complexity', '复杂度分析'],
] as const
