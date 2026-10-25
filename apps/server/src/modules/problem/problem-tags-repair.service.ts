import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem } from './problem.authorization'
import { ProblemTagError } from './problem-tags.service'
import { canonicalTagJson, automaticTagRuleVersion, generateStatementTags } from './problem-tags-rules'
import { automaticSnapshot, isAutomaticallyMaintained, withdrawAutomaticAssignment } from './problem-tags-freshness'

async function plan(tx: Prisma.TransactionClient, user: JwtPayload, problemId: number) {
  if (!['platform_admin', 'super_admin'].includes(user.accountRole)) throw new ProblemTagError(403, 'TAG_AUTO_MANAGER_REQUIRED', '仅平台题库管理者可以修复自动标签')
  const problem = await tx.problem.findUnique({ where: { id: problemId } })
  if (!problem || !canModifyProblem(user, problem)) throw new ProblemTagError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  if (problem.status !== 'published' || problem.libraryScope !== 'platform') throw new ProblemTagError(409, 'TAG_AUTO_PUBLISHED_REQUIRED', '仅检查已发布的平台题目')
  const taxonomy = await tx.problemTagTaxonomy.findFirst({ where: { status: 'ACTIVE' }, orderBy: { id: 'desc' } })
  if (!taxonomy) throw new ProblemTagError(409, 'TAG_TAXONOMY_NOT_READY', '没有可用的标签体系')
  const [tags, rows] = await Promise.all([
    tx.problemTag.findMany({ where: { taxonomyId: taxonomy.id, status: 'ACTIVE', dimension: { in: ['Q', 'S'] } }, orderBy: { id: 'asc' } }),
    tx.problemTagAssignment.findMany({ where: { problemId, scopeKey: 'problem' }, orderBy: { id: 'asc' },
      include: { Tag: true, Evaluations: { orderBy: { id: 'desc' }, take: 1 } } }),
  ])
  const generated = generateStatementTags(problem.statementType === 'pdf' ? null : problem.description)
  const desired = generated.flatMap(item => { const tag = tags.find(tag => tag.code === item.code); return tag ? [{ item, tag }] : [] })
  const changes: Array<{ code: string; action: 'keep' | 'withdraw' | 'add' | 'skip'; reason: string }> = []
  for (const row of rows) {
    const next = desired.find(entry => entry.tag.id === row.tagId)
    const own = isAutomaticallyMaintained(row)
    if (!own) { changes.push({ code: row.Tag.code, action: 'skip', reason: '保留人工决定或无法确认自动归属的关联' }); continue }
    const same = next && canonicalTagJson(next.item.evidence) === canonicalTagJson(row.evidence)
    if (row.status === 'APPROVED') changes.push({ code: row.Tag.code, action: same ? 'keep' : 'withdraw', reason: same ? '最新规则与原文依据一致' : '旧规则或原文依据不再有效' })
  }
  for (const entry of desired) {
    const existing = rows.find(row => row.tagId === entry.tag.id)
    if (!existing || (isAutomaticallyMaintained(existing) && (existing.status !== 'APPROVED' || changes.some(change => change.code === entry.tag.code && change.action === 'withdraw'))))
      changes.push({ code: entry.tag.code, action: 'add', reason: '新规则具有明确任务证据' })
  }
  for (const item of generated) if (!desired.some(entry => entry.item.code === item.code)) changes.push({ code: item.code, action: 'skip', reason: '对应字典未启用' })
  const digest = createHash('sha256').update(canonicalTagJson({ rule: automaticTagRuleVersion,
    problem: { id: problem.id, description: problem.description, statementType: problem.statementType, updatedAt: problem.updatedAt }, taxonomy, tags, rows, changes })).digest('hex')
  return { problem, rows, desired, changes, digest }
}
export async function previewAutomaticTagRepair(user: JwtPayload, problemId: number) {
  return prisma.$transaction(async tx => {
    const value = await plan(tx, user, problemId)
    return { problemId, ruleVersion: automaticTagRuleVersion, digest: value.digest, changes: value.changes }
  }, { isolationLevel: 'RepeatableRead' })
}
/** 仅供已登记的离线任务调用；预览过期时整题回滚，不提供通用写库入口。 */
export async function applyAutomaticTagRepair(user: JwtPayload, problemId: number, digest: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
    const value = await plan(tx, user, problemId)
    if (value.digest !== digest) throw new ProblemTagError(409, 'TAG_AUTO_BASELINE_CHANGED', '预览后题面、字典或评价已变化，请重新预览')
    for (const row of value.rows) {
      if (row.status !== 'APPROVED' || !isAutomaticallyMaintained(row)) continue
      const next = value.desired.find(entry => entry.tag.id === row.tagId)
      if (!next || canonicalTagJson(next.item.evidence) !== canonicalTagJson(row.evidence)) {
        await withdrawAutomaticAssignment(tx, row, user.userId, '存量自动标签受控修复：旧规则或原文依据不再有效')
      }
    }
    for (const change of value.changes.filter(change => change.action === 'add')) {
      const entry = value.desired.find(entry => entry.tag.code === change.code)!
      const previous = await tx.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId, tagId: entry.tag.id, scopeKey: 'problem' } }, include: { Tag: true, Evaluations: { orderBy: { id: 'desc' }, take: 1 } } })
      if (previous && !isAutomaticallyMaintained(previous)) throw new ProblemTagError(409, 'TAG_AUTO_BASELINE_CHANGED', '已有人工变更，请重新预览')
      const data = { status: 'APPROVED' as const, role: 'SECONDARY' as const, source: 'IMPORTED' as const,
        evidence: entry.item.evidence, reviewedBy: null, reviewedAt: null }
      const next = previous
        ? await tx.problemTagAssignment.update({ where: { id: previous.id, updatedAt: previous.updatedAt, status: previous.status, reviewedBy: null, reviewedAt: null }, data: { ...data, updatedAt: new Date(Math.max(Date.now(), previous.updatedAt.getTime() + 1)) } })
        : await tx.problemTagAssignment.create({ data: { ...data, problemId, tagId: entry.tag.id, scopeKey: 'problem', taxonomyId: entry.tag.taxonomyId, proposedBy: user.userId } })
      await tx.problemTagEvaluationRecord.create({ data: {
        assignmentId: next.id, problemId, tagId: entry.tag.id, taxonomyId: entry.tag.taxonomyId,
        evaluatorUserId: user.userId, evaluatorRole: 'automatic', decision: 'APPROVED', checklist: { evaluationMode: 'automatic', repairPreview: digest },
        evidenceSnapshot: entry.item.evidence, beforeSnapshot: previous ? automaticSnapshot(previous) : Prisma.JsonNull,
        afterSnapshot: automaticSnapshot({ ...next, Tag: entry.tag, Evaluations: [] }),
        reason: '存量自动标签受控修复，按最新原文重新生成，非人工审核', idempotencyKey: `auto-tag-repair:${randomUUID()}`,
      } })
    }
    return { problemId, digest, changes: value.changes, appliedAt: new Date().toISOString() }
  }, { timeout: 30000, isolationLevel: 'Serializable' }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2025', 'P2002'].includes(error.code)) {
      throw new ProblemTagError(409, 'TAG_AUTO_BASELINE_CHANGED', '题面、字典或评价发生并发变更，请重新预览')
    }
    throw error
  })
}
