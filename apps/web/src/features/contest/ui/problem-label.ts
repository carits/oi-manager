import { getOjProblemUrl, ojPlatformDisplayName } from '@/lib/oj-platforms'
import type { ActivityMetadataItem } from '@/features/activity-content'
import type { ProblemListEntry } from '../model/types'

export function contestProblemSource(problem: ProblemListEntry | undefined, basePath: string, canViewCanonicalProblems = true): ActivityMetadataItem | undefined {
  if (!problem || problem.problemSourceHidden || problem.problemIdentityHidden
    || !problem.platform || problem.platform === 'all' || !problem.platformProblemId) return undefined
  const value = `${problem.platform === 'carits' ? 'Carits' : ojPlatformDisplayName(problem.platform)} ${problem.platformProblemId}`
  const prefix = basePath.match(/^\/(?:org\/[^/]+|personal|platform-admin|admin)(?=\/|$)/)?.[0]
  const href = problem.platform === 'carits'
    ? canViewCanonicalProblems && prefix && problem.problemTableId ? `${prefix}/problems/${encodeURIComponent(problem.problemTableId)}` : null
    : problem.problemUrl || getOjProblemUrl(problem.platform, problem.platformProblemId)
  return { label: '来源', value, ...(href ? { href, ...(problem.platform === 'carits' ? {} : { external: true }) } : {}) }
}

export interface ContestProblemLabelSource {
  orderIndex?: number | null
  title?: string | null
  problemTitle?: string | null
  alias?: string | null
}

export function contestProblemCode(orderIndex?: number | null): string {
  let result = ''
  let index = Number.isInteger(orderIndex) && (orderIndex ?? 0) >= 0 ? orderIndex! : 0
  while (index >= 0) {
    result = String.fromCharCode(65 + (index % 26)) + result
    index = Math.floor(index / 26) - 1
  }
  return result
}

export function contestProblemTitle(problem: ContestProblemLabelSource): string {
  const title = problem.title?.trim() || problem.problemTitle?.trim()
  return title || `题目 ${contestProblemCode(problem.orderIndex)}`
}

export function contestProblemSectionTitle(problem: ContestProblemLabelSource): string {
  return problem.title?.trim() || problem.problemTitle?.trim() || '题目'
}
