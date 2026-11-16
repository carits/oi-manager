import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, isPlatformManager } from './problem.access'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { collectPlatformEvaluatorChecks } from './problem-platform-qualification.service'
import { copySchoolProblemToPlatform } from './problem.copy'

const ACTIVE_STATUSES = ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'] as const
const ADMISSION_STATUSES = ['NOT_APPLIED', 'SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const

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
    sourceProblem: row.SourceProblem ? { id: row.SourceProblem.id, platform: row.SourceProblem.platform, problemId: row.SourceProblem.problemId, title: row.SourceProblem.title, status: row.SourceProblem.status, updatedAt: row.SourceProblem.updatedAt } : undefined,
  }
}
async function loadAdmission(id: string) {
  const row = await prisma.platformProblemAdmission.findUnique({ where: { id }, include: { SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, updatedAt: true, libraryScope: true, organizationId: true, ownerId: true } } } })
  if (!row) fail(404, 'PLATFORM_ADMISSION_NOT_FOUND', '平台收录申请不存在')
  return row
}
async function assertApplicantAccess(user: JwtPayload, row: any) {
  if (isPlatformManager(user.accountRole)) return
  if (row.applicantUserId !== user.userId || !row.SourceProblem || !canModifyProblem(user, row.SourceProblem)) fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', '无权查看或修改这条收录申请')
}
function assertRevision(row: any, expectedRevision?: number) { if (expectedRevision !== undefined && expectedRevision !== row.revision) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试') }
function assertStatus(row: any, statuses: readonly AdmissionStatus[]) { if (!statuses.includes(row.status as AdmissionStatus)) fail(409, 'PLATFORM_ADMISSION_INVALID_STATE', `当前状态 ${row.status} 不允许执行该操作`) }

export async function listPlatformAdmissions(user: JwtPayload, input: { page: number; pageSize: number; status?: AdmissionStatus; q?: string }) {
  requirePlatformManager(user)
  const where: any = {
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
      include: { SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, updatedAt: true } } },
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
  const sourceProblemId = idOf(input.sourceProblemId)
  const source = await prisma.problem.findUnique({ where: { id: sourceProblemId } })
  if (!source || source.libraryScope !== 'school') fail(404, 'SOURCE_PROBLEM_NOT_FOUND', '只能申请收录校内题')
  if (!canModifyProblem(user, source)) fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', '只有题目维护者可以申请收录')
  const existing = await prisma.platformProblemAdmission.findFirst({ where: { sourceProblemId, status: { in: [...ACTIVE_STATUSES] } }, orderBy: { createdAt: 'desc' } })
  if (existing) fail(409, 'PLATFORM_ADMISSION_EXISTS', '该题已有进行中的平台收录申请', { id: existing.id })
  const now = new Date()
  const snapshot = { sourceProblemId, problemUpdatedAt: source.updatedAt.toISOString(), platform: source.platform, problemId: source.problemId, title: source.title, libraryScope: source.libraryScope, organizationId: source.organizationId, capturedAt: now.toISOString() }
  const row = await prisma.platformProblemAdmission.create({ data: { id: crypto.randomUUID(), sourceProblemId, applicantUserId: user.userId, organizationId: user.organizationId ?? source.organizationId, status: 'SUBMITTED', revision: 1, requestReason: input.requestReason?.trim() || null, evidence: input.evidence as any, snapshot } })
  return serialize(row)
}

export async function getPlatformAdmission(user: JwtPayload, id: string) { const row = await loadAdmission(id); await assertApplicantAccess(user, row); return serialize(row) }

export async function submitPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  const row = await loadAdmission(id); await assertApplicantAccess(user, row); assertRevision(row, expectedRevision); assertStatus(row, ['SUBMITTED', 'NEEDS_WORK'])
  const updated = await prisma.platformProblemAdmission.update({ where: { id: row.id }, data: { status: 'SUBMITTED', revision: { increment: 1 }, reviewNote: null } })
  return serialize(updated)
}

export async function reviewPlatformAdmission(user: JwtPayload, id: string, input: { decision: 'advance' | 'request_changes' | 'reject'; note?: string; expectedRevision?: number }) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, input.expectedRevision); assertStatus(row, ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK'])
  const status = input.decision === 'advance' ? 'REVIEWING' : input.decision === 'request_changes' ? 'NEEDS_WORK' : 'REJECTED'
  const updated = await prisma.platformProblemAdmission.update({ where: { id: row.id }, data: { status, revision: { increment: 1 }, reviewNote: input.note?.trim() || null, reviewedById: user.userId, reviewedAt: new Date() } })
  return serialize(updated)
}

export async function qualifyPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, expectedRevision); assertStatus(row, ['REVIEWING', 'QUALIFYING'])
  const source = await prisma.problem.findUnique({ where: { id: row.sourceProblemId }, include: { ProblemStatement: { where: { type: 'statement', isVisible: true }, select: { id: true, content: true, fileUrl: true } } } })
  if (!source || source.libraryScope !== 'school') fail(409, 'SOURCE_PROBLEM_CHANGED', '申请来源题目已不可用，请重新核对')
  const [readiness, evaluator] = await Promise.all([getLocalJudgeReadiness(source.id), collectPlatformEvaluatorChecks(source.id)])
  const statementReady = source.ProblemStatement.some(item => Boolean(item.content?.trim() || item.fileUrl))
  const evidenceReady = Boolean(row.requestReason?.trim() || (row.evidence && typeof row.evidence === 'object' && Object.keys(row.evidence as Record<string, unknown>).length > 0))
  const existingPlatformCopy = await prisma.problem.findFirst({ where: { libraryScope: 'platform', sourceProblemId: source.id, status: { not: 'archived' } }, select: { id: true } })
  const checks = [
    { code: 'SOURCE_STABLE', passed: source.status !== 'archived', message: source.status !== 'archived' ? '来源题目可用' : '来源题目已归档' },
    { code: 'STATEMENT_READY', passed: statementReady, message: statementReady ? '题面已准备' : '缺少可见题面' },
    { code: 'SOURCE_EVIDENCE', passed: evidenceReady, message: evidenceReady ? '已提供来源或授权说明' : '请补充来源或授权说明' },
    { code: 'DUPLICATE_CHECK', passed: !existingPlatformCopy, message: existingPlatformCopy ? '平台题库已存在该来源题副本' : '未发现平台副本' },
    { code: 'LOCAL_JUDGE_READY', passed: readiness.ready && !readiness.pending, message: readiness.ready ? '本地评测条件已满足' : '本地评测条件未满足' },
    ...evaluator.checks,
  ]
  const snapshot = { ...(row.snapshot as Record<string, unknown> || {}), problemUpdatedAt: source.updatedAt.toISOString(), qualifiedAt: new Date().toISOString(), checks, readiness: { ready: readiness.ready, pending: readiness.pending }, evaluator: evaluator.identity as Prisma.InputJsonValue }
  const updated = await prisma.platformProblemAdmission.update({ where: { id: row.id }, data: { status: 'QUALIFYING', revision: { increment: 1 }, snapshot, reviewNote: checks.every(item => item.passed) ? '资格检查通过，等待批准创建平台副本' : '资格检查未通过，请补齐缺项' } })
  return serialize(updated)
}

export async function approvePlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  const row = await loadAdmission(id); assertRevision(row, expectedRevision); assertStatus(row, ['QUALIFYING'])
  const snapshot = (row.snapshot && typeof row.snapshot === 'object' && !Array.isArray(row.snapshot)) ? row.snapshot as Record<string, unknown> : {}
  const checks = Array.isArray(snapshot.checks) ? snapshot.checks as Array<{ passed?: boolean }> : []
  if (!checks.length || checks.some(check => check.passed !== true)) fail(409, 'PLATFORM_ADMISSION_NOT_QUALIFIED', '申请尚未通过全部资格检查')
  const source = await prisma.problem.findUnique({ where: { id: row.sourceProblemId }, select: { id: true, updatedAt: true, libraryScope: true } })
  if (!source || source.libraryScope !== 'school' || snapshot.problemUpdatedAt !== source.updatedAt.toISOString()) fail(409, 'PLATFORM_ADMISSION_STALE', '来源题目已变化，请重新执行资格检查')
  const currentEvaluator = await collectPlatformEvaluatorChecks(source.id)
  if (JSON.stringify(snapshot.evaluator || null) !== JSON.stringify(currentEvaluator.identity) || currentEvaluator.checks.some(check => !check.passed)) {
    fail(409, 'PLATFORM_ADMISSION_STALE', '评测程序或交叉校验配置已变化，请重新执行资格检查')
  }
  const copied = await copySchoolProblemToPlatform(String(row.sourceProblemId), String(user.userId))
  if (!copied) fail(409, 'PLATFORM_ADMISSION_COPY_FAILED', '创建平台题副本失败')
  if (copied.existing) fail(409, 'PLATFORM_PROBLEM_EXISTS', '平台题库已存在相同来源题号', { problemId: copied.existing.id })
  const updated = await prisma.platformProblemAdmission.update({ where: { id: row.id }, data: { status: 'APPROVED', revision: { increment: 1 }, approvedProblemId: copied.created?.id ?? null, reviewedById: user.userId, reviewedAt: new Date(), reviewNote: '已创建独立平台题副本' } })
  return { ...serialize(updated), copiedProblemId: copied.created?.id ?? null, skippedFiles: copied.skippedFiles, testdataOperationId: copied.testdataOperationId }
}
