import type { PersonalProfileOverview } from '@oi-manager/contracts'

export function profileActivityDays(activity: PersonalProfileOverview['activity'], checkedAt: string) {
  const counts = new Map(activity.map(day => [day.date, day.submissionCount]))
  const end = new Date(checkedAt)
  end.setUTCHours(0, 0, 0, 0)
  return Array.from({ length: 84 }, (_, index) => {
    const date = new Date(end)
    date.setUTCDate(date.getUTCDate() - (83 - index))
    const key = date.toISOString().slice(0, 10)
    return { date: key, count: counts.get(key) ?? 0 }
  })
}

export function personalContestState(startTime: string, endTime: string, now = Date.now()) {
  if (now < new Date(startTime).getTime()) return '即将开始'
  if (now < new Date(endTime).getTime()) return '进行中'
  return '已结束'
}

export function personalHomeHref(userId: number | string, globalAdministrator: boolean) {
  return globalAdministrator ? '/profile/user/' + userId : '/personal'
}

export function ratingTrackLabel(track: string) {
  return ({ OI: 'OI', IOI: 'IOI', ACM: 'ACM' } as Record<string, string>)[track] || '赛道待确认'
}
type LastPracticeItem = {
  platform: string
  problemId: string
  problemResourceId?: number | null
  organizationId?: number | null
  assignmentId?: number | null
  assignmentProblemId?: number | null
  trainingSessionId?: number | null
  trainingSessionProblemId?: number | null
}

export function lastPracticeHref(item: LastPracticeItem) {
  if (item.organizationId && item.assignmentId && item.assignmentProblemId) {
    const query = new URLSearchParams({ problem: String(item.assignmentProblemId) })
    return `/org/${item.organizationId}/homeworks/${item.assignmentId}?${query}`
  }
  if (item.trainingSessionId && item.trainingSessionProblemId) {
    const base = item.organizationId ? `/org/${item.organizationId}` : '/personal'
    const query = new URLSearchParams({ problem: String(item.trainingSessionProblemId), tab: 'problems' })
    return `${base}/training-sessions/${item.trainingSessionId}?${query}`
  }
  if (item.problemResourceId) return `/personal/problems/${item.problemResourceId}`
  const query = new URLSearchParams({ platform: item.platform, keyword: item.problemId })
  return '/personal/problems?' + query.toString()
}
