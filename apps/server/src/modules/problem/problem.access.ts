import type { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import type { NextFunction, Response } from 'express'
import { prisma } from '../../prisma'
import type { AuthRequest } from '../../middleware/auth'
import { requestHasOrganizationCapability } from '../authorization/capabilities'
import { canUseProblem, canViewProblem, canModifyProblem, isPlatformManager, type ProblemAccessAction, type ProblemAccessRecord } from './problem.authorization'
import { findPrimaryUsableProblem } from './problem.identity'
import { resolveProblemContributorAccess, ProblemContributorAccessError } from './problem-contributor-access'
export * from './problem.authorization'
const isOrganizationContext = (user: JwtPayload) => Boolean(user.organizationId)

export async function hasPlatformProblemAccessGrant(
  user: JwtPayload,
  problemId: number,
  client: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  if (!user.organizationId || !requestHasOrganizationCapability(user, 'problem.create')) return false
  const grant = await client.platformProblemAccessGrant.findUnique({
    where: { problemId_organizationId: { problemId, organizationId: user.organizationId } },
    select: { id: true },
  })
  return Boolean(grant)
}

export async function getGrantedPlatformProblemIds(
  user: JwtPayload,
  problemIds: number[],
  client: Prisma.TransactionClient = prisma,
): Promise<Set<number>> {
  if (!problemIds.length || !user.organizationId || !requestHasOrganizationCapability(user, 'problem.create')) {
    return new Set()
  }
  const grants = await client.platformProblemAccessGrant.findMany({
    where: { organizationId: user.organizationId, problemId: { in: [...new Set(problemIds)] } },
    select: { problemId: true },
  })
  return new Set(grants.map(item => item.problemId))
}

function needsPlatformGrantCheck(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  return problem.libraryScope === 'platform'
    && problem.status === 'published'
    && problem.visibility !== 'public'
    && !isPlatformManager(user.accountRole)
    && Boolean(user.organizationId)
    && requestHasOrganizationCapability(user, 'problem.create')
}

export async function canViewProblemAsync(
  user: JwtPayload,
  problem: ProblemAccessRecord,
  client: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  if (!needsPlatformGrantCheck(user, problem)) return canViewProblem(user, problem)
  const hasPlatformGrant = await hasPlatformProblemAccessGrant(user, problem.id, client)
  return canViewProblem(user, problem, { hasPlatformGrant })
}

export async function canUseProblemAsync(
  user: JwtPayload,
  problem: ProblemAccessRecord,
  client: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  if (!needsPlatformGrantCheck(user, problem)) return canUseProblem(user, problem)
  const hasPlatformGrant = await hasPlatformProblemAccessGrant(user, problem.id, client)
  return canUseProblem(user, problem, { hasPlatformGrant })
}

async function hasActivityProblemReadAccess(
  user: JwtPayload,
  problem: ProblemAccessRecord,
  client: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  if (problem.targetPendingTransferId || problem.migratedToProblemId || problem.status !== 'published') return false
  if (problem.libraryScope === 'platform' && problem.visibility === 'public') return true
  if (!user.organizationId) return false
  if (problem.organizationId !== null && problem.organizationId !== user.organizationId) return false

  const now = new Date()
  const trainingGrant = await client.trainingRoundProblemAssignment.findFirst({
    where: {
      active: true,
      SessionProblem: {
        problemId: problem.id,
        Session: { organizationId: user.organizationId },
      },
      Round: {
        lifecycle: { not: 'PENDING' },
        OR: [
          { lifecycle: 'ENDED' },
          { problemIdVisible: true },
          { problemIdVisible: null, Session: { problemIdVisible: true } },
        ],
      },
      Group: {
        status: 'active',
        Members: {
          some: {
            status: 'confirmed',
            Participant: {
              userId: user.userId,
              status: 'active',
              accessRevokedAt: null,
            },
          },
        },
      },
    },
    select: { id: true },
  })
  if (trainingGrant) return true

  const contestGrant = await client.contestProblem.findFirst({
    where: {
      canonicalProblemId: problem.id,
      Contest: {
        organizationId: user.organizationId,
        status: { not: 'draft' },
        AND: [
          {
            OR: [
              { startAt: { lte: now } },
              { startAt: null, contestDate: { lte: now } },
            ],
          },
          {
            OR: [
              { problemIdVisible: true },
              { status: 'ended' },
              { endAt: { lte: now } },
            ],
          },
          {
            OR: [
              { ContestParticipant: { some: { userId: String(user.userId), accessStatus: 'active', accessRevokedAt: null } } },
              { teamId: null },
              { Team: { TeamMember: { some: { userId: user.userId, status: 'active' } } } },
            ],
          },
        ],
      },
    },
    select: { id: true },
  })
  if (contestGrant) return true

  const assignmentGrant = await client.assignmentProblem.findFirst({
    where: {
      problemId: problem.id,
      removedAt: null,
      Assignment: {
        organizationId: user.organizationId,
        problemIdVisible: true,
        status: { notIn: ['SCHEDULED', 'CANCELLED'] },
        Recipients: { some: { userId: user.userId } },
      },
    },
    select: { id: true },
  })
  return Boolean(assignmentGrant)
}

export async function canReadProblem(user: JwtPayload, problem: ProblemAccessRecord) {
  if (await canViewProblemAsync(user, problem)) return true
  if (await hasActivityProblemReadAccess(user, problem)) return true
  try {
    await resolveProblemContributorAccess(user, String(problem.id))
    return true
  } catch (error) {
    if (!(error instanceof ProblemContributorAccessError)) throw error
    return false
  }
}

export async function findAccessibleProblem(user: JwtPayload, id: number, action: ProblemAccessAction = 'view') {
  const problem = await prisma.problem.findUnique({ where: { id } })
  if (!problem) return null
  const allowed = action === 'use'
    ? await canUseProblemAsync(user, problem)
    : action === 'view'
      ? await canViewProblemAsync(user, problem)
      : canModifyProblem(user, problem)
  if (!allowed && action === 'view') {
    if (await hasActivityProblemReadAccess(user, problem)) return problem
    try { await resolveProblemContributorAccess(user, String(id)); return problem }
    catch (error) { if (!(error instanceof ProblemContributorAccessError)) throw error }
  }
  return allowed ? problem : null
}

export async function findUsableProblemByExternalId(user: JwtPayload, platform: string, problemId: string) {
  return findPrimaryUsableProblem(user, platform, problemId)
}

export function requireSchoolStaff(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ success: false, message: '未登录' })
  if (!isOrganizationContext(req.user)) return res.status(403).json({ success: false, code: 'ORGANIZATION_REQUIRED', message: '请从校园身份进入' })
  if (!requestHasOrganizationCapability(req.user, 'problem.create')) return res.status(403).json({ success: false, code: 'TEACHER_ONLY', message: '校内题库仅对教师开放' })
  next()
}
