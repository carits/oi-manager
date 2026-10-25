import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, canViewProblem } from './problem.access'

export type ProblemContributorCapability =
  | 'problem.view.contributor'
  | 'tag.propose'
  | 'data.submit'
  | 'data.read.mine'
  | 'candidate.read.mine'
  | 'program.draft.create'
  | 'program.version.create'
  | 'program.fixture.create'
  | 'program.verify'
  | 'program.review.submit'
  | 'program.review.read.mine'
  | 'program.review.manage'
  | 'program.activate'
  | 'testgraph.manage'
  | 'testset.manage'
  | 'quality.manage'
  | 'candidate.manage'

export class ProblemContributorAccessError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message)
  }
}

function numericProblemId(problemId: string) {
  const value = Number(problemId)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function presetAllows(preset: string, capability: ProblemContributorCapability) {
  if (capability === 'tag.propose') return preset === 'data_contributor' || preset === 'asset_contributor'
  if (['program.activate', 'testgraph.manage', 'testset.manage', 'quality.manage', 'candidate.manage', 'program.review.manage'].includes(capability)) return false
  if (capability === 'data.submit' || capability === 'data.read.mine' || capability === 'candidate.read.mine') {
    return preset === 'data_contributor' || preset === 'asset_contributor'
  }
  return preset === 'asset_contributor'
}

export function isProblemContributorPresetAllowed(preset: string, capability: ProblemContributorCapability) {
  return presetAllows(preset, capability)
}

export function isProblemContributorGrantUsable(grant: {
  problemId: number
  status: string
  expiresAt: Date | null
}, requestedProblemId: number, now = new Date()) {
  return grant.problemId === requestedProblemId
    && grant.status === 'active'
    && (grant.expiresAt === null || grant.expiresAt > now)
}

export function isOwnedProblemProgram(program: {
  problemId: number
  createdBy: string
}, requestedProblemId: number, userId: number) {
  return program.problemId === requestedProblemId && String(program.createdBy) === String(userId)
}

function visibleProblem(user: JwtPayload, problem: {
  id: number
  libraryScope: string
  organizationId: number | null
  ownerId: number
  status: string
  visibility: string
}) {
  return problem.status === 'published' && canViewProblem(user, problem)
}

export async function resolveProblemContributorAccess(user: JwtPayload, problemId: string) {
  const id = numericProblemId(problemId)
  if (!id) throw new ProblemContributorAccessError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const problem = await prisma.problem.findUnique({
    where: { id },
    select: { id: true, libraryScope: true, organizationId: true, ownerId: true, status: true, visibility: true, dataContributionEnabled: true },
  })
  if (!problem) throw new ProblemContributorAccessError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const manager = canModifyProblem(user, problem)
  if (manager) return { problem, manager: true, grant: null }
  if (!visibleProblem(user, problem)) {
    throw new ProblemContributorAccessError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  const grant = await prisma.problemContributorGrant.findFirst({
    where: {
      problemId: id,
      userId: user.userId,
      status: 'active',
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { revision: 'desc' },
  })
  return { problem, manager: false, grant }
}

export async function requireProblemCapability(user: JwtPayload, problemId: string, capability: ProblemContributorCapability) {
  const context = await resolveProblemContributorAccess(user, problemId)
  if (context.manager) return context
  if (context.grant
    && isProblemContributorGrantUsable(context.grant, context.problem.id)
    && presetAllows(context.grant.preset, capability)) {
    if (context.grant.attributionOrganizationId) {
      const membership = await prisma.organizationMembership.findFirst({
        where: { organizationId: context.grant.attributionOrganizationId, userId: user.userId, status: 'active' },
        select: { id: true },
      })
      if (!membership) throw new ProblemContributorAccessError(403, 'CONTRIBUTOR_ORGANIZATION_REQUIRED', '当前授权组织成员关系已失效')
    }
    return context
  }
  if (capability === 'data.submit' && context.problem.dataContributionEnabled) return context
  throw new ProblemContributorAccessError(403, 'PROBLEM_CAPABILITY_REQUIRED', '当前账号没有该题目的操作权限')
}

export async function getProblemJudgeProgramCapabilities(user: JwtPayload, problemId: string) {
  const context = await resolveProblemContributorAccess(user, problemId)
  const allowed = async (capability: ProblemContributorCapability) => {
    try { await requireProblemCapability(user, problemId, capability); return true } catch { return false }
  }
  return {
    canReadPrograms: await allowed('program.review.read.mine'),
    canCreatePrograms: await allowed('program.draft.create'),
    canSubmitReview: await allowed('program.review.submit'),
    canManageReview: context.manager,
    canActivate: context.manager,
  }
}

export async function requireProblemManager(user: JwtPayload, problemId: string) {
  const context = await resolveProblemContributorAccess(user, problemId)
  if (!context.manager) throw new ProblemContributorAccessError(403, 'PROBLEM_MANAGER_REQUIRED', '仅题目管理者可以执行此操作')
  return context
}

function grantSnapshot(grant: {
  id: number
  problemId: number
  userId: number
  preset: string
  status: string
  attributionOrganizationId: number | null
  grantedBy: number
  grantedAt: Date
  expiresAt: Date | null
  revision: number
}) {
  return {
    id: grant.id,
    problemId: grant.problemId,
    userId: grant.userId,
    preset: grant.preset,
    status: grant.status,
    attributionOrganizationId: grant.attributionOrganizationId,
    grantedBy: grant.grantedBy,
    grantedAt: grant.grantedAt.toISOString(),
    expiresAt: grant.expiresAt?.toISOString() || null,
    revision: grant.revision,
  }
}

async function managerProblem(user: JwtPayload, problemId: string) {
  const context = await requireProblemManager(user, problemId)
  return context.problem
}

export async function listMyProblemContributorGrants(user: JwtPayload) {
  const rows = await prisma.problemContributorGrant.findMany({
    where: { userId: user.userId, status: 'active', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }], Problem: { status: 'published' } },
    include: { Problem: { select: { id: true, platform: true, problemId: true, title: true, status: true } }, AttributionOrganization: { select: { id: true, name: true } } },
    orderBy: { updatedAt: 'desc' },
  })
  return rows.map(row => ({
    ...grantSnapshot(row),
    attributionOrganization: row.AttributionOrganization,
    problem: row.Problem,
  }))
}

export async function listProblemContributorGrants(user: JwtPayload, problemId: string) {
  await managerProblem(user, problemId)
  const id = Number(problemId)
  const rows = await prisma.problemContributorGrant.findMany({
    where: { problemId: id },
    include: {
      User: { select: { id: true, username: true, avatar: true, status: true } },
      AttributionOrganization: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: 'desc' },
  })
  return rows.map(row => ({
    ...grantSnapshot(row),
    User: row.User,
    AttributionOrganization: row.AttributionOrganization,
  }))
}

export async function listProblemContributorGrantAuditLogs(user: JwtPayload, problemId: string) {
  const problem = await managerProblem(user, problemId)
  return prisma.problemContributorGrantAuditLog.findMany({
    where: { problemId: problem.id },
    include: {
      TargetUser: { select: { id: true, username: true, avatar: true } },
      Actor: { select: { id: true, username: true, avatar: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
}

export async function createProblemContributorGrant(input: {
  user: JwtPayload
  problemId: string
  targetUserId: number
  preset: 'data_contributor' | 'asset_contributor'
  attributionOrganizationId?: number | null
  expiresAt?: string | null
  note?: string | null
}) {
  const problem = await managerProblem(input.user, input.problemId)
  if (problem.status !== 'published') throw new ProblemContributorAccessError(409, 'PROBLEM_NOT_PUBLISHED', '只有已发布题目可以授权贡献者')
  const target = await prisma.user.findUnique({ where: { id: input.targetUserId }, select: { id: true, status: true } })
  if (!target || target.status !== 'active') throw new ProblemContributorAccessError(404, 'USER_NOT_FOUND', '用户不存在')
  let attributionOrganizationId = input.attributionOrganizationId ?? null
  if (attributionOrganizationId) {
    const membership = await prisma.organizationMembership.findFirst({
      where: { organizationId: attributionOrganizationId, userId: target.id, status: 'active', Organization: { status: 'active' } },
      select: { id: true },
    })
    if (!membership) throw new ProblemContributorAccessError(422, 'ATTRIBUTION_MEMBERSHIP_REQUIRED', '归因组织中不存在有效成员关系')
  }
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
  if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new ProblemContributorAccessError(422, 'GRANT_EXPIRY_INVALID', '授权到期时间无效')
  return prisma.$transaction(async tx => {
    const existing = await tx.problemContributorGrant.findUnique({ where: { problemId_userId: { problemId: problem.id, userId: target.id } } })
    if (existing?.status === 'active') throw new ProblemContributorAccessError(409, 'GRANT_ALREADY_ACTIVE', '该用户已有有效授权')
    const grant = existing
      ? await tx.problemContributorGrant.update({ where: { id: existing.id }, data: { preset: input.preset, status: 'active', attributionOrganizationId, grantedBy: input.user.userId, grantedAt: new Date(), expiresAt, revokedBy: null, revokedAt: null, revokeReason: null, note: input.note ?? null, revision: { increment: 1 } } })
      : await tx.problemContributorGrant.create({ data: { problemId: problem.id, userId: target.id, preset: input.preset, attributionOrganizationId, grantedBy: input.user.userId, expiresAt, note: input.note ?? null } })
    await tx.problemContributorGrantAuditLog.create({
      data: { grantId: grant.id, problemId: problem.id, targetUserId: target.id, actorUserId: input.user.userId, action: existing ? 'regranted' : 'granted', beforeSnapshot: existing ? grantSnapshot(existing) : undefined, afterSnapshot: grantSnapshot(grant), reason: input.note ?? null },
    })
    return grant
  })
}

export async function updateProblemContributorGrant(input: {
  user: JwtPayload
  problemId: string
  grantId: number
  revision: number
  preset?: 'data_contributor' | 'asset_contributor'
  expiresAt?: string | null
  note?: string | null
}) {
  const problem = await managerProblem(input.user, input.problemId)
  const existing = await prisma.problemContributorGrant.findFirst({ where: { id: input.grantId, problemId: problem.id } })
  if (!existing) throw new ProblemContributorAccessError(404, 'GRANT_NOT_FOUND', '授权不存在')
  if (existing.revision !== input.revision) throw new ProblemContributorAccessError(409, 'GRANT_REVISION_CONFLICT', '授权已被其他操作修改，请刷新后重试')
  const expiresAt = input.expiresAt === undefined ? existing.expiresAt : input.expiresAt ? new Date(input.expiresAt) : null
  if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new ProblemContributorAccessError(422, 'GRANT_EXPIRY_INVALID', '授权到期时间无效')
  const grant = await prisma.$transaction(async tx => {
    const changed = await tx.problemContributorGrant.updateMany({ where: { id: existing.id, revision: input.revision }, data: { ...(input.preset ? { preset: input.preset } : {}), expiresAt, ...(input.note !== undefined ? { note: input.note } : {}), revision: { increment: 1 } } })
    if (!changed.count) throw new ProblemContributorAccessError(409, 'GRANT_REVISION_CONFLICT', '授权已被其他操作修改，请刷新后重试')
    const next = await tx.problemContributorGrant.findUniqueOrThrow({ where: { id: existing.id } })
    await tx.problemContributorGrantAuditLog.create({ data: { grantId: next.id, problemId: next.problemId, targetUserId: next.userId, actorUserId: input.user.userId, action: 'updated', beforeSnapshot: grantSnapshot(existing), afterSnapshot: grantSnapshot(next), reason: input.note ?? null } })
    return next
  })
  return grant
}

export async function revokeProblemContributorGrant(user: JwtPayload, problemId: string, grantId: number, revision: number, reason: string) {
  const problem = await managerProblem(user, problemId)
  const trimmed = reason.trim()
  if (trimmed.length < 2) throw new ProblemContributorAccessError(422, 'REVOKE_REASON_REQUIRED', '撤销原因不能为空')
  const existing = await prisma.problemContributorGrant.findFirst({ where: { id: grantId, problemId: problem.id } })
  if (!existing) throw new ProblemContributorAccessError(404, 'GRANT_NOT_FOUND', '授权不存在')
  if (existing.revision !== revision) throw new ProblemContributorAccessError(409, 'GRANT_REVISION_CONFLICT', '授权已被其他操作修改，请刷新后重试')
  return prisma.$transaction(async tx => {
    const changed = await tx.problemContributorGrant.updateMany({ where: { id: grantId, revision }, data: { status: 'revoked', revokedBy: user.userId, revokedAt: new Date(), revokeReason: trimmed, revision: { increment: 1 } } })
    if (!changed.count) throw new ProblemContributorAccessError(409, 'GRANT_REVISION_CONFLICT', '授权已被其他操作修改，请刷新后重试')
    const next = await tx.problemContributorGrant.findUniqueOrThrow({ where: { id: grantId } })
    await tx.problemContributorGrantAuditLog.create({ data: { grantId, problemId: problem.id, targetUserId: next.userId, actorUserId: user.userId, action: 'revoked', beforeSnapshot: grantSnapshot(existing), afterSnapshot: grantSnapshot(next), reason: trimmed } })
    return next
  })
}

export async function listProblemJudgeProgramReviews(user: JwtPayload, problemId: string) {
  const context = await requireProblemCapability(user, problemId, 'program.review.read.mine')
  const rows = await prisma.problemJudgeProgramReview.findMany({
    where: { problemId: context.problem.id, ...(context.manager ? {} : { requestedBy: user.userId }) },
    include: { Requester: { select: { id: true, username: true, avatar: true } }, Reviewer: { select: { id: true, username: true, avatar: true } }, Program: { select: { id: true, kind: true, name: true } }, Version: { select: { id: true, versionNumber: true, language: true, protocol: true, compileStatus: true, lifecycleStatus: true, sourceSha256: true } } },
    orderBy: { createdAt: 'desc' },
  })
  return context.manager ? rows : rows.map(row => ({ ...row, reviewNote: row.reviewerId ? row.reviewNote : null }))
}

export async function submitProblemJudgeProgramReview(user: JwtPayload, problemId: string, programId: string, versionId: string) {
  const context = await requireProblemCapability(user, problemId, 'program.review.submit')
  const program = await prisma.problemJudgeProgram.findFirst({ where: { id: Number(programId), problemId: context.problem.id, status: 'active' } })
  const version = program ? await prisma.problemJudgeProgramVersion.findFirst({ where: { id: Number(versionId), programId: program.id, problemId: String(context.problem.id) } }) : null
  if (!program || !version) throw new ProblemContributorAccessError(404, 'PROGRAM_VERSION_NOT_FOUND', '评测程序版本不存在')
  if (!context.manager && String(version.createdBy) !== String(user.userId)) throw new ProblemContributorAccessError(403, 'PROGRAM_OWNER_REQUIRED', '只能提交自己创建的程序版本')
  if (version.compileStatus !== 'passed' || version.lifecycleStatus !== 'verified') throw new ProblemContributorAccessError(409, 'PROGRAM_NOT_READY_FOR_REVIEW', '程序必须编译并完成协议预检后才能提交审核')
  const existing = await prisma.problemJudgeProgramReview.findUnique({ where: { versionId: version.id } })
  if (existing) throw new ProblemContributorAccessError(409, 'PROGRAM_REVIEW_EXISTS', '该程序版本已经提交过审核')
  return prisma.problemJudgeProgramReview.create({ data: { problemId: context.problem.id, programId: program.id, versionId: version.id, requestedBy: user.userId, attributionOrganizationId: context.grant?.attributionOrganizationId ?? null } })
}

export async function decideProblemJudgeProgramReview(user: JwtPayload, problemId: string, reviewId: number, decision: 'approved' | 'rejected', note: string) {
  const context = await requireProblemManager(user, problemId)
  const trimmed = note.trim()
  if (trimmed.length < 2) throw new ProblemContributorAccessError(422, 'REVIEW_NOTE_REQUIRED', '审核意见不能为空')
  const review = await prisma.problemJudgeProgramReview.findFirst({ where: { id: reviewId, problemId: context.problem.id }, include: { Version: true } })
  if (!review || review.status !== 'pending') throw new ProblemContributorAccessError(409, 'REVIEW_NOT_PENDING', '审核记录不存在或已经处理')
  if (review.requestedBy === user.userId) throw new ProblemContributorAccessError(403, 'REVIEWER_MUST_DIFFER', '不能审核自己提交的程序')
  if (decision === 'approved' && (review.Version.compileStatus !== 'passed' || !['verified', 'compiled'].includes(review.Version.lifecycleStatus))) throw new ProblemContributorAccessError(409, 'PROGRAM_NOT_READY_FOR_REVIEW', '程序尚未完成编译和协议预检')
  return prisma.problemJudgeProgramReview.update({ where: { id: review.id }, data: { status: decision, reviewerId: user.userId, reviewNote: trimmed, reviewedAt: new Date() } })
}
