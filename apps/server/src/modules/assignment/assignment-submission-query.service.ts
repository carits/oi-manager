import { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { currentJudgeResultWhere, projectSubmissionJudgeResult, CURRENT_JUDGE_RUN_SELECT } from '../judge/application/judge-read-projection'
import { requireAssignmentReadScope } from './assignment.policy'

export async function listAssignmentSubmissions(userId: number, assignmentId: number, input: Record<string, string | undefined>) {
  const { manager } = await requireAssignmentReadScope(userId, assignmentId)
  const page = Math.max(Number.parseInt(input.page || '1', 10) || 1, 1)
  const pageSize = Math.min(Math.max(Number.parseInt(input.pageSize || '20', 10) || 20, 1), 100)
  const where: Prisma.SubmissionWhereInput = {
    assignmentId,
    submitScope: 'assignment',
    assignmentProblemId: { not: null },
    AssignmentProblem: { assignmentId },
  }
  if (!manager) where.userId = userId
  if (input.problemId) where.assignmentProblemId = Number(input.problemId)
  if (input.username?.trim()) where.User = { username: { contains: input.username.trim() } }
  if (input.language?.trim()) where.language = input.language.trim()
  if (input.result?.trim()) where.AND = [currentJudgeResultWhere(input.result.trim())]

  const [total, rows] = await prisma.$transaction([
    prisma.submission.count({ where }),
    prisma.submission.findMany({
      where,
      include: {
        User: { select: { id: true, username: true, avatar: true } },
        AssignmentProblem: { select: { id: true, orderIndex: true, Problem: { select: { title: true, problemId: true } } } },
        CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ])

  return {
    submissions: rows.map(row => {
      const submission = projectSubmissionJudgeResult(row)
      return {
        id: submission.id,
        assignmentProblemId: row.AssignmentProblem!.id,
        orderIndex: row.AssignmentProblem!.orderIndex,
        problemTitle: row.AssignmentProblem!.Problem.title,
        problemId: row.AssignmentProblem!.Problem.problemId,
        user: { id: row.User.id, displayName: row.User.username, username: row.User.username, avatar: row.User.avatar },
        result: submission.result || null,
        score: submission.score ?? null,
        timeUsed: submission.timeUsed ?? null,
        memoryUsed: submission.memoryUsed ?? null,
        codeLength: submission.codeLength,
        language: submission.language,
        createdAt: submission.createdAt.toISOString(),
      }
    }),
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    total,
  }
}
