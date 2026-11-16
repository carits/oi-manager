import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { isPlatformManager } from './problem.access'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { parseJudgeConfig, resolveJudgeMode } from './problem.hack.service'

export class PlatformQualificationError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly data?: unknown) { super(message) }
}

function requirePlatformManager(user: JwtPayload) {
  if (!isPlatformManager(user.accountRole)) throw new PlatformQualificationError(403, 'PLATFORM_MANAGER_REQUIRED', '只有平台管理员可以管理平台题资格')
}

async function loadPlatformProblem(problemId: number) {
  const problem = await prisma.problem.findUnique({ where: { id: problemId }, select: { id: true, libraryScope: true, updatedAt: true, status: true } })
  if (!problem || problem.libraryScope !== 'platform') throw new PlatformQualificationError(404, 'PROBLEM_NOT_FOUND', '平台题不存在')
  return problem
}

/**
 * Qualification is also the publication gate. Keep the evaluator identity in
 * the qualification snapshot so a later program switch makes the qualification
 * stale instead of silently changing what a published platform problem runs.
 */
export async function collectPlatformEvaluatorChecks(problemId: number) {
  const [problem, config, crossChecks] = await Promise.all([
    prisma.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true } }),
    prisma.problemHackConfig.findUnique({ where: { problemId }, select: { revision: true, standardProgramVersionId: true, validatorProgramVersionId: true, classifierProgramVersionId: true } }),
    prisma.problemStandardCrossCheck.findMany({ where: { problemId, status: 'active' }, orderBy: { orderIndex: 'asc' }, include: { Program: { select: { id: true, kind: true, status: true, currentVersionId: true } }, Version: { select: { id: true, compileStatus: true, lifecycleStatus: true, sourceSha256: true } } } }),
  ])
  const mode = resolveJudgeMode(parseJudgeConfig(problem?.judgeConfig || null))
  const pointers = [
    { name: 'standard', id: config?.standardProgramVersionId, required: true },
    { name: 'validator', id: config?.validatorProgramVersionId, required: true },
    { name: 'classifier', id: config?.classifierProgramVersionId, required: mode === 'oi' },
  ]
  const versionIds = pointers.map(item => item.id).filter(Boolean).map(item => Number(item))
  const versions = await prisma.problemJudgeProgramVersion.findMany({ where: { id: { in: versionIds }, problemId: String(problemId) }, include: { Program: { select: { id: true, kind: true, status: true, currentVersionId: true } } } })
  const byId = new Map(versions.map(item => [item.id, item]))
  const identity: Record<string, unknown> = { hackConfigRevision: config?.revision ?? null, mode }
  const checks = pointers.map(pointer => {
    const version = pointer.id ? byId.get(Number(pointer.id)) : undefined
    const passed = Boolean(version && version.Program.kind === pointer.name && version.Program.status === 'active' && version.Program.currentVersionId === String(version.id) && version.compileStatus === 'passed' && ['active', 'verified'].includes(version.lifecycleStatus))
    if (version) identity[pointer.name] = { programId: version.Program.id, versionId: version.id, sourceSha256: version.sourceSha256 }
    return { code: `${pointer.name.toUpperCase()}_PROGRAM_READY`, passed: pointer.required ? passed : !pointer.id || passed, message: passed ? `${pointer.name} 程序已固定` : pointer.required ? `缺少已固定的 ${pointer.name} 程序版本` : `${pointer.name} 程序未固定` }
  })
  const crossChecksValid = crossChecks.length <= 2 && crossChecks.every(item => item.Program.kind === 'standard' && item.Program.status === 'active' && item.Program.currentVersionId !== String(item.Version.id) && item.Version.compileStatus === 'passed' && ['active', 'verified'].includes(item.Version.lifecycleStatus))
  identity.crossChecks = crossChecks.map(item => ({ programId: item.programId, versionId: item.versionId, sourceSha256: item.Version.sourceSha256, orderIndex: item.orderIndex }))
  checks.push({ code: 'STANDARD_CROSS_CHECKS_VALID', passed: crossChecksValid, message: crossChecksValid ? '交叉校验 Standard 配置有效' : '交叉校验 Standard 配置无效' })
  return { checks, identity }
}

function serialize(row: any) {
  return {
    id: row.id,
    problemId: row.problemId,
    revision: row.revision,
    status: row.status,
    snapshot: row.snapshot,
    checks: row.checks,
    reviewedById: row.reviewedById,
    reviewedAt: row.reviewedAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function getPlatformProblemQualification(user: JwtPayload, problemId: number) {
  requirePlatformManager(user)
  await loadPlatformProblem(problemId)
  const row = await prisma.platformProblemQualification.findUnique({ where: { problemId } })
  return row ? serialize(row) : null
}

export async function verifyPlatformProblemQualification(user: JwtPayload, problemId: number, expectedRevision?: number) {
  requirePlatformManager(user)
  const problem = await loadPlatformProblem(problemId)
  const current = await prisma.platformProblemQualification.findUnique({ where: { problemId } })
  if (expectedRevision !== undefined && expectedRevision !== (current?.revision || 0)) {
    throw new PlatformQualificationError(409, 'QUALIFICATION_STALE', '题目资格检查已被其他管理员更新，请刷新后重试')
  }
  const [statementCount, readiness, evaluator] = await Promise.all([
    prisma.problemStatement.count({ where: { problemId, type: 'statement', isVisible: true, OR: [{ content: { not: null } }, { fileUrl: { not: null } }] } }),
    getLocalJudgeReadiness(problemId),
    collectPlatformEvaluatorChecks(problemId),
  ])
  const checks = [
    { code: 'STATEMENT_READY', passed: statementCount > 0, message: statementCount > 0 ? '题面已准备' : '缺少可见题面' },
    ...readiness.checks.map(check => ({ code: check.code, passed: check.passed, message: check.passed ? '检查通过' : '评测条件未满足' })),
    ...evaluator.checks,
  ]
  const qualified = checks.every(check => check.passed) && !readiness.pending
  const status = qualified ? 'qualified' : readiness.pending ? 'checking' : 'rejected'
  const now = new Date()
  const snapshot = {
    problemUpdatedAt: problem.updatedAt.toISOString(),
    problemStatus: problem.status,
    statementCount,
    readiness: { pending: readiness.pending, ready: readiness.ready },
    evaluator: evaluator.identity as Prisma.InputJsonValue,
  }
  const row = await prisma.platformProblemQualification.upsert({
    where: { problemId },
    create: { id: crypto.randomUUID(), problemId, revision: 1, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now },
    update: { revision: { increment: 1 }, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now, expiresAt: null },
  })
  return serialize(row)
}
