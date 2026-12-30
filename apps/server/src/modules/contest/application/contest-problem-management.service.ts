import { assertNewPersonalReference } from '../../problem/activity-evaluation-snapshot'
import { v4 as uuidv4 } from 'uuid'
import type { SubmissionIo } from '../../judge/domain/submission-io'
import { prisma } from '../../../prisma'
import { findAccessibleProblem } from '../../problem/problem.access'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../../problem/problem-data-readiness.service'
import { buildContestProblemData } from '../contest.helpers'
import {
  createContestProblemTx,
  deleteContestProblemTx,
  reorderContestProblemsTx,
  updateContestProblemTx,
} from '../../contest/contest-command.service'

export class ContestProblemManagementError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) { super(message) }
}

export async function addManagedContestProblem(params: {
  contest: any
  user: any
  problemId: number
  alias?: string | null
  points?: number | null
  statementOptionKey?: string
  solutionOptionKey?: string
}) {
  const { contest, user, problemId } = params
  const accessible = await findAccessibleProblem(user, problemId, 'use')
  let problem = accessible ? await prisma.problem.findUnique({
    where: { id: accessible.id },
    include: { ProblemStatement: { where: { isVisible: true } } },
  }) : null
  if (!problem) throw new ContestProblemManagementError(404, 'PROBLEM_NOT_FOUND', '题目不存在')

  const schoolId = contest.organizationId ||
    (contest.scope === 'campus' && contest.Team?.scope === 'campus' ? contest.Team.organizationId : null)
  if ((problem.libraryScope === 'school' || problem.libraryScope === 'organization') && schoolId !== problem.organizationId) {
    throw new ContestProblemManagementError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  const dataGate = evaluateProblemDataSubmission(await getProblemDataStatus(params.user, problem.id, 'practice'))
  if (!dataGate.ok) {
    throw new ContestProblemManagementError(
      409,
      'CONTEST_PROBLEM_NOT_READY',
      dataGate.message || '题目没有可用于比赛的正式评测数据',
    )
  }

  try {
    const result = await prisma.$transaction(async tx => {
      await assertNewPersonalReference(tx, problemId, user.userId)
      return createContestProblemTx(tx, contest.id, {
        problemId,
        alias: params.alias || null,
        points: params.points || null,
        ...buildContestProblemData(problem),
      })
    })
    if (result.conflict || !result.problem) {
      throw new ContestProblemManagementError(404, 'CONTEST_NOT_FOUND', '比赛不存在')
    }
    return result.problem
  } catch (error: any) {
    if (error.code === 'P2002') throw new ContestProblemManagementError(400, 'DUPLICATE_PROBLEM', '别名或题号已存在')
    throw error
  }
}

export async function reorderManagedContestProblems(contestId: number, orders: Array<{ id: number; orderIndex: number }>) {
  const result = await prisma.$transaction(tx => reorderContestProblemsTx(tx, contestId, orders))
  if (result.conflict === 'scope') {
    throw new ContestProblemManagementError(400, 'INVALID_PROBLEM_SCOPE', '部分题目ID不属于该比赛')
  }
  if (result.conflict === 'order') {
    throw new ContestProblemManagementError(400, 'INVALID_PROBLEM_ORDER', '必须提交全部题目且排序值连续、不重复')
  }
}

export async function updateManagedContestProblem(
  contestId: number,
  contestProblemId: number,
  patch: { alias?: string | null; points?: number | null; submissionIo?: SubmissionIo },
) {
  const result = await prisma.$transaction(tx => updateContestProblemTx(
    tx, contestId, contestProblemId, patch,
  ))
  if (result.conflict === 'io_format') {
    throw new ContestProblemManagementError(422, 'SUBMISSION_IO_UNSUPPORTED', '只有 OI 比赛允许设置文件输入输出')
  }
  if (result.conflict === 'io_locked') {
    throw new ContestProblemManagementError(409, 'CONTEST_IO_LOCKED', '比赛已开始、已有提交或已固定评测数据，不能修改输入输出配置')
  }
  if (result.conflict || !result.problem) {
    throw new ContestProblemManagementError(403, 'INVALID_PROBLEM_SCOPE', '题目不属于该比赛')
  }
  return result.problem
}

export async function deleteManagedContestProblem(contestId: number, contestProblemId: number) {
  const result = await prisma.$transaction(tx => deleteContestProblemTx(tx, contestId, contestProblemId))
  if (result.conflict) {
    throw new ContestProblemManagementError(403, 'INVALID_PROBLEM_SCOPE', '题目不属于该比赛')
  }
}
