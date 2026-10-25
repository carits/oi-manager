import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { ProblemTagError } from './problem-tags.service'
import { canonicalTagJson } from './problem-tags-rules'

export type AutomaticAssignment = Prisma.ProblemTagAssignmentGetPayload<{ include: { Tag: true; Evaluations: true } }>
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export function isAutomaticallyMaintained(row: AutomaticAssignment): boolean {
  const generation = object(object(row.evidence).generation)
  const latest = row.Evaluations[0]
  const recorded = object(object(latest?.evidenceSnapshot).generation)
  return row.scopeKey === 'problem' && row.source === 'IMPORTED' && row.role === 'SECONDARY'
    && row.reviewedAt === null && row.reviewedBy === null && ['Q', 'S'].includes(row.Tag.dimension)
    && generation.method === 'rule_based' && typeof generation.inputHash === 'string'
    && typeof generation.ruleVersion === 'string' && generation.ruleId === row.Tag.code
    && latest?.evaluatorRole === 'automatic' && ['APPROVED', 'DEPRECATED'].includes(latest.decision)
    && recorded.inputHash === generation.inputHash && recorded.ruleVersion === generation.ruleVersion
    && canonicalTagJson(latest.evidenceSnapshot) === canonicalTagJson(row.evidence)
}
export function automaticSnapshot(row: AutomaticAssignment): Prisma.InputJsonObject {
  return { id: row.id, status: row.status, source: row.source, role: row.role,
    evidence: row.evidence as Prisma.InputJsonValue, updatedAt: row.updatedAt.toISOString(),
    tagDefinition: { code: row.Tag.code, name: row.Tag.name, dimension: row.Tag.dimension, taxonomyId: row.taxonomyId } }
}
export async function withdrawAutomaticAssignment(tx: Prisma.TransactionClient, row: AutomaticAssignment, actor: number, reason: string) {
  if (row.status !== 'APPROVED' || !isAutomaticallyMaintained(row)) return false
  const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1))
  const changed = await tx.problemTagAssignment.updateMany({ where: { id: row.id, updatedAt: row.updatedAt, status: 'APPROVED', reviewedBy: null, reviewedAt: null },
    data: { status: 'REJECTED', updatedAt } })
  if (changed.count !== 1) throw new ProblemTagError(409, 'TAG_AUTO_BASELINE_CHANGED', '标签已被其他人更新，请重新预览')
  await tx.problemTagEvaluationRecord.create({ data: {
    assignmentId: row.id, problemId: row.problemId, tagId: row.tagId, taxonomyId: row.taxonomyId,
    evaluatorUserId: actor, evaluatorRole: 'automatic', decision: 'DEPRECATED', checklist: { evaluationMode: 'automatic', evidenceInvalidated: true },
    evidenceSnapshot: row.evidence as Prisma.InputJsonValue, beforeSnapshot: automaticSnapshot(row),
    afterSnapshot: { ...automaticSnapshot(row), status: 'REJECTED', updatedAt: updatedAt.toISOString() }, reason,
    idempotencyKey: `auto-tag-withdraw:${row.id}:${randomUUID()}`,
  } })
  return true
}
/** 必须和题面写入同一事务；生成操作使用同一题目行锁，旧依据不能晚到重新生效。 */
export async function invalidateAutomaticProblemTags(tx: Prisma.TransactionClient, problemId: number, actor?: number) {
  await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
  const owner = actor ? null : await tx.problem.findUnique({ where: { id: problemId }, select: { ownerId: true } })
  const evaluator = actor ?? owner?.ownerId
  if (!evaluator) return
  const rows = await tx.problemTagAssignment.findMany({ where: { problemId, scopeKey: 'problem', status: 'APPROVED' },
    include: { Tag: true, Evaluations: { orderBy: { id: 'desc' }, take: 1 } } })
  for (const row of rows) await withdrawAutomaticAssignment(tx, row, evaluator, '题面有效内容变更，原自动依据已失效，等待重新生成')
}
