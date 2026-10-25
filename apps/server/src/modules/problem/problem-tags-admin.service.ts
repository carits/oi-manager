import { createHash } from 'node:crypto'
import { Prisma, type ProblemTag } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { TagAdminDefinitionSchema, TagAdminTaxonomyHistorySchema, TagAdminLegacyImportResultSchema, type TagAdminLegacyImport, type TagAdminLegacyImportResult, type TagAdminCommand, type TagAdminTagCreate, type TagAdminTagUpdate, type TagAdminTaxonomyCreate, type TagAdminTaxonomyUpdate, type TagAdminPrerequisitesInput } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import { adminFail, assertAcyclic, assertRelationScope, checkAdminVersion, requireTagAdministrator } from './problem-tags-admin.policy'

type Tx = Prisma.TransactionClient
type TagMutation =
  | { action: 'create', input: TagAdminTagCreate }
  | { action: 'update', input: TagAdminTagUpdate }
  | { action: 'activate' | 'deprecate', input: TagAdminCommand }
  | { action: 'merge', input: TagAdminCommand & { targetTagId: number } }
  | { action: 'prerequisites', input: TagAdminPrerequisitesInput }
type TaxonomyMutation =
  | { action: 'create', input: TagAdminTaxonomyCreate }
  | { action: 'update', input: TagAdminTaxonomyUpdate }
  | { action: 'publish' | 'archive', input: TagAdminCommand }
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const nextTimestamp = (previous: Date) => new Date(Math.max(Date.now(), previous.getTime() + 1))
function fingerprint(user: JwtPayload, id: number | null, command: TagMutation | TaxonomyMutation, kind: string) {
  return createHash('sha256').update(JSON.stringify({ actor: user.userId, kind, id, command })).digest('hex')
}
async function transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        // 同一体系内的图变更和发布串行化；Serializable 同时防止校验后的幻读。
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(741092, 1)`
        return work(tx)
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034' && attempt < 2) continue
        if (error.code === 'P2025') adminFail(409, 'TAG_ADMIN_STALE', '内容已发生变化，请重新打开后再修改')
        if (error.code === 'P2002') adminFail(409, 'TAG_ADMIN_DUPLICATE', '版本、标签编码或请求标识已存在，请检查后重试')
        if (error.code === 'P2034') adminFail(409, 'TAG_ADMIN_CONCURRENT', '其他管理者正在修改，请刷新后重试')
      }
      throw error
    }
  }
}
async function taxonomy(tx: Tx, id: number) {
  const row = await tx.problemTagTaxonomy.findUnique({ where: { id } })
  if (!row) adminFail(404, 'TAG_ADMIN_TAXONOMY_NOT_FOUND', '标签体系不存在')
  return row
}
async function editableTaxonomy(tx: Tx, id: number) {
  const row = await taxonomy(tx, id)
  if (row.status === 'ARCHIVED') adminFail(409, 'TAG_ADMIN_ARCHIVED', '已归档体系不可修改')
  return row
}
async function tag(tx: Tx, id: number) {
  const row = await tx.problemTag.findUnique({ where: { id } })
  if (!row) adminFail(404, 'TAG_ADMIN_TAG_NOT_FOUND', '标签不存在')
  return row
}
async function prerequisites(tx: Tx, row: ProblemTag) {
  const items = await tx.problemTagPrerequisite.findMany({
    where: { tagId: row.id, taxonomyId: row.taxonomyId }, orderBy: { prerequisiteTagId: 'asc' },
    select: { prerequisiteTagId: true, relationType: true, evidence: true, PrerequisiteTag: { select: { name: true } } },
  })
  return { tag: row, items: items.map(({ PrerequisiteTag, ...item }) => ({ ...item, prerequisiteName: PrerequisiteTag.name })) }
}
function taxonomyHistory(snapshot: unknown) {
  const stored = object(snapshot).adminHistory
  if (stored === undefined) return []
  const parsed = TagAdminTaxonomyHistorySchema.safeParse(stored)
  if (!parsed.success) adminFail(409, 'TAG_ADMIN_HISTORY_INVALID', '体系历史暂不可读取，请联系维护人员')
  return parsed.data
}

export async function listAdminTaxonomies(user: JwtPayload) {
  requireTagAdministrator(user)
  return prisma.problemTagTaxonomy.findMany({ orderBy: { id: 'desc' } })
}
export async function mutateAdminTaxonomy(user: JwtPayload, id: number | null, command: TaxonomyMutation) {
  requireTagAdministrator(user)
  const hash = fingerprint(user, id, command, 'taxonomy')
  return transaction(async tx => {
    const priorRow = await tx.problemTagTaxonomy.findFirst({ where: { definitionSnapshot: { path: ['adminHistory'], array_contains: [{ idempotencyKey: command.input.idempotencyKey }] } } })
    if (priorRow) {
      const prior = taxonomyHistory(priorRow.definitionSnapshot).find(item => item.idempotencyKey === command.input.idempotencyKey)!
      if (prior.fingerprint !== hash) adminFail(409, 'TAG_ADMIN_IDEMPOTENCY_CONFLICT', '请求标识已用于其他变更')
      return prior.after
    }
    const before = command.action === 'create' ? null : await taxonomy(tx, id!)
    if (before) {
      checkAdminVersion(before.updatedAt, (command.input as TagAdminCommand).expectedUpdatedAt)
      if (before.status === 'ARCHIVED') adminFail(409, 'TAG_ADMIN_ARCHIVED', '已归档体系不可修改')
    }
    let definition = before ? object(before.definitionSnapshot) : {}
    if (command.action === 'create' || command.action === 'update') definition = { ...definition, ...command.input.definitionSnapshot }
    let status = before?.status || 'DRAFT'
    let publishedAt = before?.publishedAt || null
    if (command.action === 'publish') {
      if (before!.status !== 'DRAFT') adminFail(409, 'TAG_ADMIN_STATE', '仅草稿体系可以发布')
      const parsed = TagAdminDefinitionSchema.safeParse({ title: definition.title, description: definition.description, dimensions: definition.dimensions })
      if (!parsed.success || parsed.data.dimensions.length !== 6) adminFail(422, 'TAG_ADMIN_DIMENSIONS_REQUIRED', '发布前需完整填写六个维度的定义')
      if (await tx.problemTagTaxonomy.count({ where: { status: 'ACTIVE', id: { not: id! } } })) adminFail(409, 'TAG_ADMIN_ACTIVE_EXISTS', '请先归档当前启用体系，再发布新体系')
      if (!await tx.problemTag.count({ where: { taxonomyId: id!, status: 'ACTIVE' } })) adminFail(422, 'TAG_ADMIN_EMPTY', '发布前至少需要一个已启用标签')
      status = 'ACTIVE'; publishedAt = new Date()
    }
    if (command.action === 'archive') status = 'ARCHIVED'
    if (status === 'ACTIVE' && (!Array.isArray(definition.dimensions) || definition.dimensions.length !== 6)) adminFail(422, 'TAG_ADMIN_DIMENSIONS_REQUIRED', '启用体系必须保留六个维度定义')
    const actor = await tx.user.findUniqueOrThrow({ where: { id: user.userId }, select: { username: true } })
    const previousHistory = before ? taxonomyHistory(before.definitionSnapshot) : []
    const withoutHistory = { ...definition }; delete withoutHistory.adminHistory
    const beforeSummary = before ? { ...before, definitionSnapshot: { ...object(before.definitionSnapshot), adminHistory: undefined } } : null
    const data = { definitionSnapshot: json(withoutHistory), status, publishedAt, updatedBy: user.userId, ...(before ? { updatedAt: nextTimestamp(before.updatedAt) } : {}) }
    const next = command.action === 'create'
      ? await tx.problemTagTaxonomy.create({ data: { ...data, status: 'DRAFT', version: command.input.version, createdBy: user.userId } })
      : await tx.problemTagTaxonomy.update({ where: { id: id!, updatedAt: before!.updatedAt }, data })
    const after = { ...next, definitionSnapshot: withoutHistory }
    const entry = { objectType: 'taxonomy', action: command.action, actorId: user.userId, actorName: actor.username, createdAt: new Date().toISOString(), reason: command.input.reason, idempotencyKey: command.input.idempotencyKey, fingerprint: hash, before: beforeSummary, after }
    await tx.problemTagTaxonomy.update({ where: { id: next.id, updatedAt: next.updatedAt }, data: { definitionSnapshot: json({ ...withoutHistory, adminHistory: [...previousHistory, entry] }), updatedAt: next.updatedAt } })
    return after
  })
}
export async function listAdminTags(user: JwtPayload, query: { taxonomyId: number, page: number, pageSize: number, q: string, dimension?: ProblemTag['dimension'], status?: ProblemTag['status'] }) {
  requireTagAdministrator(user)
  const where: Prisma.ProblemTagWhereInput = { taxonomyId: query.taxonomyId, ...(query.dimension ? { dimension: query.dimension } : {}), ...(query.status ? { status: query.status } : {}), ...(query.q ? { OR: [{ name: { contains: query.q, mode: 'insensitive' } }, { code: { contains: query.q, mode: 'insensitive' } }] } : {}) }
  const [total, items] = await prisma.$transaction([prisma.problemTag.count({ where }), prisma.problemTag.findMany({ where, orderBy: [{ dimension: 'asc' }, { code: 'asc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize })])
  return { items, total, page: query.page, pageSize: query.pageSize }
}
export async function getAdminTag(user: JwtPayload, id: number) {
  requireTagAdministrator(user)
  return tag(prisma, id)
}
export async function getAdminPrerequisites(user: JwtPayload, id: number) {
  requireTagAdministrator(user)
  const row = await tag(prisma, id)
  if (row.dimension !== 'K') adminFail(422, 'TAG_ADMIN_K_ONLY', '仅知识点标签支持前置依赖')
  return prerequisites(prisma, row)
}
async function validateParent(tx: Tx, row: { id?: number, taxonomyId: number, dimension: string, parentId: number | null }) {
  const rows = await tx.problemTag.findMany({ where: { taxonomyId: row.taxonomyId } })
  if (row.parentId) {
    assertRelationScope(row, rows.find(item => item.id === row.parentId))
    if ('status' in row && row.status === 'ACTIVE' && rows.find(item => item.id === row.parentId)?.status !== 'ACTIVE') adminFail(409, 'TAG_ADMIN_PARENT_INACTIVE', '已启用标签的父标签必须已启用')
  }
  assertAcyclic([...rows.filter(item => item.id !== row.id && item.parentId !== null).map(item => ({ from: item.id, to: item.parentId! })), ...(row.id && row.parentId ? [{ from: row.id, to: row.parentId }] : [])])
  const children = rows.filter(item => item.parentId === row.id)
  if (children.some(item => item.dimension !== row.dimension)) adminFail(422, 'TAG_ADMIN_CHILD_DIMENSION', '子标签维度不一致，不能更改维度')
}
async function auditSnapshot(tx: Tx, value: unknown): Promise<Prisma.InputJsonValue> {
  const outer = object(value)
  const source = object(outer.tag || outer)
  const ids = [source.parentId, source.mergedIntoId].filter((item): item is number => typeof item === 'number')
  const names = ids.length ? await tx.problemTag.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []
  const fields = { ...source, parentName: names.find(item => item.id === source.parentId)?.name || null, mergedIntoName: names.find(item => item.id === source.mergedIntoId)?.name || null }
  if (Array.isArray(outer.items)) {
    const items = outer.items.map(object)
    const prerequisites = await tx.problemTag.findMany({ where: { id: { in: items.map(item => Number(item.prerequisiteTagId)) } }, select: { id: true, name: true } })
    return json({ ...outer, objectType: 'tag_definition', tag: fields, items: items.map(item => ({ ...item, prerequisiteName: prerequisites.find(row => row.id === item.prerequisiteTagId)?.name || '前置知识' })) })
  }
  return json({ ...fields, objectType: 'tag_definition' })
}
export async function mutateAdminTag(user: JwtPayload, id: number | null, command: TagMutation) {
  requireTagAdministrator(user)
  const hash = fingerprint(user, id, command, 'tag_definition')
  return transaction(async tx => {
    const key = 'tag-definition:' + command.input.idempotencyKey
    const prior = await tx.problemTagEvaluationRecord.findUnique({ where: { idempotencyKey: key } })
    if (prior) {
      if (object(prior.evidenceSnapshot).fingerprint !== hash) adminFail(409, 'TAG_ADMIN_IDEMPOTENCY_CONFLICT', '请求标识已用于其他变更')
      return prior.afterSnapshot
    }
    const before = command.action === 'create' ? null : await tag(tx, id!)
    await editableTaxonomy(tx, command.action === 'create' ? command.input.taxonomyId : before!.taxonomyId)
    if (before) {
      checkAdminVersion(before.updatedAt, (command.input as TagAdminCommand).expectedUpdatedAt)
      if (before.status === 'MERGED') adminFail(409, 'TAG_ADMIN_MERGED', '已合并标签不可修改')
    }
    let next: ProblemTag
    let beforeSnapshot: unknown = before
    if (before) beforeSnapshot = await auditSnapshot(tx, before)
    let afterSnapshot: unknown
    if (command.action === 'create') {
      const { reason: _reason, idempotencyKey: _key, ...fields } = command.input
      await validateParent(tx, fields)
      next = await tx.problemTag.create({ data: { ...fields, status: 'DRAFT', createdBy: user.userId, updatedBy: user.userId } })
    } else if (command.action === 'update') {
      const { reason: _reason, idempotencyKey: _key, expectedUpdatedAt: _expected, ...fields } = command.input
      if (fields.dimension !== before!.dimension) {
        const references = await tx.problemTagAssignment.count({ where: { tagId: id! } }) + await tx.problemTagPrerequisite.count({ where: { OR: [{ tagId: id! }, { prerequisiteTagId: id! }] } }) + await tx.problemTag.count({ where: { mergedIntoId: id! } })
        if (references || before!.status !== 'DRAFT') adminFail(409, 'TAG_ADMIN_DIMENSION_LOCKED', '已启用或已引用标签不能更改维度')
      }
      await validateParent(tx, { ...before!, ...fields })
      next = await tx.problemTag.update({ where: { id: id!, updatedAt: before!.updatedAt }, data: { ...fields, updatedBy: user.userId, updatedAt: nextTimestamp(before!.updatedAt) } })
    } else if (command.action === 'prerequisites') {
      if (before!.dimension !== 'K') adminFail(422, 'TAG_ADMIN_K_ONLY', '仅知识点标签支持前置依赖')
      if (new Set(command.input.items.map(item => item.prerequisiteTagId)).size !== command.input.items.length) adminFail(422, 'TAG_ADMIN_DUPLICATE_EDGE', '前置知识不能重复')
      const tags = await tx.problemTag.findMany({ where: { taxonomyId: before!.taxonomyId } })
      for (const item of command.input.items) {
        assertRelationScope(before!, tags.find(row => row.id === item.prerequisiteTagId))
        if (before!.status === 'ACTIVE' && tags.find(row => row.id === item.prerequisiteTagId)?.status !== 'ACTIVE') adminFail(409, 'TAG_ADMIN_PREREQUISITE_INACTIVE', '已启用标签的前置知识必须已启用')
      }
      const edges = await tx.problemTagPrerequisite.findMany({ where: { taxonomyId: before!.taxonomyId, tagId: { not: id! } } })
      assertAcyclic([...edges.map(item => ({ from: item.tagId, to: item.prerequisiteTagId })), ...command.input.items.map(item => ({ from: id!, to: item.prerequisiteTagId }))])
      beforeSnapshot = await auditSnapshot(tx, await prerequisites(tx, before!))
      await tx.problemTagPrerequisite.deleteMany({ where: { tagId: id!, taxonomyId: before!.taxonomyId } })
      if (command.input.items.length) await tx.problemTagPrerequisite.createMany({ data: command.input.items.map(item => ({ ...item, tagId: id!, taxonomyId: before!.taxonomyId, createdBy: user.userId, evidence: { statement: item.evidence } })) })
      next = await tx.problemTag.update({ where: { id: id!, updatedAt: before!.updatedAt }, data: { updatedBy: user.userId, updatedAt: nextTimestamp(before!.updatedAt) } })
      afterSnapshot = await prerequisites(tx, next)
    } else {
      if (command.action === 'activate') {
        if (!['DRAFT', 'DEPRECATED'].includes(before!.status)) adminFail(409, 'TAG_ADMIN_STATE', '仅草稿或已废弃标签可以启用')
        await validateParent(tx, before!)
        if (before!.parentId && (await tag(tx, before!.parentId)).status !== 'ACTIVE') adminFail(409, 'TAG_ADMIN_PARENT_INACTIVE', '请先启用父标签')
        const edges = await tx.problemTagPrerequisite.findMany({ where: { tagId: id! }, include: { PrerequisiteTag: true } })
        if (edges.some(item => item.PrerequisiteTag.status !== 'ACTIVE')) adminFail(409, 'TAG_ADMIN_PREREQUISITE_INACTIVE', '请先启用前置知识')
      } else {
        const children = await tx.problemTag.count({ where: { parentId: id!, status: { in: ['DRAFT', 'ACTIVE'] } } })
        const dependents = await tx.problemTagPrerequisite.count({ where: { prerequisiteTagId: id!, Tag: { status: { in: ['DRAFT', 'ACTIVE'] } } } })
        const mergedSources = await tx.problemTag.count({ where: { mergedIntoId: id! } })
        if (children || dependents || mergedSources) adminFail(409, 'TAG_ADMIN_REFERENCED', '请先调整子标签、前置依赖或合并来源，再停用此标签')
        if (command.action === 'deprecate' && before!.status === 'DEPRECATED') adminFail(409, 'TAG_ADMIN_STATE', '标签已经废弃')
      }
      let targetId: number | null = null
      if (command.action === 'merge') {
        const target = await tag(tx, command.input.targetTagId)
        assertRelationScope(before!, target)
        if (target.id === id || target.status !== 'ACTIVE') adminFail(422, 'TAG_ADMIN_MERGE_TARGET', '合并目标必须是其他已启用标签')
        targetId = target.id
      }
      next = await tx.problemTag.update({ where: { id: id!, updatedAt: before!.updatedAt }, data: { status: command.action === 'activate' ? 'ACTIVE' : command.action === 'merge' ? 'MERGED' : 'DEPRECATED', mergedIntoId: targetId, updatedBy: user.userId, updatedAt: nextTimestamp(before!.updatedAt) } })
    }
    afterSnapshot ??= next
    // 字典启用不是题目人工审核；对象类型和操作明确保留在快照中，关联/题目字段保持为空。
    await tx.problemTagEvaluationRecord.create({ data: {
      tagId: next.id, taxonomyId: next.taxonomyId, evaluatorUserId: user.userId, evaluatorRole: user.accountRole,
      decision: command.action === 'merge' ? 'MERGED' : command.action === 'deprecate' ? 'DEPRECATED' : 'RESUBMITTED',
      checklist: { objectType: 'tag_definition' }, evidenceSnapshot: { objectType: 'tag_definition', action: command.action, fingerprint: hash },
      beforeSnapshot: beforeSnapshot === null ? Prisma.JsonNull : json(beforeSnapshot), afterSnapshot: await auditSnapshot(tx, afterSnapshot), reason: command.input.reason, idempotencyKey: key,
    } })
    return afterSnapshot
  })
}
export async function listAdminHistory(user: JwtPayload, query: { taxonomyId: number, tagId?: number, page: number, pageSize: number }) {
  requireTagAdministrator(user)
  const row = await taxonomy(prisma, query.taxonomyId)
  const where: Prisma.ProblemTagEvaluationRecordWhereInput = { taxonomyId: query.taxonomyId, assignmentId: null, problemId: null, ...(query.tagId ? { tagId: query.tagId } : {}) }
  const [total, rows] = await prisma.$transaction([
    prisma.problemTagEvaluationRecord.count({ where }),
    prisma.problemTagEvaluationRecord.findMany({ where, include: { Evaluator: { select: { username: true } }, Tag: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
  ])
  return { items: rows.map(item => ({ id: item.id, tagId: item.tagId, tagName: item.Tag.name, evaluatorName: item.Evaluator.username, action: String(object(item.evidenceSnapshot).action || ''), decision: item.decision, reason: item.reason, createdAt: item.createdAt, beforeSnapshot: item.beforeSnapshot, afterSnapshot: item.afterSnapshot })), taxonomyChanges: taxonomyHistory(row.definitionSnapshot).slice().reverse(), page: query.page, pageSize: query.pageSize, total }
}

const legacyVersionWhere: Prisma.ProblemSolutionVersionWhereInput = {
  status: 'PUBLISHED', Solution: { status: 'PUBLISHED', organizationId: null,
    Problem: { status: 'published', libraryScope: 'platform', organizationId: null } },
}
// 仅接受旧字段本身的字符串/字符串数组；不拆词、不修剪，也不猜测对象里的语义。
export function legacyRawTags(value: unknown): string[] {
  return typeof value === 'string' ? value.length ? [value] : []
    : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}
export async function auditLegacyTags(user: JwtPayload, query: { page: number, pageSize: number }) {
  requireTagAdministrator(user)
  return prisma.$transaction(async tx => {
    const stats = { publishedSolutionVersions: 0, withLegacyTags: 0, withoutLegacyTags: 0, rawTagOccurrences: 0 }
    const items: Array<{ solutionVersionId: number, problemId: number, title: string, rawTags: string[] }> = []
    let cursor = 0
    const start = (query.page - 1) * query.pageSize
    // 精确统计也包含无标签版本；分批读取，内存只保留当前页。
    for (;;) {
      const rows = await tx.problemSolutionVersion.findMany({
        where: { ...legacyVersionWhere, id: { gt: cursor } }, orderBy: { id: 'asc' }, take: 500,
        select: { id: true, algorithmTags: true, Solution: { select: { problemId: true, Problem: { select: { title: true } } } } },
      })
      for (const row of rows) {
        const rawTags = legacyRawTags(row.algorithmTags)
        const position = stats.publishedSolutionVersions++
        stats.rawTagOccurrences += rawTags.length
        if (rawTags.length) stats.withLegacyTags++; else stats.withoutLegacyTags++
        if (position >= start && items.length < query.pageSize) items.push({ solutionVersionId: row.id, problemId: row.Solution.problemId, title: row.Solution.Problem.title, rawTags })
      }
      if (rows.length < 500) break
      cursor = rows[rows.length - 1].id
    }
    return { items, ...query, total: stats.publishedSolutionVersions, stats }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 })
}
function legacyHistory(metadata: unknown) {
  const value = object(metadata).importHistory
  if (value === undefined) return [] as Record<string, unknown>[]
  if (!Array.isArray(value) || value.some(item => !item || typeof item !== 'object' || Array.isArray(item))) adminFail(409, 'TAG_ADMIN_HISTORY_INVALID', '旧标签导入历史暂不可读取')
  return value as Record<string, unknown>[]
}
export async function importLegacyTag(user: JwtPayload, input: TagAdminLegacyImport): Promise<TagAdminLegacyImportResult> {
  requireTagAdministrator(user)
  const hash = createHash('sha256').update(JSON.stringify({ actor: user.userId, kind: 'legacy_import', input })).digest('hex')
  return transaction(async tx => {
    const replaySource = await tx.problemTagSource.findFirst({ where: { rawMetadata: { path: ['importHistory'], array_contains: [{ idempotencyKey: input.idempotencyKey }] } } })
    if (replaySource) {
      const entry = legacyHistory(replaySource.rawMetadata).find(item => item.idempotencyKey === input.idempotencyKey)!
      if (entry.fingerprint !== hash) adminFail(409, 'TAG_ADMIN_IDEMPOTENCY_CONFLICT', '请求标识已用于其他导入')
      return TagAdminLegacyImportResultSchema.parse(entry.result)
    }
    const version = await tx.problemSolutionVersion.findFirst({ where: { ...legacyVersionWhere, id: input.solutionVersionId },
      select: { id: true, algorithmTags: true, contentMarkdown: true, Solution: { select: { problemId: true } } } })
    if (!version) adminFail(404, 'TAG_ADMIN_LEGACY_VERSION_NOT_FOUND', '未找到已发布的平台题解版本')
    if (!legacyRawTags(version.algorithmTags).includes(input.rawTag)) adminFail(422, 'TAG_ADMIN_LEGACY_RAW_MISMATCH', '原标签不存在于该题解版本的旧标签字段')
    const problemId = version.Solution.problemId
    const sourcePlatform = 'legacy_solution'
    let source = await tx.problemTagSource.findUnique({ where: { problemId_sourcePlatform_sourceTagName: { problemId, sourcePlatform, sourceTagName: input.rawTag } } })
    const target = input.mappedTagId === null ? null : await tx.problemTag.findUnique({ where: { id: input.mappedTagId }, include: { Taxonomy: { select: { status: true } } } })
    let failureReason: string | null = input.mappedTagId === null ? input.reason : null
    if (input.mappedTagId !== null && (!target || target.status !== 'ACTIVE' || !['K', 'T', 'P'].includes(target.dimension) || target.Taxonomy.status !== 'ACTIVE')) failureReason = '映射目标必须属于已发布体系，且为已启用的知识、解题技术或思维模式标签'
    if (source?.mappedTagId !== null && source?.mappedTagId !== undefined && target && source.mappedTagId !== target.id) failureReason = '来源已有其他映射，本次仅记录审计，不覆盖原映射'
    // 只截取真实原文前缀；不截断代理对，也不从旧标签或变更理由生成题解证据。
    const solution = version.contentMarkdown.trim().slice(0, 4000).replace(/[\uD800-\uDBFF]$/, '').trim()
    if (failureReason === null && target?.dimension === 'P') failureReason = '旧标签导入缺少思维模式五项证据（触发条件、核心操作、适用边界、题解证据、迁移示例），仅保留来源，需人工补全后提交'
    if (failureReason === null && !solution) failureReason = '已发布题解版本正文为空，无法提供真实题解摘录，仅保留来源'
    const mapped = failureReason === null && target !== null
    if (!source) source = await tx.problemTagSource.create({ data: { problemId, sourcePlatform, sourceTagName: input.rawTag,
      mappingStatus: 'unmapped', rawMetadata: { objectType: 'legacy_import', field: 'ProblemSolutionVersion.algorithmTags', rawTag: input.rawTag } } })
    let assignmentId: number | null = null
    let assignmentCreated = false
    if (mapped && target) {
      const scopeKey = `solution:${version.id}`
      const existing = await tx.problemTagAssignment.findUnique({ where: { problemId_tagId_scopeKey: { problemId, tagId: target.id, scopeKey } } })
      if (existing) assignmentId = existing.id
      else {
        // 候选证据遵循 contextual 的严格结构，来源与冻结定义仅进入不可变评价快照。
        const evidence = { solution }
        const tagDefinition = await auditSnapshot(tx, target)
        const provenance = { objectType: 'legacy_import', sourceId: source.id, solutionVersionId: version.id, rawTag: input.rawTag, mappingRuleVersion: input.mappingRuleVersion, reason: input.reason }
        const assignment = await tx.problemTagAssignment.create({ data: { problemId, tagId: target.id, solutionVersionId: version.id, scopeKey,
          role: 'SECONDARY', source: 'IMPORTED', status: 'PROPOSED', taxonomyId: target.taxonomyId, proposedBy: user.userId, evidence: json(evidence) } })
        assignmentId = assignment.id; assignmentCreated = true
        await tx.problemTagEvaluationRecord.create({ data: { assignmentId, problemId, tagId: target.id, solutionVersionId: version.id, taxonomyId: target.taxonomyId,
          evaluatorUserId: user.userId, evaluatorRole: user.accountRole, decision: 'RESUBMITTED', checklist: { objectType: 'legacy_import' }, evidenceSnapshot: json({ ...provenance, ...evidence, tagDefinition }),
          beforeSnapshot: Prisma.JsonNull, afterSnapshot: json({ ...assignment, tagDefinition }), reason: input.reason, idempotencyKey: 'legacy-import:' + input.idempotencyKey } })
      }
    }
    const result: TagAdminLegacyImportResult = { sourceId: source.id, mappingStatus: mapped ? 'mapped' : 'unmapped', failureReason, assignmentId, assignmentCreated, evaluationCreated: assignmentCreated }
    const metadata = object(source.rawMetadata)
    const entry = { objectType: 'legacy_import', actorId: user.userId, actorRole: user.accountRole, createdAt: new Date().toISOString(),
      ...input, fingerprint: hash, result, algorithmTags: version.algorithmTags }
    await tx.problemTagSource.update({ where: { id: source.id }, data: {
      ...(!source.mappedTagId ? { mappingRuleVersion: input.mappingRuleVersion } : {}),
      ...(mapped && target ? { mappedTagId: target.id, mappingStatus: 'mapped', mappingRuleVersion: input.mappingRuleVersion } : {}),
      rawMetadata: json({ ...metadata, importHistory: [...legacyHistory(metadata), entry] }),
    } })
    return result
  })
}
