import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { requireAssignmentReadScope } from './assignment.policy'

/** 跟踪只返回聚合事实，不读取题面、源码或整班名单，也不在 GET 中推进成绩。 */
export async function getAssignmentSubmissionActivity(userId: number, assignmentId: number) {
  const { assignment, manager } = await requireAssignmentReadScope(userId, assignmentId)
  const scope = manager ? Prisma.empty : Prisma.sql`AND r."userId" = ${userId}`
  const [row] = await prisma.$queryRaw<Array<{
    pending: bigint; awaitingProjection: bigint; latestRun: Date | null; latestProgress: Date | null; total: bigint
  }>>(Prisma.sql`
    WITH cells AS (
      SELECT s."assignmentProblemId" AS problem, s."assignmentRecipientId" AS recipient,
        count(*) AS total,
        count(*) FILTER (WHERE j.id IS NULL OR j.status IN ('QUEUED', 'RUNNING')) AS pending,
        count(*) FILTER (WHERE j.status IN ('FINALIZED', 'CANCELLED')) AS completed,
        max(j."updatedAt") FILTER (WHERE j.status IN ('FINALIZED', 'CANCELLED')) AS terminal,
        max(j."updatedAt") AS latest
      FROM "Submission" s
      JOIN "AssignmentRecipient" r ON r.id = s."assignmentRecipientId" AND r."assignmentId" = s."assignmentId"
      JOIN "AssignmentProblem" ap ON ap.id = s."assignmentProblemId" AND ap."removedAt" IS NULL
      LEFT JOIN "JudgeRun" j ON j.id = s."currentJudgeRunId" AND j."submissionId" = s.id
      WHERE s."assignmentId" = ${assignmentId} AND r.status <> 'REMOVED' ${scope}
      GROUP BY s."assignmentProblemId", s."assignmentRecipientId"
    )
    SELECT coalesce(sum(c.pending), 0)::bigint AS pending, coalesce(sum(c.total), 0)::bigint AS total,
      count(*) FILTER (WHERE c.completed > 0 AND
        (p.id IS NULL OR c.completed > p."attemptCount" OR c.terminal > p."updatedAt")) AS "awaitingProjection",
      max(c.latest) AS "latestRun", max(p."updatedAt") AS "latestProgress"
    FROM cells c LEFT JOIN "AssignmentProblemProgress" p
      ON p."assignmentId" = ${assignmentId} AND p."assignmentProblemId" = c.problem AND p."recipientId" = c.recipient
  `)
  const pending = Number(row.pending)
  const awaitingProjection = Number(row.awaitingProjection)
  const version = crypto.createHash('sha256').update(JSON.stringify({
    pending, awaitingProjection, total: String(row.total), latestRun: row.latestRun,
    latestProgress: row.latestProgress, eventSeq: assignment.eventSeq,
  })).digest('hex')
  return { pending, awaitingProjection, version }
}
