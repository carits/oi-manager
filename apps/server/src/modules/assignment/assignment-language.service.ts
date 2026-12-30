import { readActivityEvaluation } from '../problem/activity-evaluation-snapshot'
import { prisma } from '../../prisma'
import { AssignmentError } from './assignment.error'
import { requireAssignmentReadScope } from './assignment.policy'
import { resolveJudgeLanguages } from '../judge/application/judge-language.service'

/** 只采用当前认证连接的能力；数据库中的过期节点记录不能提供语言选项。 */
export async function resolveAssignmentLanguages(problemId: number, allowedLanguages: string | null, judgeConfigSnapshot?: string): Promise<{
  languages: string[]; defaultLanguage: string | null
  reason: 'configuration_invalid' | 'no_common_language' | 'judge_unavailable' | null
}> {
  return resolveJudgeLanguages(problemId, allowedLanguages, 'STABLE', judgeConfigSnapshot)
}

export async function getAssignmentProblemLanguages(userId: number, assignmentId: number, assignmentProblemId: number) {
  await requireAssignmentReadScope(userId, assignmentId)
  const problem = await prisma.assignmentProblem.findFirst({
    where: { id: assignmentProblemId, assignmentId, removedAt: null }, select: { problemId: true, judgeConfigSnapshot: true, Problem: { select: { allowedLanguages: true } } },
  })
  if (!problem) throw new AssignmentError(404, 'ASSIGNMENT_PROBLEM_NOT_FOUND', '作业题目不存在')
  const snapshot = await readActivityEvaluation(prisma, { activityType: 'assignment', referenceId: assignmentProblemId, problemId: problem.problemId })
  return resolveAssignmentLanguages(problem.problemId, snapshot ? snapshot.allowedLanguages : problem.Problem.allowedLanguages, problem.judgeConfigSnapshot)
}
