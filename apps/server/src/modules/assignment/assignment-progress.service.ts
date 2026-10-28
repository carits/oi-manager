import { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { AssignmentError } from './assignment.error'
import { requireAssignmentManagementScope } from './assignment.policy'
import { ASSIGNMENT_INCLUDE, summarizeAssignmentProgress, type AssignmentShape } from './assignment-read-model'

const ASSIGNMENT_PROGRESS_STATES = [
  'NOT_STARTED', 'BELOW_TARGET', 'LATE', 'NEEDS_CORRECTION', 'CORRECTED', 'MANUAL_PENDING', 'COMPLETED',
] as const

type AssignmentProgressState = typeof ASSIGNMENT_PROGRESS_STATES[number]

function progressStates(problem: AssignmentShape['Problems'][number], item?: Awaited<ReturnType<typeof prisma.assignmentProblemProgress.findMany>>[number]) {
  const states = new Set<AssignmentProgressState>()
  if (!item || item.attemptCount === 0) states.add('NOT_STARTED')
  if (item && item.attemptCount > 0 && (item.finalScore ?? item.bestScore ?? 0) < problem.targetScore) states.add('BELOW_TARGET')
  if (item?.timelinessStatus === 'LATE') states.add('LATE')
  if (item && ['NEEDS_CORRECTION', 'CORRECTING'].includes(item.correctionStatus)) states.add('NEEDS_CORRECTION')
  if (item?.correctionStatus === 'CORRECTED') states.add('CORRECTED')
  if (problem.completionPolicy === 'MANUAL' && item && item.attemptCount > 0 && !item.manualCompletedAt) states.add('MANUAL_PENDING')
  if (item?.learningStatus === 'COMPLETED') states.add('COMPLETED')
  return [...states]
}


/** 先在同一只读快照中筛选和分页，再加载当前页的进度与计分流水。 */
export async function getAssignmentProgress(userId: number, assignmentId: number, query: Record<string, unknown> = {}) {
  await requireAssignmentManagementScope(userId, assignmentId)
  const page = Math.max(1, Number.parseInt(String(query.page || '1'), 10) || 1)
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(query.pageSize || '40'), 10) || 40))
  const search = String(query.q || '').trim().toLocaleLowerCase().slice(0, 120)
  const problemId = query.problemId == null || query.problemId === '' ? null : Number(query.problemId)
  const participation = String(query.participation || 'all')
  if (!['all', 'submitted', 'unsubmitted'].includes(participation)) {
    throw new AssignmentError(422, 'ASSIGNMENT_PROGRESS_FILTER_INVALID', '提交范围筛选无效')
  }
  const requestedStates = String(query.state || '').split(',').map(value => value.trim().toUpperCase()).filter(Boolean)
  if (requestedStates.some(value => !ASSIGNMENT_PROGRESS_STATES.includes(value as AssignmentProgressState))) {
    throw new AssignmentError(422, 'ASSIGNMENT_PROGRESS_FILTER_INVALID', '进度状态筛选无效')
  }
  if (problemId !== null && (!Number.isSafeInteger(problemId) || problemId <= 0)) {
    throw new AssignmentError(422, 'ASSIGNMENT_PROGRESS_FILTER_INVALID', '筛选题目无效')
  }
  return prisma.$transaction(async tx => {
    const assignment = await tx.assignment.findUnique({
      where: { id: assignmentId },
      include: { ...ASSIGNMENT_INCLUDE, Recipients: { ...ASSIGNMENT_INCLUDE.Recipients, where: { id: -1 } } },
    })
    if (!assignment) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    if (problemId !== null && !assignment.Problems.some(problem => problem.id === problemId)) {
      throw new AssignmentError(422, 'ASSIGNMENT_PROGRESS_FILTER_INVALID', '筛选题目不属于当前作业')
    }
    // 标识符只来自已验证的固定枚举；用户文本仍以 SQL 参数传入。
    const stateFilter = requestedStates.length
      ? Prisma.sql`WHERE ${Prisma.join(requestedStates.map(state => Prisma.sql`${Prisma.raw('"' + state + '"')} = true`), ' OR ')}`
      : Prisma.empty
    const participationFilter = participation === 'all' ? Prisma.empty
      : Prisma.sql`WHERE "HAS_SUBMISSION" = ${participation === 'submitted'}`
    const [selection] = await tx.$queryRaw<Array<{ ids: number[]; total: bigint; counts: Record<AssignmentProgressState, number>; participation: { total: number; submitted: number; unsubmitted: number } }>>(Prisma.sql`
      WITH matched AS (
        SELECT r.id, r."assignedAt",
          EXISTS (
            SELECT 1 FROM "Submission" s WHERE s."assignmentId" = ${assignmentId}
              AND s."assignmentRecipientId" = r.id
              ${problemId === null ? Prisma.empty : Prisma.sql`AND s."assignmentProblemId" = ${problemId}`}
          ) AS "HAS_SUBMISSION",
          coalesce(bool_or(ap.id IS NOT NULL AND (p.id IS NULL OR p."attemptCount" = 0)), false) AS "NOT_STARTED",
          coalesce(bool_or(p."attemptCount" > 0 AND coalesce(p."finalScore", p."bestScore", 0) < ap."targetScore"), false) AS "BELOW_TARGET",
          coalesce(bool_or(p."timelinessStatus" = 'LATE'), false) AS "LATE",
          coalesce(bool_or(p."correctionStatus" IN ('NEEDS_CORRECTION', 'CORRECTING')), false) AS "NEEDS_CORRECTION",
          coalesce(bool_or(p."correctionStatus" = 'CORRECTED'), false) AS "CORRECTED",
          coalesce(bool_or(ap."completionPolicy" = 'MANUAL' AND p."attemptCount" > 0 AND p."manualCompletedAt" IS NULL), false) AS "MANUAL_PENDING",
          coalesce(bool_or(p."learningStatus" = 'COMPLETED'), false) AS "COMPLETED"
        FROM "AssignmentRecipient" r JOIN "User" u ON u.id = r."userId"
        LEFT JOIN "OrganizationMembership" m ON m.id = r."membershipId" AND m."organizationId" = ${assignment.organizationId}
        LEFT JOIN "OrganizationStudentProfile" sp ON sp."membershipId" = m.id
        LEFT JOIN "AssignmentProblem" ap ON ap."assignmentId" = r."assignmentId" AND ap."removedAt" IS NULL ${problemId === null ? Prisma.empty : Prisma.sql`AND ap.id = ${problemId}`}
        LEFT JOIN "AssignmentProblemProgress" p ON p."assignmentId" = r."assignmentId" AND p."recipientId" = r.id AND p."assignmentProblemId" = ap.id
        WHERE r."assignmentId" = ${assignmentId}
          AND (${search} = '' OR strpos(lower(u.username), ${search}) > 0 OR strpos(lower(coalesce(nullif(trim(sp.name), ''), u.username)), ${search}) > 0)
        GROUP BY r.id, r."assignedAt"
      ), participation_matched AS (SELECT * FROM matched ${participationFilter}),
      filtered AS (SELECT * FROM participation_matched ${stateFilter}),
      page AS (SELECT id, "assignedAt" FROM filtered ORDER BY "assignedAt", id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize})
      SELECT (SELECT coalesce(array_agg(id ORDER BY "assignedAt", id), ARRAY[]::integer[]) FROM page) AS ids,
        (SELECT count(*) FROM filtered) AS total,
        (SELECT jsonb_build_object(
          'total', count(*),
          'submitted', count(*) FILTER (WHERE "HAS_SUBMISSION"),
          'unsubmitted', count(*) FILTER (WHERE NOT "HAS_SUBMISSION")
        ) FROM matched) AS participation,
        (SELECT jsonb_build_object(
          'NOT_STARTED', count(*) FILTER (WHERE "NOT_STARTED"),
          'BELOW_TARGET', count(*) FILTER (WHERE "BELOW_TARGET"),
          'LATE', count(*) FILTER (WHERE "LATE"),
          'NEEDS_CORRECTION', count(*) FILTER (WHERE "NEEDS_CORRECTION"),
          'CORRECTED', count(*) FILTER (WHERE "CORRECTED"),
          'MANUAL_PENDING', count(*) FILTER (WHERE "MANUAL_PENDING"),
          'COMPLETED', count(*) FILTER (WHERE "COMPLETED")
        ) FROM participation_matched) AS counts
    `)
    const recipientIds = selection.ids
    // 仅取当前页每格最新提交；排队也算有提交，不依赖异步完成的成绩投影。
    const latestSubmissions = recipientIds.length ? await tx.$queryRaw<Array<{ id: number; assignmentRecipientId: number; assignmentProblemId: number; status: string | null }>>(Prisma.sql`
      SELECT DISTINCT ON (s."assignmentRecipientId", s."assignmentProblemId")
        s.id, s."assignmentRecipientId", s."assignmentProblemId", j.status::text AS status
      FROM "Submission" s LEFT JOIN "JudgeRun" j ON j.id = s."currentJudgeRunId"
      WHERE s."assignmentId" = ${assignmentId} AND s."assignmentRecipientId" IN (${Prisma.join(recipientIds)})
      ORDER BY s."assignmentRecipientId", s."assignmentProblemId", s."createdAt" DESC, s.id DESC
    `) : []
    const latestByCell = new Map(latestSubmissions.map(item => [`${item.assignmentRecipientId}:${item.assignmentProblemId}`, item]))
    const [recipients, progress, adjustments] = await Promise.all([
      tx.assignmentRecipient.findMany({ where: { assignmentId, id: { in: recipientIds } }, include: ASSIGNMENT_INCLUDE.Recipients.include, orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }] }),
      tx.assignmentProblemProgress.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { updatedAt: 'desc' } }),
      tx.assignmentScoreAdjustment.findMany({ where: { assignmentId, recipientId: { in: recipientIds } }, orderBy: { createdAt: 'asc' } }),
    ])
    const summary = summarizeAssignmentProgress({ ...assignment, Recipients: recipients }, progress, adjustments)
    const progressByCell = new Map(progress.map(item => [`${item.recipientId}:${item.assignmentProblemId}`, item]))
    const actorIds = [...new Set(progress.map(item => item.manualCompletedByUserId).filter((value): value is number => value !== null))]
    const actors = actorIds.length ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, username: true } }) : []
    const actorById = new Map(actors.map(actor => [actor.id, actor]))
    const matrixRows = summary.recipients.map(recipient => {
      const cells = assignment.Problems.map(problem => {
        const item = progressByCell.get(`${recipient.id}:${problem.id}`)
        const latest = latestByCell.get(`${recipient.id}:${problem.id}`)
        const submissionStatus = !latest ? null : latest.status === 'RUNNING' ? 'judging' as const
          : !latest.status || latest.status === 'QUEUED' ? 'submitted' as const
            : item?.latestSubmissionId !== latest.id ? 'syncing' as const : null
        return {
          hasSubmitted: Boolean(latest), submissionStatus,
          id: item?.id || null,
          assignmentProblemId: problem.id,
          learningStatus: item?.learningStatus || 'NOT_STARTED',
          timelinessStatus: item?.timelinessStatus || 'ON_TIME',
          correctionStatus: item?.correctionStatus || 'NONE',
          attemptCount: item?.attemptCount || 0,
          bestScore: item?.bestScore ?? null,
          bestVerdict: item?.bestVerdict ?? null,
          finalScore: item?.finalScore ?? null,
          firstSubmissionId: item?.firstSubmissionId ?? null,
          bestSubmissionId: item?.bestSubmissionId ?? null,
          latestSubmissionId: latest?.id ?? item?.latestSubmissionId ?? null,
          firstSubmittedAt: item?.firstSubmittedAt ?? null,
          lastSubmittedAt: item?.lastSubmittedAt ?? null,
          manualCompletionVersion: item?.manualCompletionVersion || 0,
          manualCompletedAt: item?.manualCompletedAt ?? null,
          manualCompletionReason: item?.manualCompletionReason ?? null,
          manualCompletedBy: item?.manualCompletedByUserId ? actorById.get(item.manualCompletedByUserId) || null : null,
          states: progressStates(problem, item),
        }
      })
      return { ...recipient, cells }
    })

    return {
      assignment: { id: assignment.id, title: assignment.title, status: assignment.status, statusRevision: assignment.statusRevision },
      problems: summary.problems, recipients: matrixRows, statusCounts: selection.counts,
      participationCounts: selection.participation,
      pagination: { page, pageSize, total: Number(selection.total), totalPages: Math.ceil(Number(selection.total) / pageSize) },
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
}
