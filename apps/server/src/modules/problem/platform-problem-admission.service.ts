import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, isPlatformManager } from './problem.access'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { assertPlatformPublication, collectPlatformEvaluatorChecks, PlatformQualificationError } from './problem-platform-qualification.service'
import { hasPassedCurrentReleaseQuality } from './problem-release-quality.service'
import { freezeAdmissionAssets, prepareAdmissionCandidate } from './platform-admission-copy.service'
import { captureQualificationDependencies, qualificationDependenciesMatch } from './problem-platform-identity'
import { hashQualityEvidence } from './problem.quality-hash'
import logger from '../../lib/logger'

const ACTIVE_STATUSES = ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'] as const
const ADMISSION_STATUSES = ['NOT_APPLIED', 'SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const

export const ADMISSION_STATUS_LABELS: Record<string, string> = {
  NOT_APPLIED: '未申请',
  SUBMITTED: '待审核',
  REVIEWING: '审核中',
  NEEDS_WORK: '待修改',
  QUALIFYING: '资格检查中',
  APPROVED: '已通过',
  REJECTED: '已拒绝',
  WITHDRAWN: '已撤回',
}

type AdmissionStatus = typeof ADMISSION_STATUSES[number]
export class PlatformAdmissionError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly data?: unknown) { super(message) }
}
function fail(statusCode: number, code: string, message: string, data?: unknown): never { throw new PlatformAdmissionError(statusCode, code, message, data) }
function requirePlatformManager(user: JwtPayload) { if (!isPlatformManager(user.accountRole)) fail(403, 'PLATFORM_MANAGER_REQUIRED', '仅平台管理员可以处理平台题收录') }
function idOf(value: unknown) { const id = Number(value); if (!Number.isSafeInteger(id) || id <= 0) fail(400, 'INVALID_PROBLEM_ID', '题目编号无效'); return id }
function serialize(row: any) {
  return {
    id: row.id, sourceProblemId: row.sourceProblemId, applicantUserId: row.applicantUserId, organizationId: row.organizationId,
    status: row.status, revision: row.revision, requestReason: row.requestReason, evidence: row.evidence, snapshot: row.snapshot,
    reviewNote: row.reviewNote, reviewedById: row.reviewedById, reviewedAt: row.reviewedAt, approvedProblemId: row.approvedProblemId,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    candidate: row.Candidate ? { problemId: row.Candidate.targetProblemId, stage: row.Candidate.stage, snapshotHash: row.Candidate.snapshotHash, hasError: Boolean(row.Candidate.lastError) } : null,
    sourceProblem: row.SourceProblem ? { id: row.SourceProblem.id, platform: row.SourceProblem.platform, problemId: row.SourceProblem.problemId, title: row.SourceProblem.title, status: row.SourceProblem.status, updatedAt: row.SourceProblem.updatedAt } : undefined,
  }
}
async function loadAdmission(id: string) {
  const row = await prisma.platformProblemAdmission.findUnique({ where: { id }, include: { Candidate: true, SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, updatedAt: true, libraryScope: true, organizationId: true, ownerId: true } } } })
  if (!row) fail(404, 'PLATFORM_ADMISSION_NOT_FOUND', '平台收录申请不存在')
  return row
}
async function assertApplicantAccess(user: JwtPayload, row: any) {
  if (isPlatformManager(user.accountRole)) return
  if(row.applicantUserId===user.userId&&(row.organizationId??null)===(user.organizationId??null)&&await prisma.problemTransfer.count({where:{platformAdmissionId:row.id,actorUserId:user.userId}}))return
  if (row.applicantUserId !== user.userId || !row.SourceProblem || !canModifyProblem(user, row.SourceProblem)) fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', '无权查看或修改这条收录申请')
}
function assertRevision(row: any, expectedRevision?: number) {
  if (expectedRevision === undefined) fail(428, 'PLATFORM_ADMISSION_VERSION_REQUIRED', '请先刷新收录申请，再执行操作')
  if (expectedRevision !== row.revision) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
}
function assertStatus(row: any, statuses: readonly AdmissionStatus[]) { if (!statuses.includes(row.status as AdmissionStatus)) fail(409, 'PLATFORM_ADMISSION_INVALID_STATE', `当前状态（${ADMISSION_STATUS_LABELS[row.status] || row.status}）不允许执行该操作`) }

async function transition(row: { id: string; revision: number; status: string }, user: JwtPayload, action: string, data: Prisma.PlatformProblemAdmissionUncheckedUpdateManyInput) {
  const result = await prisma.$transaction(async tx => {
    const changed = await tx.platformProblemAdmission.updateMany({ where: { id: row.id, revision: row.revision, status: row.status }, data: { ...data, revision: { increment: 1 } } })
    if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
    await tx.platformAuditLog.create({ data: { action: `platform_admission_${action}`, targetType: 'PlatformProblemAdmission', targetId: row.id,
      metadata: { actorUserId: user.userId, previousRevision: row.revision, previousStatus: row.status, status: data.status as string || row.status } } })
    return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id: row.id }, include: { Candidate: true } })
  })
  logger.audit('platform_admission_changed', { userId: String(user.userId), admissionId: row.id, action, revision: result.revision })
  return result
}

export async function listPlatformAdmissions(user: JwtPayload, input: { page: number; pageSize: number; status?: AdmissionStatus; q?: string; mine?: boolean; sourceProblemId?: number }) {
  if (!input.mine) requirePlatformManager(user)
  // 私人题库申请也在本人的个人工作区跟踪。
  const where: any = {
    ...(input.mine ? { applicantUserId: user.userId, organizationId: user.organizationId ?? null } : {}),
    ...(input.sourceProblemId ? { sourceProblemId: input.sourceProblemId } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.q ? {
      OR: [
        { SourceProblem: { title: { contains: input.q, mode: 'insensitive' } } },
        { SourceProblem: { problemId: { contains: input.q, mode: 'insensitive' } } },
      ],
    } : {}),
  }
  const skip = (input.page - 1) * input.pageSize
  const [rows, total] = await Promise.all([
    prisma.platformProblemAdmission.findMany({
      where,
      include: { Candidate: true, SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, updatedAt: true } } },
      orderBy: { updatedAt: 'desc' },
      skip,
      take: input.pageSize,
    }),
    prisma.platformProblemAdmission.count({ where }),
  ])
  return {
    items: rows.map(serialize),
    page: input.page,
    pageSize: input.pageSize,
    total,
    totalPages: Math.ceil(total / input.pageSize),
  }
}

export async function createPlatformAdmission(user: JwtPayload, input: { sourceProblemId: number; requestReason?: string; evidence?: unknown }) {
  if(process.env.OI_PROBLEM_TRANSFERS_ENABLED==='1')fail(410,'USE_PROBLEM_TRANSFER','请通过题库转移提交平台收录申请')
  const sourceProblemId = idOf(input.sourceProblemId)
  const source = await prisma.problem.findUnique({ where: { id: sourceProblemId } })
  if (!source || source.libraryScope !== 'school') fail(404, 'SOURCE_PROBLEM_NOT_FOUND', '只能申请收录校内题')
  if (!canModifyProblem(user, source)) fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', '只有题目维护者可以申请收录')
  const existing = await prisma.platformProblemAdmission.findFirst({ where: { sourceProblemId, status: { in: [...ACTIVE_STATUSES] } }, orderBy: { createdAt: 'desc' } })
  if (existing) fail(409, 'PLATFORM_ADMISSION_EXISTS', '该题已有进行中的平台收录申请', { id: existing.id })
  const now = new Date()
  const snapshot = { sourceProblemId, problemUpdatedAt: source.updatedAt.toISOString(), platform: source.platform, problemId: source.problemId, title: source.title, libraryScope: source.libraryScope, organizationId: source.organizationId, capturedAt: now.toISOString() }
  let assets
  try { assets = await freezeAdmissionAssets(sourceProblemId) } catch { fail(409, 'PLATFORM_ADMISSION_SOURCE_NOT_FROZEN', '来源数据正在变化或尚不能冻结，请完成数据更新后重新申请') }
  const row = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${sourceProblemId} FOR UPDATE`
    const current = await tx.problem.findUniqueOrThrow({ where: { id: sourceProblemId } })
    if (!qualificationDependenciesMatch(await captureQualificationDependencies(sourceProblemId, tx), assets.dependencies)) fail(409, 'PLATFORM_ADMISSION_STALE', '来源配置已变化，请重新申请')
    if (current.updatedAt.getTime() !== source.updatedAt.getTime() || current.testGraphRevision !== source.testGraphRevision) fail(409, 'PLATFORM_ADMISSION_STALE', '来源题目已变化，请重新申请')
    if (await tx.platformProblemAdmission.count({ where: { sourceProblemId, status: { in: [...ACTIVE_STATUSES] } } })) fail(409, 'PLATFORM_ADMISSION_EXISTS', '该题已有进行中的平台收录申请')
    const created = await tx.platformProblemAdmission.create({ data: { id: crypto.randomUUID(), sourceProblemId, applicantUserId: user.userId, organizationId: user.organizationId ?? source.organizationId, status: 'SUBMITTED', revision: 1, requestReason: input.requestReason?.trim() || null, evidence: input.evidence as any, snapshot,
      Candidate: { create: { snapshotHash: hashQualityEvidence(assets), frozenSnapshot: assets as unknown as Prisma.InputJsonValue, progress: {} } } }, include: { Candidate: true } })
    await tx.platformAuditLog.create({ data: { action: 'platform_admission_created', targetType: 'PlatformProblemAdmission', targetId: created.id, metadata: { actorUserId: user.userId, sourceProblemId, snapshotHash: created.Candidate!.snapshotHash } } })
    return created
  })
  return serialize(row)
}

export async function getPlatformAdmission(user: JwtPayload, id: string) { const row = await loadAdmission(id); await assertApplicantAccess(user, row); return serialize(row) }

export async function submitPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number, supplement?: { requestReason?: string; evidence?: unknown }) {
  const row = await loadAdmission(id); await assertApplicantAccess(user, row); assertRevision(row, expectedRevision); assertStatus(row, ['SUBMITTED', 'NEEDS_WORK'])
  const updated = await transition(row, user, 'submitted', { status: 'SUBMITTED', reviewNote: null, ...(supplement?.requestReason !== undefined ? { requestReason: supplement.requestReason.trim() } : {}), ...(supplement?.evidence !== undefined ? { evidence: supplement.evidence as Prisma.InputJsonValue } : {}) })
  return serialize(updated)
}

export async function reviewPlatformAdmission(user: JwtPayload, id: string, input: { decision: 'advance' | 'request_changes' | 'reject'; note?: string; expectedRevision?: number }) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, input.expectedRevision); assertStatus(row, ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'])
  if (input.decision !== 'advance' && !input.note?.trim()) fail(422, 'PLATFORM_ADMISSION_REVIEW_NOTE_REQUIRED', '请填写退回或拒绝的原因')
  const status = input.decision === 'advance' ? 'REVIEWING' : input.decision === 'request_changes' ? 'NEEDS_WORK' : 'REJECTED'
  const updated = await transition(row, user, input.decision, { status, reviewNote: input.note?.trim() || null, reviewedById: user.userId, reviewedAt: new Date() })
  return serialize(updated)
}

export async function qualifyPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, expectedRevision); assertStatus(row, ['REVIEWING', 'QUALIFYING'])
  if (!row.Candidate) fail(409, 'PLATFORM_ADMISSION_SNAPSHOT_REQUIRED', '该申请缺少完整数据记录，请撤回后重新申请')
  const claimed = await transition(row, user, 'preparing', { status: 'QUALIFYING', reviewNote: '正在准备独立候选题' })
  let candidate
  try { candidate = await prepareAdmissionCandidate(user, id) }
  catch { fail(409, 'PLATFORM_ADMISSION_COPY_PENDING', '候选题数据准备尚未完成，请在候选题检查程序、数据和评测节点状态后重试') }
  const targetId = candidate.targetProblemId
  const readiness = targetId ? await getLocalJudgeReadiness(targetId) : null
  const evaluator = targetId ? await collectPlatformEvaluatorChecks(targetId) : null
  const qualification = targetId ? await prisma.platformProblemQualification.findUnique({ where: { problemId: targetId } }) : null
  const qualityPassed = targetId ? await hasPassedCurrentReleaseQuality(targetId) : false
  const targetQualified = qualityPassed || qualification?.status === 'qualified'
  const evidenceReady = Boolean(row.requestReason?.trim() || (row.evidence && typeof row.evidence === 'object' && Object.keys(row.evidence as Record<string, unknown>).length))
  const checks = [
    { code: 'INDEPENDENT_CANDIDATE', passed: Boolean(targetId), message: targetId ? '已创建独立平台候选题' : '独立候选题尚未创建' },
    { code: 'ASSETS_DELIVERED', passed: candidate.stage === 'awaiting_target_qualification', message: candidate.stage === 'awaiting_target_qualification' ? '题目内容与测试数据准备已完成' : '请在候选题完成程序验证、审核和数据准备后继续检查' },
    { code: 'SOURCE_EVIDENCE', passed: evidenceReady, message: evidenceReady ? '已提供来源或授权说明' : '请补充来源或授权说明' },
    { code: 'LOCAL_JUDGE_READY', passed: Boolean(readiness?.ready && !readiness.pending), message: readiness?.ready ? '目标题评测数据已就绪' : '目标题评测数据尚未就绪' },
    ...(evaluator?.checks || []),
    { code: 'TARGET_QUALIFIED', passed: targetQualified, message: targetQualified ? '目标题已通过发布前质量检查' : '请在独立候选题完成发布前质量检查' },
  ]
  const snapshot = { ...(row.snapshot as Record<string, unknown> || {}), qualifiedAt: new Date().toISOString(), checks,
    targetProblemId: targetId, candidateSnapshotHash: candidate.snapshotHash, evaluator: evaluator?.identity || null }
  const updated = await transition(claimed, user, 'qualified', { snapshot: snapshot as unknown as Prisma.InputJsonValue,
    reviewNote: checks.every(item => item.passed) ? '独立候选题检查通过，等待批准收录' : '独立候选题尚有缺项' })
  return serialize(updated)
}

export async function approvePlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, expectedRevision)
  if (row.status === 'APPROVED') return serialize(row)
  assertStatus(row, ['QUALIFYING'])
  const snapshot = row.snapshot as Record<string, any> | null
  const targetId = row.Candidate?.targetProblemId
  if (!targetId || row.Candidate?.stage !== 'awaiting_target_qualification' || !snapshot?.checks?.length || snapshot.checks.some((check: any) => check.passed !== true)) {
    fail(409, 'PLATFORM_ADMISSION_NOT_QUALIFIED', '独立候选题尚未完成数据准备和资格检查')
  }
  const readiness = await getLocalJudgeReadiness(targetId)
  if (!readiness.ready || readiness.pending) fail(409, 'PLATFORM_ADMISSION_NOT_QUALIFIED', '目标题评测数据尚未就绪')
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${targetId} FOR UPDATE`
    try { await assertPlatformPublication(tx, targetId) } catch (error) {
      if (error instanceof PlatformQualificationError) fail(error.statusCode, error.code, error.message)
      throw error
    }
    const changed = await tx.platformProblemAdmission.updateMany({ where: { id, revision: row.revision, status: 'QUALIFYING' },
      data: { status: 'APPROVED', revision: { increment: 1 }, approvedProblemId: targetId, reviewedById: user.userId, reviewedAt: new Date(), reviewNote: '独立平台题已完成准备和资格核验' } })
    if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
    await tx.platformAuditLog.create({ data: { action: 'platform_admission_approved', targetType: 'PlatformProblemAdmission', targetId: id,
      metadata: { actorUserId: user.userId, targetProblemId: targetId, snapshotHash: row.Candidate!.snapshotHash, previousRevision: row.revision } } })
    return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id }, include: { Candidate: true } })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serialize(updated)
}

export async function withdrawPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  const row = await loadAdmission(id); await assertApplicantAccess(user, row); assertRevision(row, expectedRevision)
  if (row.applicantUserId !== user.userId) fail(403, 'PLATFORM_ADMISSION_APPLICANT_REQUIRED', '只有申请人可以撤回申请')
  assertStatus(row, ACTIVE_STATUSES)
  return serialize(await transition(row, user, 'withdrawn', { status: 'WITHDRAWN', reviewNote: '申请人已撤回申请' }))
}
