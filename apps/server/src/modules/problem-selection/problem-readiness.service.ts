import type { JwtPayload } from '@oi-manager/shared'
import { getProblemDataStatus, type ProblemDataUsage } from '../problem/problem-data-readiness.service'

export type ProblemReadinessStatus = 'ready' | 'pending' | 'not_ready'
export type ProblemReadinessSummary = {
  problemId: number
  status: ProblemReadinessStatus
  reasonCodes: string[]
  message: string
  checkedAt: string
}

function usageForPurpose(purpose: 'teaching' | ProblemDataUsage): ProblemDataUsage {
  // “教学选题” is a legacy caller name.  It still consumes the normal
  // practice/STABLE data decision; it must not create a second readiness model.
  return purpose === 'teaching' ? 'practice' : purpose
}

export async function getProblemReadinessForUser(user: JwtPayload, problemId: number, purpose: 'teaching' | 'practice' | 'assignment' | 'training' | 'contest' = 'practice', activityId?: number): Promise<ProblemReadinessSummary> {
  const status = await getProblemDataStatus(user, problemId, { usage: usageForPurpose(purpose), ...(activityId === undefined ? {} : { activityId }) })
  if (!status) return { problemId, status: 'not_ready', reasonCodes: ['PROBLEM_NOT_PUBLISHED'], message: '题目不存在或当前不可用', checkedAt: new Date().toISOString() }
  const mapped: ProblemReadinessStatus = status.local.state === 'ready'
    ? 'ready'
    : ['checking', 'unavailable', 'unknown'].includes(status.local.state)
      ? 'pending'
      : 'not_ready'
  return { problemId, status: mapped, reasonCodes: status.local.reasonCodes, message: status.local.message, checkedAt: status.local.checkedAt }
}

export async function getProblemReadinessBatch(user: JwtPayload, problemIds: number[], purpose: 'teaching' | 'practice' | 'assignment' | 'training' | 'contest' = 'practice', activityId?: number) {
  const output: ProblemReadinessSummary[] = []
  for (let index = 0; index < problemIds.length; index += 4) {
    const batch = problemIds.slice(index, index + 4)
    output.push(...await Promise.all(batch.map(problemId => getProblemReadinessForUser(user, problemId, purpose, activityId))))
  }
  return output
}
