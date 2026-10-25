import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { ContextTagProposalSchema, ContextTagReviewSchema, TeachingTagSettingSchema, type TeachingTagSetting, type ContextTagProposal, type ContextTagReview } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import { contextTagFail, requireProblemTagScopeAccess, type ProblemTagScope } from './contextual-learning-tags.access'

type Resolved = Awaited<ReturnType<typeof requireProblemTagScopeAccess>>
function whereScope(scope: Resolved): Prisma.ProblemTagAssignmentWhereInput {
  const { canManage: _canManage, canPropose: _canPropose, ...where } = scope
  return where
}
function dimensionWhere(scope: Resolved): Prisma.ProblemTagWhereInput {
  return { dimension: { in: scope.solutionVersionId ? ['T', 'K', 'P'] : ['L'] }, status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } }
}
type AssignmentWithTag = Prisma.ProblemTagAssignmentGetPayload<{ include: { Tag: true } }>
function snapshot(row: AssignmentWithTag): Prisma.InputJsonObject {
  return { id: row.id, problemId: row.problemId, tagId: row.tagId, scopeKey: row.scopeKey,
    solutionVersionId: row.solutionVersionId, problemListEntryId: row.problemListEntryId, trainingRoundId: row.trainingRoundId,
    role: row.role, source: row.source, status: row.status, proposedBy: row.proposedBy, evidence: row.evidence as Prisma.InputJsonValue,
    reviewedBy: row.reviewedBy, reviewedAt: row.reviewedAt?.toISOString() ?? null,
    taxonomyId: row.taxonomyId, confidence: row.confidence, updatedAt: row.updatedAt.toISOString(),
    tagDefinition: {
      id: row.Tag.id, code: row.Tag.code, name: row.Tag.name, dimension: row.Tag.dimension,
      definition: row.Tag.definition, inclusionCriteria: row.Tag.inclusionCriteria,
      exclusionCriteria: row.Tag.exclusionCriteria, taxonomyId: row.Tag.taxonomyId,
    } }
}
function requestHash(input: unknown): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
  return createHash('sha256').update(JSON.stringify(canonical(input))).digest('hex')
}
function validateEvidence(dimension: string, input: ContextTagProposal) {
  if (dimension === 'L' && (!input.evidence.learningGoal || input.role === 'REQUIRED')) contextTagFail(422, 'LEARNING_GOAL_REQUIRED', '请填写训练目标，学习用途不能标为必需知识')
  if (dimension !== 'L' && !input.evidence.solution) contextTagFail(422, 'SOLUTION_EVIDENCE_REQUIRED', '请填写当前题解版本的证据')
  if (dimension === 'P' && ['triggerCondition', 'coreOperation', 'applicabilityBoundary', 'solutionEvidence', 'migrationExample'].some(key => !input.evidence[key as keyof typeof input.evidence])) contextTagFail(422, 'PATTERN_EVIDENCE_REQUIRED', '请填写完整的思维模式证据')
}
async function requireRequiredSolution(tx: Prisma.TransactionClient, scope: Resolved, role: string) {
  if (role !== 'REQUIRED') return
  if (scope.solutionVersionId === null) contextTagFail(422, 'REQUIRED_TAG_EVIDENCE_REQUIRED', '必需知识必须关联当前发布的主解或推荐题解版本')
  // 与题解发布/撤回/推荐更新互斥，资格不能在候选事务提交前改变。
  await tx.$queryRaw`SELECT s."id" FROM "ProblemSolution" s JOIN "ProblemSolutionVersion" v ON v."solutionId" = s."id"
    WHERE v."id" = ${scope.solutionVersionId} AND s."problemId" = ${scope.problemId} FOR SHARE OF s, v`
  const version = await tx.problemSolutionVersion.findFirst({ where: {
    id: scope.solutionVersionId, status: 'PUBLISHED', Solution: { problemId: scope.problemId,
      status: 'PUBLISHED', currentVersionId: scope.solutionVersionId, OR: [{ primary: true }, { recommended: true }] },
  }, select: { id: true } })
  if (!version) contextTagFail(422, 'REQUIRED_SOLUTION_NOT_ELIGIBLE', '必需知识只能依据当前发布的主解或推荐题解版本')
}
function nextUpdatedAt(previous: Date) {
  // 毫秒级令牌也必须严格前进，退回与重提不能意外复用旧页令牌。
  return new Date(Math.max(Date.now(), previous.getTime() + 1))
}

async function lock(tx: Prisma.TransactionClient, scope: Resolved, key: string) {
  // 幂等键和上下文分别串行化；跨候选重试与并发审核不会覆盖新证据。
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ 'context-tags-key:' + key }))::text`
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${ 'context-tags-scope:' + scope.problemId + ':' + scope.scopeKey }))::text`
}
async function replay(tx: Prisma.TransactionClient, user: JwtPayload, scope: Resolved, key: string, hash: string) {
  const record = await tx.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey: key } })
  if (!record) return null
  const evidence = record.evidenceSnapshot && typeof record.evidenceSnapshot === 'object' && !Array.isArray(record.evidenceSnapshot)
    ? record.evidenceSnapshot as Record<string, unknown> : {}
  if (record.evaluatorUserId !== user.userId || record.problemId !== scope.problemId || record.solutionVersionId !== scope.solutionVersionId ||
    record.problemListEntryId !== scope.problemListEntryId || record.trainingRoundId !== scope.trainingRoundId || evidence.contextualRequestHash !== hash || !record.assignmentId) {
    contextTagFail(409, 'TAG_IDEMPOTENCY_CONFLICT', '该请求标识已用于其他操作')
  }
  return tx.problemTagAssignment.findFirstOrThrow({ where: { id: record.assignmentId, ...whereScope(scope) }, include: { Tag: true } })
}
export async function readContextualLearningTags(user: JwtPayload, input: ProblemTagScope) {
  const scope = await requireProblemTagScopeAccess(user, input, 'view')
  const canReadOwn = scope.solutionVersionId !== null && scope.canPropose
  const rows = await prisma.problemTagAssignment.findMany({
    where: { ...whereScope(scope), Tag: dimensionWhere(scope), ...(scope.canManage ? {} : canReadOwn
      ? { OR: [{ status: 'APPROVED' }, { proposedBy: user.userId }] }
      : { status: 'APPROVED' }) },
    include: { Tag: true }, orderBy: { id: 'asc' },
  })
  return { canManage: scope.canManage, canPropose: scope.canPropose,
    tags: rows.filter(row => row.status === 'APPROVED').map(row => {
      const evidence = row.evidence && typeof row.evidence === 'object' && !Array.isArray(row.evidence) ? row.evidence as Record<string, unknown> : {}
      return { id: row.id, tagId: row.tagId, name: row.Tag.name, dimension: row.Tag.dimension,
        ...(row.Tag.dimension === 'L' ? { teacherSet: row.source === 'TEACHER_SET' } : {}),
        ...(row.Tag.dimension === 'L' && typeof evidence.learningGoal === 'string' ? { learningGoal: evidence.learningGoal } : {}) }
    }),
    candidates: scope.canManage ? rows : canReadOwn ? rows.filter(row => row.proposedBy === user.userId && row.status !== 'APPROVED') : [],
  }
}
export async function proposeContextualLearningTag(user: JwtPayload, raw: ContextTagProposal) {
  const input = ContextTagProposalSchema.parse(raw)
  if (!input.scope.solutionVersionId) contextTagFail(422, 'TEACHING_SETTING_REQUIRED', '学习用途请直接保存教学设置，无需提交审核')
  const scope = await requireProblemTagScopeAccess(user, input.scope, input.scope.solutionVersionId ? 'view' : 'manage')
  if (!scope.canPropose) contextTagFail(403, 'TAG_PROPOSER_REQUIRED', '仅题解作者、授权贡献者或上下文管理者可以提交候选')
  const hash = requestHash({ operation: 'propose', input })
  return prisma.$transaction(async tx => {
    await lock(tx, scope, input.idempotencyKey)
    const refreshed = await requireProblemTagScopeAccess(user, input.scope, input.scope.solutionVersionId ? 'view' : 'manage')
    if (!refreshed.canPropose) contextTagFail(403, 'TAG_PROPOSER_REQUIRED', '标签候选提交权限已失效')
    const prior = await replay(tx, user, scope, input.idempotencyKey, hash)
    if (prior) return prior
    const tag = await tx.problemTag.findFirst({ where: { id: input.tagId, ...dimensionWhere(scope) } })
    if (!tag) contextTagFail(422, 'TAG_CONTEXT_DIMENSION_INVALID', '标签未启用或不适用于当前上下文')
    validateEvidence(tag.dimension, input)
    await requireRequiredSolution(tx, scope, input.role)
    const existing = await tx.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId: scope.problemId, tagId: tag.id, scopeKey: scope.scopeKey } }, include: { Tag: true } })
    if (existing && (existing.status === 'APPROVED' || existing.proposedBy !== user.userId)) contextTagFail(409, 'TAG_CANDIDATE_LOCKED', '已通过或其他人提交的候选不能覆盖')
    if (existing && (existing.solutionVersionId !== scope.solutionVersionId || existing.problemListEntryId !== scope.problemListEntryId || existing.trainingRoundId !== scope.trainingRoundId))
      contextTagFail(409, 'TAG_REFERENCE_CONFLICT', '候选引用与当前上下文不一致')
    const data = { problemId: scope.problemId, tagId: tag.id, solutionVersionId: scope.solutionVersionId,
      problemListEntryId: scope.problemListEntryId, trainingRoundId: scope.trainingRoundId, scopeKey: scope.scopeKey,
      role: input.role, source: 'MANUAL' as const, evidence: input.evidence as Prisma.InputJsonObject, status: 'PROPOSED' as const,
      taxonomyId: tag.taxonomyId, proposedBy: user.userId, reviewedBy: null, reviewedAt: null }
    if (existing ? input.expectedUpdatedAt !== existing.updatedAt.toISOString() : input.expectedUpdatedAt !== undefined)
      contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '候选已变更，请刷新后使用最新版本修订')
    if (existing) {
      const updated = await tx.problemTagAssignment.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt, status: existing.status, proposedBy: user.userId }, data: { ...data, updatedAt: nextUpdatedAt(existing.updatedAt) } })
      if (updated.count !== 1) contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '候选已变更，请刷新核对')
    }
    const row = existing
      ? await tx.problemTagAssignment.findUniqueOrThrow({ where: { id: existing.id }, include: { Tag: true } })
      : await tx.problemTagAssignment.create({ data, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: row.id, problemId: row.problemId, tagId: row.tagId, taxonomyId: row.taxonomyId,
      solutionVersionId: row.solutionVersionId, problemListEntryId: row.problemListEntryId, trainingRoundId: row.trainingRoundId,
      evaluatorUserId: user.userId, evaluatorRole: scope.canManage ? 'context_manager' : 'contributor', decision: 'RESUBMITTED', checklist: {},
      evidenceSnapshot: { ...input.evidence, contextualRequestHash: hash }, beforeSnapshot: existing ? snapshot(existing) : Prisma.JsonNull,
      afterSnapshot: snapshot(row), reason: existing ? '上下文标签候选重新提交' : '上下文标签候选提交', idempotencyKey: input.idempotencyKey,
    } })
    return row
  })
}
export async function reviewContextualLearningTag(user: JwtPayload, raw: ContextTagReview) {
  const input = ContextTagReviewSchema.parse(raw)
  if (!input.scope.solutionVersionId) contextTagFail(422, 'TEACHING_SETTING_REQUIRED', '学习用途由内容编辑者直接设置，无需审核')
  const scope = await requireProblemTagScopeAccess(user, input.scope, 'manage')
  const hash = requestHash({ operation: 'review', input })
  return prisma.$transaction(async tx => {
    await lock(tx, scope, input.idempotencyKey)
    await requireProblemTagScopeAccess(user, input.scope, 'manage')
    const prior = await replay(tx, user, scope, input.idempotencyKey, hash)
    if (prior) return prior
    const row = await tx.problemTagAssignment.findFirst({ where: { id: input.assignmentId, ...whereScope(scope), Tag: dimensionWhere(scope) }, include: { Tag: true } })
    if (!row) contextTagFail(404, 'TAG_CANDIDATE_NOT_FOUND', '该上下文的标签候选不存在')
    if (row.proposedBy === user.userId) contextTagFail(403, 'TAG_SELF_REVIEW_FORBIDDEN', '不能审核自己提交的标签')
    if (row.status !== 'PROPOSED') contextTagFail(409, 'TAG_CANDIDATE_REVIEWED', '该候选已经审核')
    if (row.updatedAt.toISOString() !== input.expectedUpdatedAt) contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '候选证据已变更，请刷新核对')
    if (row.reviewedAt !== null || row.reviewedBy !== null) contextTagFail(409, 'TAG_CANDIDATE_REQUIRES_RESUBMISSION', '退回候选必须先由作者修订再审核')
    if (input.decision === 'APPROVED') await requireRequiredSolution(tx, scope, row.role)
    const parsedEvidence = ContextTagProposalSchema.shape.evidence.safeParse(row.evidence)
    if (!parsedEvidence.success) contextTagFail(422, 'TAG_EVIDENCE_INVALID', '候选证据格式无效，请先修订候选')
    const evidence = parsedEvidence.data
    validateEvidence(row.Tag.dimension, { ...input, tagId: row.tagId, role: row.role, evidence })
    if (input.decision === 'APPROVED' && Object.values(input.checklist).some(value => !value)) contextTagFail(422, 'TAG_CHECKLIST_FAILED', '全部检查通过后才能采纳')
    if (input.decision === 'APPROVED' && ((row.Tag.dimension === 'P' && input.checklist.patternComplete !== true) ||
      (row.Tag.dimension === 'L' && input.checklist.learningGoalClear !== true)))
      contextTagFail(422, 'TAG_CHECKLIST_FAILED', '请完成该维度的专项审核检查')
    const status = input.decision === 'APPROVED' ? 'APPROVED' : input.decision === 'REJECTED' ? 'REJECTED' : 'PROPOSED'
    const updated = await tx.problemTagAssignment.updateMany({ where: { id: row.id, updatedAt: row.updatedAt, status: 'PROPOSED', reviewedAt: null, reviewedBy: null }, data: { status, reviewedBy: user.userId, reviewedAt: new Date(), updatedAt: nextUpdatedAt(row.updatedAt) } })
    if (updated.count !== 1) contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '候选已变更，请刷新核对')
    const next = await tx.problemTagAssignment.findUniqueOrThrow({ where: { id: row.id }, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: row.id, problemId: row.problemId, tagId: row.tagId, taxonomyId: row.taxonomyId,
      solutionVersionId: row.solutionVersionId, problemListEntryId: row.problemListEntryId, trainingRoundId: row.trainingRoundId,
      evaluatorUserId: user.userId, evaluatorRole: 'context_manager', decision: input.decision, checklist: input.checklist,
      evidenceSnapshot: { ...evidence, contextualRequestHash: hash }, beforeSnapshot: snapshot(row), afterSnapshot: snapshot(next),
      reason: input.reason, idempotencyKey: input.idempotencyKey,
    } })
    return next
  })
}
export async function setContextTeachingTag(user: JwtPayload, raw: TeachingTagSetting) {
  const input = TeachingTagSettingSchema.parse(raw)
  if (input.scope.solutionVersionId) contextTagFail(422, 'TEACHING_CONTEXT_REQUIRED', '教学用途只能绑定题单条目或训练阶段')
  const scope = await requireProblemTagScopeAccess(user, input.scope, 'manage')
  const hash = requestHash({ operation: 'teaching-setting', input })
  return prisma.$transaction(async tx => {
    await lock(tx, scope, input.idempotencyKey)
    await requireProblemTagScopeAccess(user, input.scope, 'manage')
    const prior = await replay(tx, user, scope, input.idempotencyKey, hash)
    if (prior) return prior
    const existing = input.action === 'remove'
      ? await tx.problemTagAssignment.findFirst({ where: { id: input.assignmentId, ...whereScope(scope), Tag: { dimension: 'L' } }, include: { Tag: true } })
      : await tx.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId: scope.problemId, tagId: input.tagId, scopeKey: scope.scopeKey } }, include: { Tag: true } })
    if (input.action === 'remove' && !existing) contextTagFail(404, 'TEACHING_SETTING_NOT_FOUND', '学习用途不存在')
    if (existing ? input.expectedUpdatedAt !== existing.updatedAt.toISOString() : input.expectedUpdatedAt !== undefined)
      contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '学习用途已变更，请刷新后保存')
    const tag = input.action === 'remove' ? existing!.Tag
      : await tx.problemTag.findFirst({ where: { id: input.tagId, ...dimensionWhere(scope) } })
    if (!tag) contextTagFail(422, 'TAG_CONTEXT_DIMENSION_INVALID', '请选择已启用的学习用途')
    if (input.action === 'set') validateEvidence('L', input)
    const data = {
      status: input.action === 'set' ? 'APPROVED' as const : 'REJECTED' as const,
      source: 'TEACHER_SET' as const, proposedBy: user.userId, reviewedBy: null, reviewedAt: null,
      ...(input.action === 'set' ? { role: input.role, evidence: input.evidence as Prisma.InputJsonObject } : {}),
    }
    if (existing) {
      const changed = await tx.problemTagAssignment.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt },
        data: { ...data, updatedAt: nextUpdatedAt(existing.updatedAt) } })
      if (changed.count !== 1) contextTagFail(409, 'TAG_CANDIDATE_CHANGED', '学习用途已被其他人修改，请刷新')
    }
    const row = existing ? await tx.problemTagAssignment.findUniqueOrThrow({ where: { id: existing.id }, include: { Tag: true } })
      : await tx.problemTagAssignment.create({ data: { ...data, problemId: scope.problemId, tagId: tag.id,
        scopeKey: scope.scopeKey, solutionVersionId: null, problemListEntryId: scope.problemListEntryId,
        trainingRoundId: scope.trainingRoundId, role: input.action === 'set' ? input.role : 'PRIMARY',
        evidence: input.action === 'set' ? input.evidence as Prisma.InputJsonObject : {}, taxonomyId: tag.taxonomyId }, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: row.id, problemId: row.problemId, tagId: row.tagId, taxonomyId: row.taxonomyId,
      solutionVersionId: null, problemListEntryId: row.problemListEntryId, trainingRoundId: row.trainingRoundId,
      evaluatorUserId: user.userId, evaluatorRole: 'teaching_editor', decision: input.action === 'set' ? 'SET' : 'REMOVED', checklist: {},
      evidenceSnapshot: { ...(row.evidence as Prisma.InputJsonObject), contextualRequestHash: hash },
      beforeSnapshot: existing ? snapshot(existing) : Prisma.JsonNull, afterSnapshot: snapshot(row),
      reason: input.action === 'set' ? '内容编辑者设置教学用途，非独立审核' : '内容编辑者移除教学用途', idempotencyKey: input.idempotencyKey,
    } })
    return row
  })
}
export async function listContextualLearningTagHistory(user: JwtPayload, input: ProblemTagScope) {
  const scope = await requireProblemTagScopeAccess(user, input, 'manage')
  return prisma.problemTagEvaluationRecord.findMany({ where: {
    problemId: scope.problemId, solutionVersionId: scope.solutionVersionId, problemListEntryId: scope.problemListEntryId, trainingRoundId: scope.trainingRoundId,
    Assignment: { is: { ...whereScope(scope), Tag: dimensionWhere(scope) } },
  }, orderBy: { id: 'desc' }, take: 100 })
}
