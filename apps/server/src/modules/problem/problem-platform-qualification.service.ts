import crypto from 'crypto'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { isPlatformManager } from './problem.access'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'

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
  const [statementCount, readiness] = await Promise.all([
    prisma.problemStatement.count({ where: { problemId, type: 'statement', isVisible: true, OR: [{ content: { not: null } }, { fileUrl: { not: null } }] } }),
    getLocalJudgeReadiness(problemId),
  ])
  const checks = [
    { code: 'STATEMENT_READY', passed: statementCount > 0, message: statementCount > 0 ? '题面已准备' : '缺少可见题面' },
    ...readiness.checks.map(check => ({ code: check.code, passed: check.passed, message: check.passed ? '检查通过' : '评测条件未满足' })),
  ]
  const qualified = checks.every(check => check.passed) && !readiness.pending
  const status = qualified ? 'qualified' : readiness.pending ? 'checking' : 'rejected'
  const now = new Date()
  const snapshot = {
    problemUpdatedAt: problem.updatedAt.toISOString(),
    problemStatus: problem.status,
    statementCount,
    readiness: { pending: readiness.pending, ready: readiness.ready },
  }
  const row = await prisma.platformProblemQualification.upsert({
    where: { problemId },
    create: { id: crypto.randomUUID(), problemId, revision: 1, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now },
    update: { revision: { increment: 1 }, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now, expiresAt: null },
  })
  return serialize(row)
}
