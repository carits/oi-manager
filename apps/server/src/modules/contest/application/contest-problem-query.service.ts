import { readActivityEvaluation } from '../../problem/activity-evaluation-snapshot'
import { prisma } from '../../../prisma'
import {
  CURRENT_JUDGE_RUN_SELECT,
  projectSubmissionJudgeResult,
} from '../../judge/application/judge-read-projection'
import { findContestForAccess } from '../../contest/contest-query.facade'
import {
  toContestProblemView,
  contestProblemInclude,
} from '../../contest/contest-view'

export async function findContestForProblemAccess(id: number, _includeTeam = false) {
  const result = await findContestForAccess(id)
  return result ? { ...result.contest, publicId: result.canonical.id } : null
}

async function findCanonicalContest(publicId: number) {
  return prisma.contest.findUnique({
    where: { id: publicId },
    select: { id: true },
  })
}

export async function listContestProblems(contestId: number) {
  const contest = await findCanonicalContest(contestId)
  if (!contest) return []
  const problems = await prisma.contestProblem.findMany({
    where: { contestId: contest.id },
    include: contestProblemInclude,
    orderBy: { orderIndex: 'asc' },
  })
  return problems.map(problem => toContestProblemView(problem, contest.id))
}

export async function getContestProblemStatusData(contestId: number, userId: number, submitScope: string) {
  const contest = await findCanonicalContest(contestId)
  if (!contest) return { problems: [], submissions: [] }
  const [rows, submissions] = await Promise.all([
    prisma.contestProblem.findMany({
      where: { contestId: contest.id },
      include: contestProblemInclude,
      orderBy: { orderIndex: 'asc' },
    }),
    prisma.submission.findMany({
      where: { submitScope, canonicalContestId: contest.id, userId },
      include: { CurrentJudgeRun: { select: CURRENT_JUDGE_RUN_SELECT } },
      orderBy: { createdAt: 'asc' },
    }),
  ])
  return {
    problems: rows.map(problem => toContestProblemView(problem, contest.id)),
    submissions: submissions.map(projectSubmissionJudgeResult),
  }
}

export async function getContestProblemDetailData(
  contestId: number,
  contestProblemId: number,
  userId: number,
  userType: string,
) {
  const contest = await findCanonicalContest(contestId)
  if (contest) {
    const row = await prisma.contestProblem.findUnique({
      where: { id: Number(contestProblemId) },
      include: contestProblemInclude,
    })
    if (!row || row.contestId !== contest.id) return null
    const frozen = row.canonicalProblemId ? await readActivityEvaluation(prisma,
      { activityType: 'contest', referenceId: contest.id, problemId: row.canonicalProblemId }) : null
    const contestProblem = toContestProblemView(frozen && row.CanonicalProblem ? {
      ...row, CanonicalProblem: { ...row.CanonicalProblem, ...frozen.content, judgeConfig: frozen.judgeConfig },
    } : row, contest.id)
    const note = row.canonicalProblemId
      ? await prisma.problemNote.findUnique({
          where: { problemId_userId_userType: { problemId: row.canonicalProblemId, userId: String(userId), userType } },
          select: { content: true },
        })
      : null
    return {
      contestProblem,
      note,
      statementSet: null,
      legacyStatementSnapshot: null,
    }
  }

  return null
}
