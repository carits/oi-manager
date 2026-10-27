export type ActivityContentTab = 'problemList' | 'problems' | 'submissions' | 'solutions' | 'attachments' | 'ranking'

export const ACTIVITY_CONTENT_TABS: ReadonlyArray<{ value: ActivityContentTab; label: string }> = [
  { value: 'problemList', label: '题目列表' },
  { value: 'problems', label: '题目' },
  { value: 'submissions', label: '提交记录' },
  { value: 'solutions', label: '题解' },
  { value: 'attachments', label: '比赛资料' },
  { value: 'ranking', label: '排名' },
]

export function activityProblemLabel(index: number) {
  let value = index + 1
  let label = ''
  while (value > 0) {
    value--
    label = String.fromCharCode(65 + value % 26) + label
    value = Math.floor(value / 26)
  }
  return label
}

export type ActivityMetadataItem = {
  label: string
  value: string | number
  href?: string
  external?: boolean
}

export type ActivityProblemSummary = {
  id: string | number
  orderIndex: number
  alias?: string | null
  title: string
}

export type ActivitySolution = {
  id: string | number
  problem: ActivityProblemSummary
  label: string
  format: 'markdown' | 'pdf'
  content?: string | null
  fileUrl?: string | null
  sourceLabel?: string | null
  resourceUrl?: (url: string) => string
}

export type ActivityAttachment = {
  id: string | number
  problem: ActivityProblemSummary
  fileName: string
  fileSize: number
  available?: boolean
  description?: string | null
}
