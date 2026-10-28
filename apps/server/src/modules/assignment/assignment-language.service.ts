import { prisma } from '../../prisma'
import { AssignmentError } from './assignment.error'
import { requireAssignmentReadScope } from './assignment.policy'
import { registeredJudgeLanguages } from '../judge/application/judge-data-replica.service'

/** 只采用当前认证连接的能力；数据库中的过期节点记录不能提供语言选项。 */
export async function resolveAssignmentLanguages(problemId: number, allowedLanguages: string | null): Promise<{
  languages: string[]; defaultLanguage: string | null
  reason: 'configuration_invalid' | 'no_common_language' | 'judge_unavailable' | null
}> {
  let allowed: string[] | null = null
  if (allowedLanguages !== null) {
    try {
      const parsed: unknown = JSON.parse(allowedLanguages)
      if (!Array.isArray(parsed) || !parsed.every(value => typeof value === 'string' && /^[a-zA-Z0-9_+.-]{1,30}$/.test(value))) throw new Error()
      allowed = parsed
    } catch { return { languages: [], defaultLanguage: null, reason: 'configuration_invalid' as const } }
  }
  const homeBound = process.env.JUDGE_HOME_MODE === 'strict' || process.env.JUDGE_FIXED_HOME_MODE === 'strict'
    || process.env.JUDGE_TASK_ADMISSION_MODE === 'enforce' || process.env.JUDGE_DATA_MODE === 'single_home_local'
  const now = new Date()
  const nodes = await prisma.judgeNode.findMany({
    where: { enabled: true, connected: true, draining: false, allowStable: true, connectionId: { not: null },
      lastSeenAt: { gte: new Date(now.getTime() - 60_000), lte: now },
      ...(homeBound ? { Homes: { some: { problemId } } } : {}) },
    select: { judgeId: true, connectionId: true, processBootId: true },
  })
  const supported = new Set(nodes.flatMap(node => registeredJudgeLanguages(node.judgeId, node.connectionId, node.processBootId) || []))
  const languages = [...supported].filter(value => /^[a-zA-Z0-9_+.-]{1,30}$/.test(value) && (!allowed || allowed.includes(value))).sort()
  return { languages, defaultLanguage: languages.includes('cpp17') ? 'cpp17' : languages[0] || null,
    reason: languages.length ? null : supported.size ? 'no_common_language' as const : 'judge_unavailable' as const }
}

export async function getAssignmentProblemLanguages(userId: number, assignmentId: number, assignmentProblemId: number) {
  await requireAssignmentReadScope(userId, assignmentId)
  const problem = await prisma.assignmentProblem.findFirst({
    where: { id: assignmentProblemId, assignmentId, removedAt: null }, select: { problemId: true, Problem: { select: { allowedLanguages: true } } },
  })
  if (!problem) throw new AssignmentError(404, 'ASSIGNMENT_PROBLEM_NOT_FOUND', '作业题目不存在')
  return resolveAssignmentLanguages(problem.problemId, problem.Problem.allowedLanguages)
}
