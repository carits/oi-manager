import { Prisma, ProblemTagAssignmentRole, ProblemTagAssignmentStatus, ProblemTagDimension, ProblemTagEvaluationDecision, ProblemTagStatus, ProblemTagTaxonomyStatus } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, canViewProblem } from './problem.authorization'
import { requireProblemCapability, ProblemContributorAccessError } from './problem-contributor-access'

export class ProblemTagError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
function fail(statusCode: number, code: string, message: string): never { throw new ProblemTagError(statusCode, code, message) }
function requireGlobalScope(input: { solutionVersionId?: unknown; problemListEntryId?: unknown; trainingRoundId?: unknown }) {
  if (input.solutionVersionId != null || input.problemListEntryId != null || input.trainingRoundId != null) {
    fail(422, 'TAG_CONTEXT_ENDPOINT_REQUIRED', '题解、题单和训练标签请在对应内容页面操作')
  }
}
function platformManager(user: JwtPayload) { return user.accountRole === 'platform_admin' || user.accountRole === 'super_admin' }
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(422, 'TAG_EVIDENCE_INVALID', label + '必须是对象')
  return value as Record<string, unknown>
}
function assignmentSnapshot(a: any) {
  return { id: a.id, problemId: a.problemId, tagId: a.tagId, solutionVersionId: a.solutionVersionId, problemListEntryId: a.problemListEntryId, trainingRoundId: a.trainingRoundId, scopeKey: a.scopeKey, role: a.role, source: a.source, confidence: a.confidence, evidence: a.evidence, status: a.status, taxonomyId: a.taxonomyId, proposedBy: a.proposedBy,
    ...(a.Tag ? { tagDefinition: { code: a.Tag.code, name: a.Tag.name, dimension: a.Tag.dimension,
      definition: a.Tag.definition, inclusionCriteria: a.Tag.inclusionCriteria, exclusionCriteria: a.Tag.exclusionCriteria,
      taxonomyId: a.Tag.taxonomyId } } : {}),
  }
}
function nextRevision(previous: Date) {
  return new Date(Math.max(Date.now(), previous.getTime() + 1))
}
async function activeTaxonomy() {
  const taxonomy = await prisma.problemTagTaxonomy.findFirst({ where: { status: ProblemTagTaxonomyStatus.ACTIVE }, orderBy: { id: 'desc' } })
  if (!taxonomy) fail(409, 'TAG_TAXONOMY_NOT_READY', '当前没有可用的标签体系')
  return taxonomy
}
async function requireProblem(user: JwtPayload, problemId: number, action: 'view' | 'manage') {
  const problem = await prisma.problem.findUnique({ where: { id: problemId }, select: { id: true, status: true, visibility: true, libraryScope: true, personalOwnerUserId: true, transferWriteFence: true, targetPendingTransferId: true, migratedToProblemId: true, organizationId: true, ownerId: true } })
  if (!problem || (action === 'view' && !canViewProblem(user, problem)) || (action === 'manage' && !canModifyProblem(user, problem))) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  return problem
}
const EVIDENCE_DIMENSIONS: ProblemTagDimension[] = [ProblemTagDimension.K, ProblemTagDimension.S, ProblemTagDimension.T, ProblemTagDimension.Q]
function validateContext(input: { tag: { dimension: ProblemTagDimension }, solutionVersionId: number | null, problemListEntryId: string | null, trainingRoundId: number | null, role: ProblemTagAssignmentRole, evidence: Record<string, unknown> }) {
  const contexts = [input.solutionVersionId, input.problemListEntryId, input.trainingRoundId].filter(value => value !== null && value !== undefined)
  if (contexts.length > 1) fail(422, 'TAG_SCOPE_INVALID', '一个标签关联只能属于一个上下文')
  if (input.tag.dimension === ProblemTagDimension.L && (!input.problemListEntryId && !input.trainingRoundId || contexts.length !== 1)) fail(422, 'LEARNING_ROLE_CONTEXT_REQUIRED', 'learning role tag requires a list or training context')
  if (input.tag.dimension === ProblemTagDimension.L && contexts.length !== 1) fail(422, 'LEARNING_ROLE_CONTEXT_REQUIRED', '学习用途标签必须绑定题单或训练上下文')
  if (input.tag.dimension !== ProblemTagDimension.L && input.trainingRoundId !== null) fail(422, 'TAG_SCOPE_INVALID', '非学习用途标签不能绑定训练上下文')
  if (input.role === ProblemTagAssignmentRole.REQUIRED && !input.solutionVersionId) fail(422, 'REQUIRED_TAG_EVIDENCE_REQUIRED', '必需知识标签必须关联题解版本')
  if (input.tag.dimension === ProblemTagDimension.P && ['triggerCondition', 'coreOperation', 'applicabilityBoundary', 'solutionEvidence', 'migrationExample'].some(key => typeof input.evidence[key] !== 'string' || !String(input.evidence[key]).trim())) fail(422, 'PATTERN_EVIDENCE_REQUIRED', '思维模式标签证据不完整')
  if (EVIDENCE_DIMENSIONS.includes(input.tag.dimension) && !input.solutionVersionId && !['statement', 'solution'].some(key => typeof input.evidence[key] === 'string' && String(input.evidence[key]).trim())) fail(422, 'TAG_EVIDENCE_REQUIRED', '该维度标签需要题面或题解证据')
}
async function contributorContext(user: JwtPayload, problemId: number) {
  try { return await requireProblemCapability(user, String(problemId), 'tag.propose') }
  catch (error) { if (error instanceof ProblemContributorAccessError) fail(error.statusCode, error.code, error.message); throw error }
}
function mapAssignment(row: any) {
  return { ...assignmentSnapshot(row), proposedBy: row.proposedBy, reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
    Tag: row.Tag ? { ...row.Tag, createdAt: row.Tag.createdAt.toISOString(), updatedAt: row.Tag.updatedAt.toISOString() } : undefined }
}
async function manager(user: JwtPayload, problemId: number) { await requireProblem(user, problemId, 'manage') }

export async function listProblemTagTaxonomies(user: JwtPayload) {
  return prisma.problemTagTaxonomy.findMany({ where: platformManager(user) ? {} : { status: ProblemTagTaxonomyStatus.ACTIVE }, orderBy: { id: 'desc' } })
}
export async function listProblemTagReviewQueue(user: JwtPayload, query: { page: number, pageSize: number }) {
  if (!platformManager(user)) fail(403, 'TAG_REVIEWER_REQUIRED', '仅标签审核人员可以查看审核队列')
  const where = { status: ProblemTagAssignmentStatus.PROPOSED, reviewedAt: null, solutionVersionId: null, problemListEntryId: null, trainingRoundId: null }
  const [total, rows] = await prisma.$transaction([
    prisma.problemTagAssignment.count({ where }),
    prisma.problemTagAssignment.findMany({ where, include: { Tag: true, Problem: { select: { id: true, title: true, platform: true, problemId: true } }, }, orderBy: { createdAt: 'asc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
  ])
  return { items: rows.map(row => ({ id: row.id, problemId: row.problemId, tagId: row.tagId, status: row.status, role: row.role, source: row.source, evidence: row.evidence, createdAt: row.createdAt, Tag: row.Tag, Problem: row.Problem })), page: query.page, pageSize: query.pageSize, total }
}
export async function listProblemTags(user: JwtPayload, query: { page: number, pageSize: number, q: string, dimension?: ProblemTagDimension, status?: ProblemTagStatus }) {
  const where: Prisma.ProblemTagWhereInput = { status: platformManager(user) ? (query.status || ProblemTagStatus.ACTIVE) : ProblemTagStatus.ACTIVE, ...(!platformManager(user) ? { Taxonomy: { status: 'ACTIVE' } } : {}), ...(query.dimension ? { dimension: query.dimension } : {}), ...(query.q ? { OR: [{ code: { contains: query.q, mode: 'insensitive' } }, { name: { contains: query.q, mode: 'insensitive' } }] } : {}) }
  const [total, items] = await prisma.$transaction([prisma.problemTag.count({ where }), prisma.problemTag.findMany({ where, orderBy: [{ dimension: 'asc' }, { code: 'asc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize })])
  return { items, page: query.page, pageSize: query.pageSize, total }
}
export async function createProblemTag(user: JwtPayload, input: any) {
  if (!platformManager(user)) fail(403, 'TAG_ADMIN_REQUIRED', '仅标签管理员可以维护标签字典')
  const taxonomy = await prisma.problemTagTaxonomy.findUnique({ where: { id: input.taxonomyId } })
  if (!taxonomy || taxonomy.status === ProblemTagTaxonomyStatus.ARCHIVED) fail(404, 'TAG_TAXONOMY_NOT_FOUND', '标签体系不存在')
  const parent = input.parentId ? await prisma.problemTag.findUnique({ where: { id: input.parentId } }) : null
  if (input.parentId && (!parent || parent.taxonomyId !== taxonomy.id || parent.dimension !== input.dimension)) fail(422, 'TAG_PARENT_INVALID', '父标签不存在或维度不一致')
  return prisma.problemTag.create({ data: { taxonomyId: taxonomy.id, code: input.code, dimension: input.dimension, parentId: input.parentId || null, name: input.name, nameEn: input.nameEn || null, definition: input.definition, inclusionCriteria: input.inclusionCriteria, exclusionCriteria: input.exclusionCriteria, confusableWith: input.confusableWith ?? Prisma.JsonNull, examples: input.examples ?? Prisma.JsonNull, createdBy: user.userId, updatedBy: user.userId } })
}
export async function updateProblemTag(user: JwtPayload, tagId: number, input: any) {
  if (!platformManager(user)) fail(403, 'TAG_ADMIN_REQUIRED', '仅标签管理员可以维护标签字典')
  const existing = await prisma.problemTag.findUnique({ where: { id: tagId } })
  if (!existing) fail(404, 'TAG_NOT_FOUND', '标签不存在')
  return prisma.problemTag.update({ where: { id: tagId }, data: { ...input, updatedBy: user.userId } })
}

function tagSnapshot(tag: any) {
  return { id: tag.id, code: tag.code, dimension: tag.dimension, parentId: tag.parentId, name: tag.name, status: tag.status, mergedIntoId: tag.mergedIntoId, taxonomyId: tag.taxonomyId }
}
async function requireTagManager(user: JwtPayload) {
  if (!platformManager(user)) fail(403, 'TAG_ADMIN_REQUIRED', '仅标签管理员可以维护标签字典')
}
export async function deprecateProblemTag(user: JwtPayload, tagId: number, input: { reason: string, idempotencyKey: string }) {
  await requireTagManager(user)
  const tag = await prisma.problemTag.findUnique({ where: { id: tagId } })
  if (!tag) fail(404, 'TAG_NOT_FOUND', '标签不存在')
  const existingEvaluation = await prisma.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (existingEvaluation) {
    if (existingEvaluation.tagId !== tagId || existingEvaluation.decision !== ProblemTagEvaluationDecision.DEPRECATED) fail(409, 'TAG_EVALUATION_IDEMPOTENCY_CONFLICT', '该操作已提交或已失效，请刷新后重试')
    return prisma.problemTag.findUniqueOrThrow({ where: { id: tagId } })
  }
  if (tag.status === ProblemTagStatus.MERGED) fail(409, 'TAG_ALREADY_MERGED', '已合并标签不能废弃')
  if (tag.status === ProblemTagStatus.DEPRECATED) fail(409, 'TAG_ALREADY_DEPRECATED', '标签已经废弃')
  const before = tagSnapshot(tag)
  return prisma.$transaction(async tx => {
    const next = await tx.problemTag.update({ where: { id: tagId }, data: { status: ProblemTagStatus.DEPRECATED, updatedBy: user.userId } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: null, problemId: null, tagId, taxonomyId: tag.taxonomyId, evaluatorUserId: user.userId,
      evaluatorRole: 'tag_admin', decision: ProblemTagEvaluationDecision.DEPRECATED, checklist: {},
      evidenceSnapshot: { reason: input.reason }, beforeSnapshot: before, afterSnapshot: tagSnapshot(next),
      comment: null, reason: input.reason, idempotencyKey: input.idempotencyKey,
    } })
    return next
  })
}
export async function mergeProblemTag(user: JwtPayload, sourceTagId: number, input: { targetTagId: number, reason: string, idempotencyKey: string }) {
  await requireTagManager(user)
  if (sourceTagId === input.targetTagId) fail(422, 'TAG_MERGE_TARGET_INVALID', '不能将标签合并到自身')
  const source = await prisma.problemTag.findUnique({ where: { id: sourceTagId } })
  const target = await prisma.problemTag.findUnique({ where: { id: input.targetTagId } })
  if (!source || !target) fail(404, 'TAG_NOT_FOUND', '标签不存在')
  if (source.taxonomyId !== target.taxonomyId || source.dimension !== target.dimension) fail(422, 'TAG_MERGE_TARGET_INVALID', '合并目标必须属于同一体系和维度')
  if (target.status !== ProblemTagStatus.ACTIVE) fail(409, 'TAG_MERGE_TARGET_INVALID', '合并目标必须是启用标签')
  const existingEvaluation = await prisma.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (existingEvaluation) {
    if (existingEvaluation.tagId !== sourceTagId || existingEvaluation.decision !== ProblemTagEvaluationDecision.MERGED) fail(409, 'TAG_EVALUATION_IDEMPOTENCY_CONFLICT', '该操作已提交或已失效，请刷新后重试')
    return prisma.problemTag.findUniqueOrThrow({ where: { id: sourceTagId } })
  }
  if (source.status === ProblemTagStatus.DEPRECATED) fail(409, 'TAG_ALREADY_DEPRECATED', '已废弃标签不能合并')
  if (source.status === ProblemTagStatus.MERGED && source.mergedIntoId !== target.id) fail(409, 'TAG_ALREADY_MERGED', '标签已经合并到其他目标')
  const before = tagSnapshot(source)
  return prisma.$transaction(async tx => {
    const next = await tx.problemTag.update({ where: { id: sourceTagId }, data: { status: ProblemTagStatus.MERGED, mergedIntoId: target.id, updatedBy: user.userId } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: null, problemId: null, tagId: sourceTagId, taxonomyId: source.taxonomyId, evaluatorUserId: user.userId,
      evaluatorRole: 'tag_admin', decision: ProblemTagEvaluationDecision.MERGED, checklist: {},
      evidenceSnapshot: { targetTagId: target.id, targetCode: target.code }, beforeSnapshot: before, afterSnapshot: tagSnapshot(next),
      comment: null, reason: input.reason, idempotencyKey: input.idempotencyKey,
    } })
    return next
  })
}

export async function listProblemTagsForProblem(user: JwtPayload, problemId: number) {
  const problem = await requireProblem(user, problemId, 'view')
  const managed = canModifyProblem(user, problem)
  const rows = await prisma.problemTagAssignment.findMany({ where: { problemId: problem.id, ...(managed ? {} : { status: ProblemTagAssignmentStatus.APPROVED, Tag: { status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } } }), solutionVersionId: null, problemListEntryId: null, trainingRoundId: null }, include: { Tag: true }, orderBy: [{ Tag: { dimension: 'asc' } }, { Tag: { code: 'asc' } }] })
  const sources = await prisma.problemTagSource.findMany({ where: { problemId: problem.id }, orderBy: { importedAt: 'desc' } })
  let canPropose = managed
  if (!canPropose) {
    try { await requireProblemCapability(user, String(problemId), 'tag.propose'); canPropose = true }
    catch (error) { if (!(error instanceof ProblemContributorAccessError)) throw error }
  }
  const myProposals = canPropose ? await prisma.problemTagAssignment.findMany({
    where: { problemId, proposedBy: user.userId, status: { not: 'APPROVED' }, solutionVersionId: null, problemListEntryId: null, trainingRoundId: null },
    include: { Tag: true }, orderBy: { createdAt: 'desc' },
  }) : []
  return { assignments: rows.map(mapAssignment), sources, canPropose, canAutoGenerate: managed && platformManager(user) && problem.status === 'published' && problem.libraryScope === 'platform', myProposals: myProposals.map(mapAssignment) }
}
async function checkReference(problemId: number, solutionVersionId: number | null, problemListEntryId: string | null, trainingRoundId: number | null) {
  if (solutionVersionId) {
    const version = await prisma.problemSolutionVersion.findFirst({ where: { id: solutionVersionId, Solution: { problemId } }, select: { id: true } })
    if (!version) fail(422, 'TAG_REFERENCE_INVALID', '题解版本不属于该题目')
  }
  if (problemListEntryId) {
    const entry = await prisma.problemListEntry.findFirst({ where: { id: problemListEntryId, problemId }, select: { id: true } })
    if (!entry) fail(422, 'TAG_REFERENCE_INVALID', '题单条目不属于该题目')
  }
  if (trainingRoundId) {
    const round = await prisma.trainingSessionRound.findFirst({ where: { id: trainingRoundId, Assignments: { some: { SessionProblem: { problemId } } } }, select: { id: true } })
    if (!round) fail(422, 'TAG_REFERENCE_INVALID', '训练阶段不包含该题目')
  }
}
export async function proposeProblemTag(user: JwtPayload, problemId: number, input: any) {
  requireGlobalScope(input)
  const access = await contributorContext(user, problemId)
  const taxonomy = await activeTaxonomy()
  const tag = await prisma.problemTag.findUnique({ where: { id: input.tagId } })
  if (!tag || tag.taxonomyId !== taxonomy.id || tag.status !== ProblemTagStatus.ACTIVE) fail(404, 'TAG_NOT_FOUND', '标签不存在')
  const solutionVersionId = input.solutionVersionId || null
  const problemListEntryId = input.problemListEntryId || null
  const trainingRoundId = input.trainingRoundId || null
  await checkReference(problemId, solutionVersionId, problemListEntryId, trainingRoundId)
  const evidenceObject = object(input.evidence, '证据')
  const evidence = evidenceObject as Prisma.InputJsonValue
  validateContext({ tag, solutionVersionId, problemListEntryId, trainingRoundId, role: input.role, evidence: evidenceObject })
  const scopeKey = solutionVersionId ? 'solution:' + solutionVersionId : problemListEntryId ? 'list:' + problemListEntryId : trainingRoundId ? 'training:' + trainingRoundId : 'problem'
  const existing = await prisma.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId, tagId: tag.id, scopeKey } }, include: { Tag: true } })
  if (!existing) {
    return prisma.$transaction(async tx => {
      const created = await tx.problemTagAssignment.create({ data: { problemId, tagId: tag.id, solutionVersionId, problemListEntryId, trainingRoundId, scopeKey, role: input.role, source: input.source, confidence: input.confidence ?? null, evidence, status: ProblemTagAssignmentStatus.PROPOSED, taxonomyId: taxonomy.id, proposedBy: user.userId }, include: { Tag: true } })
      await tx.problemTagEvaluationRecord.create({ data: {
        assignmentId: created.id, problemId, tagId: tag.id, solutionVersionId, problemListEntryId, trainingRoundId,
        taxonomyId: taxonomy.id, evaluatorUserId: user.userId, evaluatorRole: 'contributor', decision: 'RESUBMITTED',
        checklist: {}, evidenceSnapshot: evidence, beforeSnapshot: Prisma.JsonNull,
        afterSnapshot: assignmentSnapshot(created) as Prisma.InputJsonValue, reason: '提交标签候选',
        idempotencyKey: input.idempotencyKey || 'tag-proposal:' + created.id,
      } })
      return created
    }).then(mapAssignment)
  }
  if (existing.proposedBy !== user.userId && !access.manager) fail(403, 'TAG_ASSIGNMENT_OWNER_REQUIRED', '只能修订自己提交的标签候选')
  const before = assignmentSnapshot(existing)
  const idempotencyKey = input.idempotencyKey || 'tag-resubmit:' + existing.id + ':' + existing.updatedAt.toISOString()
  const prior = await prisma.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey } })
  if (prior) {
    if (prior.assignmentId !== existing.id || prior.evaluatorUserId !== user.userId) fail(409, 'TAG_IDEMPOTENCY_CONFLICT', '此请求标识已用于其他操作')
    return mapAssignment(await prisma.problemTagAssignment.findUniqueOrThrow({ where: { id: existing.id }, include: { Tag: true } }))
  }
  if (existing.status === ProblemTagAssignmentStatus.APPROVED) fail(409, 'TAG_ASSIGNMENT_LOCKED', '已审核标签不能直接重新提交')
  if (input.expectedUpdatedAt !== existing.updatedAt.toISOString()) fail(409, 'TAG_STALE_REVISION', '候选已变更，请刷新后核对再修订')
  return prisma.$transaction(async tx => {
    const next = await tx.problemTagAssignment.update({ where: { id: existing.id, updatedAt: existing.updatedAt, status: existing.status }, data: { role: input.role, source: input.source, confidence: input.confidence ?? null, evidence, status: ProblemTagAssignmentStatus.PROPOSED, reviewedBy: null, reviewedAt: null, updatedAt: nextRevision(existing.updatedAt) }, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: { assignmentId: existing.id, problemId, tagId: tag.id, solutionVersionId: existing.solutionVersionId, problemListEntryId: existing.problemListEntryId, trainingRoundId: existing.trainingRoundId, taxonomyId: existing.taxonomyId, evaluatorUserId: user.userId, evaluatorRole: 'contributor', decision: ProblemTagEvaluationDecision.RESUBMITTED, checklist: {}, evidenceSnapshot: evidence, beforeSnapshot: before as Prisma.InputJsonValue, afterSnapshot: assignmentSnapshot(next) as Prisma.InputJsonValue, comment: null, reason: '标签候选重新提交', idempotencyKey } })
    return next
  }).then(mapAssignment)
}
export async function updateProblemTagAssignment(user: JwtPayload, problemId: number, assignmentId: number, input: any) {
  await contributorContext(user, problemId)
  const existing = await prisma.problemTagAssignment.findFirst({ where: { id: assignmentId, problemId }, include: { Tag: true } })
  if (!existing) fail(404, 'TAG_ASSIGNMENT_NOT_FOUND', '标签关联不存在')
  requireGlobalScope(existing)
  if (input.expectedUpdatedAt !== existing.updatedAt.toISOString()) fail(409, 'TAG_STALE_REVISION', '候选已变更，请刷新后核对再修订')
  const problem = await requireProblem(user, problemId, 'view')
  if (existing.proposedBy !== user.userId && !canModifyProblem(user, problem)) fail(403, 'TAG_ASSIGNMENT_OWNER_REQUIRED', '只能修改自己提交的标签候选')
  if (existing.status === ProblemTagAssignmentStatus.APPROVED) fail(409, 'TAG_ASSIGNMENT_LOCKED', '已审核标签不能直接修改')
  const evidenceObject = input.evidence === undefined ? object(existing.evidence, 'evidence') : object(input.evidence, 'evidence')
  const solutionVersionId = input.solutionVersionId === undefined ? existing.solutionVersionId : input.solutionVersionId
  const problemListEntryId = input.problemListEntryId === undefined ? existing.problemListEntryId : input.problemListEntryId
  const trainingRoundId = input.trainingRoundId === undefined ? existing.trainingRoundId : input.trainingRoundId
  if (solutionVersionId !== existing.solutionVersionId || problemListEntryId !== existing.problemListEntryId || trainingRoundId !== existing.trainingRoundId || input.tagId && input.tagId !== existing.tagId) fail(422, 'TAG_SCOPE_IMMUTABLE', '修订不能更换标签或作用范围，请另行提交候选')
  const evidence = evidenceObject as Prisma.InputJsonValue
  validateContext({ tag: existing.Tag, solutionVersionId, problemListEntryId, trainingRoundId, role: input.role || existing.role, evidence: evidenceObject })
  return prisma.$transaction(async tx => {
    const next = await tx.problemTagAssignment.update({ where: { id: existing.id, updatedAt: existing.updatedAt, status: existing.status }, data: { role: input.role || existing.role, confidence: input.confidence === undefined ? existing.confidence : input.confidence, evidence, source: input.source || existing.source, status: 'PROPOSED', reviewedAt: null, reviewedBy: null, updatedAt: nextRevision(existing.updatedAt) }, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: {
      assignmentId: existing.id, problemId, tagId: existing.tagId, solutionVersionId, problemListEntryId, trainingRoundId,
      taxonomyId: existing.taxonomyId, evaluatorUserId: user.userId, evaluatorRole: 'contributor', decision: 'RESUBMITTED', checklist: {}, evidenceSnapshot: evidence,
      beforeSnapshot: assignmentSnapshot(existing) as Prisma.InputJsonValue, afterSnapshot: assignmentSnapshot(next) as Prisma.InputJsonValue,
      reason: '修订标签候选证据', idempotencyKey: 'tag-revision:' + existing.id + ':' + existing.updatedAt.toISOString(),
    } })
    return next
  }).then(mapAssignment)
}
export async function evaluateProblemTag(user: JwtPayload, problemId: number, assignmentId: number, input: any) {
  await manager(user, problemId)
  const assignment = await prisma.problemTagAssignment.findFirst({ where: { id: assignmentId, problemId }, include: { Tag: true } })
  if (!assignment) fail(404, 'TAG_ASSIGNMENT_NOT_FOUND', '标签关联不存在')
  requireGlobalScope(assignment)
  if (assignment.proposedBy === user.userId) fail(403, 'TAG_SELF_REVIEW_FORBIDDEN', '不能审核自己提交的标签')
  const checklistObject = object(input.checklist, '审核检查项')
  const checklist = checklistObject as Prisma.InputJsonValue
  const required = ['dimensionCorrect', 'definitionMatches', 'evidenceSufficient', 'noDuplicate', 'noDifficultyLeak', 'notAlternativeRequired']
  if (assignment.Tag.dimension === 'P') required.push('patternComplete')
  if (assignment.Tag.dimension === 'L') required.push('learningGoalClear')
  if (required.some(key => typeof checklistObject[key] !== 'boolean')) fail(422, 'TAG_CHECKLIST_INCOMPLETE', '审核检查项未填写完整')
  if (input.decision === 'APPROVED' && required.some(key => checklistObject[key] !== true)) fail(422, 'TAG_CHECKLIST_FAILED', '存在未通过的检查项，不能批准标签')
  if (input.decision !== 'APPROVED' && !input.reason?.trim()) fail(422, 'TAG_REVIEW_REASON_REQUIRED', '退回或拒绝必须填写原因')
  validateContext({ tag: assignment.Tag, solutionVersionId: assignment.solutionVersionId, problemListEntryId: assignment.problemListEntryId, trainingRoundId: assignment.trainingRoundId, role: assignment.role, evidence: object(assignment.evidence, '证据') })
  const assignmentEvidence = object(assignment.evidence, 'evidence')
  if (assignment.Tag.dimension === ProblemTagDimension.P && ['triggerCondition', 'coreOperation', 'applicabilityBoundary', 'solutionEvidence', 'migrationExample'].some(key => typeof assignmentEvidence[key] !== 'string' || !String(assignmentEvidence[key]).trim())) fail(422, 'PATTERN_EVIDENCE_REQUIRED', '思维模式标签证据不完整')
  if (assignment.role === ProblemTagAssignmentRole.REQUIRED && !assignment.solutionVersionId) fail(422, 'REQUIRED_TAG_EVIDENCE_REQUIRED', '必需知识标签必须关联题解版本')
  if (input.decision === 'APPROVED' && assignment.role === 'REQUIRED') {
    const version = await prisma.problemSolutionVersion.findFirst({
      where: { id: assignment.solutionVersionId!, status: 'PUBLISHED', Solution: { problemId, status: 'PUBLISHED', OR: [{ primary: true }, { recommended: true }] } },
      select: { id: true },
    })
    if (!version) fail(422, 'REQUIRED_TAG_EVIDENCE_REQUIRED', '必需知识必须关联已发布的标准或推荐代表题解')
  }
  const decision = input.decision as ProblemTagEvaluationDecision
  if (decision === ProblemTagEvaluationDecision.MERGED) fail(422, 'TAG_MERGE_REQUIRED', 'use tag merge operation for merged decisions')
  const existingEvaluation = await prisma.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
  if (existingEvaluation) {
    if (existingEvaluation.assignmentId !== assignment.id || existingEvaluation.evaluatorUserId !== user.userId || existingEvaluation.decision !== decision) fail(409, 'TAG_EVALUATION_IDEMPOTENCY_CONFLICT', '此请求标识已用于其他评价')
    return mapAssignment(await prisma.problemTagAssignment.findUniqueOrThrow({ where: { id: assignment.id }, include: { Tag: true } }))
  }
  const nextStatus = decision === ProblemTagEvaluationDecision.APPROVED ? ProblemTagAssignmentStatus.APPROVED : decision === ProblemTagEvaluationDecision.REQUEST_CHANGES ? ProblemTagAssignmentStatus.PROPOSED : ProblemTagAssignmentStatus.REJECTED
  const before = assignmentSnapshot(assignment)
  if (assignment.status !== 'PROPOSED') fail(409, 'TAG_ASSIGNMENT_REVIEWED', '该候选已处理，请刷新后核对')
  if (assignment.reviewedAt !== null) fail(409, 'TAG_REVISION_REQUIRED', '候选已退回，请等待贡献者修订后重新审核')
  if (input.expectedUpdatedAt !== assignment.updatedAt.toISOString()) fail(409, 'TAG_STALE_REVIEW', '候选已更新，请刷新后重新审核')
  const next = await prisma.$transaction(async tx => {
    const updated = await tx.problemTagAssignment.update({ where: { id: assignment.id, status: 'PROPOSED', updatedAt: assignment.updatedAt }, data: { status: nextStatus, reviewedBy: user.userId, reviewedAt: new Date(), updatedAt: nextRevision(assignment.updatedAt) }, include: { Tag: true } })
    await tx.problemTagEvaluationRecord.create({ data: { assignmentId: assignment.id, problemId, tagId: assignment.tagId, solutionVersionId: assignment.solutionVersionId, problemListEntryId: assignment.problemListEntryId, trainingRoundId: assignment.trainingRoundId, taxonomyId: assignment.taxonomyId, evaluatorUserId: user.userId, evaluatorRole: 'problem_manager', decision, checklist, evidenceSnapshot: assignment.evidence as Prisma.InputJsonValue, beforeSnapshot: before as Prisma.InputJsonValue, afterSnapshot: { ...before, status: nextStatus } as Prisma.InputJsonValue, comment: input.comment || null, reason: input.reason || null, idempotencyKey: input.idempotencyKey } })
    return updated
  })
  return mapAssignment(next)
}
export async function listProblemTagEvaluations(user: JwtPayload, problemId: number) {
  await manager(user, problemId)
  const rows = await prisma.problemTagEvaluationRecord.findMany({
    where: { problemId, solutionVersionId: null, problemListEntryId: null, trainingRoundId: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { Evaluator: { select: { username: true } }, Tag: { select: { name: true, dimension: true } }, Taxonomy: { select: { version: true } } },
  })
  return rows.map(row => ({ ...row, evaluator: row.Evaluator, tag: row.Tag, taxonomyVersion: row.Taxonomy.version }))
}
