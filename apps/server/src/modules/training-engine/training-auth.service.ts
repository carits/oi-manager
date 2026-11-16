import { prisma } from '../../prisma'
import { hasOrganizationCapability, hasTeamCapability, resolveOrganizationAuthorization } from '../authorization/capabilities'

export function isTeamAdmin(userId: number, teamId: number): Promise<boolean> {
  return hasTeamCapability(userId, teamId, 'contest.manage')
}

export async function isTeamMember(userId: number, teamId: number): Promise<boolean> {
  const [user, team, membership] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.team.findUnique({ where: { id: teamId }, select: { scope: true } }),
    prisma.teamMember.findFirst({ where: { teamId, userId, status: 'active' }, select: { id: true } }),
  ])
  if (team?.scope === 'campus' && ['super_admin', 'platform_admin'].includes(user?.role || '')) return true
  return Boolean(membership)
}

export function isOrganizationContestAdmin(userId: number, organizationId: number, createdBy?: number): Promise<boolean> {
  return hasOrganizationCapability(userId, organizationId, 'contest.manage', { resourceCreatedByUserId: createdBy })
}

export async function isOrganizationMember(userId: number, organizationId: number): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
  if (!user) return false
  if (['super_admin', 'platform_admin'].includes(user.role)) return true
  return Boolean(await resolveOrganizationAuthorization(userId, organizationId))
}

/** Shared by data-status/context code without importing the training engine
 * itself (which would create a readiness-service module cycle). */
export async function canAccessTrainingSession(userId: number, session: { id: number; teamId: number | null; organizationId: number | null; createdBy: string }) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } })
  if (!user || user.status !== 'active') return false
  if (['super_admin', 'platform_admin'].includes(user.role) || session.createdBy === String(userId)) return true
  if (session.teamId && await isTeamAdmin(userId, session.teamId)) return true
  if (session.organizationId && await isOrganizationContestAdmin(userId, session.organizationId, Number(session.createdBy))) return true
  const participant = await prisma.trainingSessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId: session.id, userId } },
    select: { status: true, accessRevokedAt: true },
  })
  return participant?.status === 'active' && !participant.accessRevokedAt
}
