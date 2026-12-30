import { findAccessibleProblem } from '../../problem/problem.access'
import { freezeAssignmentProblems } from '../../problem/activity-evaluation-snapshot'
import { ProblemListAssignmentCreateInputSchema, ProblemListAssignmentSelectionSchema } from '@oi-manager/contracts'
import { selectAssignmentEntries } from './problem-list-assignment-selection'
import { getResourceScope, isPersonalContext } from '../../../middleware/auth'
import { prisma } from '../../../prisma'
import { evaluateProblemDataSubmission, getProblemDataStatus } from '../../problem/problem-data-readiness.service'
import { getProblemListPermission } from './problem-list-access.service'
import { ProblemListApplicationError } from './problem-list-crud.service'
import { judgeMaxScoreFromSnapshot } from '../../assignment/assignment-grading'
import { resolveOrganizationAuthorization } from '../../authorization/capabilities'

type AuthUser = NonNullable<Express.Request['user']>

function fail(statusCode: number, message: string, code?: string, data?: unknown): never {
  throw new ProblemListApplicationError(statusCode, message, code, data)
}

export async function createAssignmentFromProblemList(user: AuthUser, problemListId: number, body: any) {
  if (isPersonalContext(user)) fail(403, '请进入组织工作区创建作业', 'WORKSPACE_MODE_REQUIRED')
  const parsed = ProblemListAssignmentCreateInputSchema.safeParse(body)
  if (!parsed.success) fail(422, '作业草稿配置无效，请检查团队、时间和章节选择')
  const input = parsed.data

  const teamId = input.teamId
  const startTime = input.startTime
  const endTime = input.endTime
  if (!teamId) fail(400, '必须选择团队')
  if (!startTime || !endTime) fail(400, '必须设置开始和结束时间')
  const start = new Date(startTime)
  const end = new Date(endTime)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    fail(400, '作业时间范围无效')
  }

  const permission = await getProblemListPermission(problemListId, user)
  if (!permission || permission === 'view') fail(403, '需要编辑权限才能发布作业')

  const team = await prisma.team.findUnique({ where: { id: teamId } })
  if (!team
    || !team.organizationId
    || team.scope !== getResourceScope(user)
    || !user.organizationId
    || team.organizationId !== user.organizationId) fail(404, '团队不存在')
  const organizationId = team.organizationId
  const [member, creatorAuthorization] = await Promise.all([prisma.teamMember.findFirst({
    where: { teamId, userId: user.userId, status: 'active', role: { in: ['owner', 'admin'] } },
    select: { id: true },
  }), resolveOrganizationAuthorization(user.userId, organizationId)])
  if (!member) fail(403, '只有团队管理员可以创建作业')
  if (!creatorAuthorization?.capabilities.has('assignment.create')) {
    fail(403, '当前身份没有创建作业的权限')
  }

  const problemList = await prisma.problemList.findUnique({
    where: { id: problemListId },
    include: {
      ProblemListSection: {
        orderBy: { sortOrder: 'asc' },
        include: {
          ProblemListEntry: {
            orderBy: { sortOrder: 'asc' },
            include: { Problem: { include: { ProblemStatement: { where: { isVisible: true } } } } },
          },
        },
      },
    },
  })
  if (!problemList
    || problemList.scope !== 'campus'
    || problemList.organizationId !== organizationId) fail(404, '题单不存在')
  const entries = selectAssignmentEntries(problemList.ProblemListSection, input)
  if (!entries.length) fail(422, '所选章节没有题目，请选择其他章节')

  for (const entry of entries) {
    if (!await findAccessibleProblem(user, entry.problemId, 'use')) fail(422, '题单包含不可引用的题目', 'ASSIGNMENT_PROBLEM_NOT_READY')
    const gate = evaluateProblemDataSubmission(await getProblemDataStatus(user, entry.problemId, 'practice'))
    if (!gate.ok) {
      const reasonCode = gate.reasonCodes[0] || 'UNKNOWN'
      fail(422, `题目 ${entry.Problem.problemId} 暂不可用于创建作业：${gate.message}`, 'ASSIGNMENT_PROBLEM_NOT_READY', { problemId: entry.problemId, reasonCode })
    }
  }
  const stableSlots = await prisma.problemTestSetSlot.findMany({
    where: { problemId: { in: entries.map(entry => entry.problemId) }, slot: 'STABLE' },
  })
  const stableByProblem = new Map(stableSlots.map(slot => [slot.problemId, slot]))
  const homeworkTitle = input.title
    ? input.title
    : `${problemList.title} - 作业`
  const result = await prisma.$transaction(async tx => {
    const assignment = await tx.assignment.create({
      data: {
        title: homeworkTitle,
        description: `由题单「${problemList.title}」发布`,
        teamId,
        organizationId,
        rosterMode: 'DYNAMIC',
        gradingPolicy: 'BEST_BEFORE_DUE',
        latePolicy: 'DISALLOW',
        correctionPolicy: 'NONE',
        solutionReleasePolicy: 'AFTER_RELEASE',
        openAt: start,
        dueAt: end,
        closeAt: end,
        createdByMembershipId: creatorAuthorization.membershipId,
        eventSeq: 1,
      },
    })
    const problemsData = entries.map((entry, index) => {
      const stable = stableByProblem.get(entry.problemId)
      if (!stable) fail(422, `题目 ${entry.Problem.problemId} 尚未配置正式测试数据`)
      return {
        assignmentId: assignment.id,
        problemId: entry.problemId,
        orderIndex: index,
        category: entry.category,
        required: entry.category === 'REQUIRED',
        maxScore: 100,
        judgeMaxScore: judgeMaxScoreFromSnapshot(stable.judgeConfig, stable.mode),
        targetScore: 100,
        weight: 100,
        completionPolicy: stable.mode === 'acm' ? 'AC' as const : 'TARGET_SCORE' as const,
        judgeConfigSnapshot: stable.judgeConfig,
        judgeConfigHash: stable.judgeConfigHash,
        stableFencingToken: stable.fencingToken,
        stableGraphHash: stable.graphHash,
        stableManifestHash: stable.datasetManifestHash,
        settings: { sourceProblemListId: problemList.id, sourceProblemListEntryId: entry.id,
          sourceProblemListSectionId: entry.sourceSectionId, sourceProblemListSectionTitle: entry.sourceSectionTitle,
          alias: entry.alias, notes: entry.notes },
      }
    })
    await tx.assignmentProblem.createMany({ data: problemsData })
    await freezeAssignmentProblems(tx, assignment.id, user.userId)
    await tx.assignmentEvent.create({
      data: {
        assignmentId: assignment.id,
        seq: 1,
        type: 'assignment.created_from_problem_list',
        actorUserId: String(user.userId),
        payload: { problemListId: problemList.id, teamId, problemCount: problemsData.length,
          sectionIds: [...new Set(entries.map(entry => entry.sourceSectionId))] },
      },
    })
    return { assignmentId: assignment.id, problemCount: problemsData.length, status: assignment.status }
  }, { timeout: 60_000 })

  return { ...result, title: homeworkTitle }
}

export async function preflightAssignmentFromProblemList(user: AuthUser, problemListId: number, body: unknown = {}) {
  if (isPersonalContext(user)) fail(403, '请进入组织工作区创建作业', 'WORKSPACE_MODE_REQUIRED')
  const parsed = ProblemListAssignmentSelectionSchema.safeParse(body)
  if (!parsed.success) fail(422, '章节选择或题目分类无效，请重新选择')
  const permission = await getProblemListPermission(problemListId, user)
  if (!permission || permission === 'view') fail(403, '需要编辑权限才能发布作业')
  const problemList = await prisma.problemList.findUnique({
    where: { id: problemListId },
    include: {
      ProblemListSection: { orderBy: { sortOrder: 'asc' }, include: {
        ProblemListEntry: { orderBy: { sortOrder: 'asc' }, include: { Problem: { select: { id: true, problemId: true, title: true } } } },
      } },
    },
  })
  if (!problemList || problemList.scope !== 'campus' || problemList.organizationId !== user.organizationId) fail(404, '题单不存在')
  const entries = selectAssignmentEntries(problemList.ProblemListSection, parsed.data)
  const items = []
  for (const entry of entries) {
    if (!await findAccessibleProblem(user, entry.problemId, 'use')) fail(422, '题单包含不可引用的题目', 'ASSIGNMENT_PROBLEM_NOT_READY')
    const dataStatus = await getProblemDataStatus(user, entry.problemId, 'practice')
    const gate = evaluateProblemDataSubmission(dataStatus)
    items.push({ problemId: entry.problemId, problemCode: entry.Problem.problemId, title: entry.Problem.title, status: gate.ok ? 'ready' : gate.transient ? 'pending' : 'not_ready', message: gate.ok ? '可用于创建作业' : gate.message, reasonCodes: gate.ok ? [] : gate.reasonCodes })
  }
  const blocked = items.filter(item => item.status !== 'ready')
  return { valid: entries.length > 0 && blocked.length === 0, total: entries.length, ready: items.length - blocked.length, blocked: blocked.length, items }
}
