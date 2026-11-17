import { prisma } from '../../prisma'
import { hasOrganizationCapability } from '../authorization/capabilities'

export class GuardianApplicationError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message)
    this.name = 'GuardianApplicationError'
  }
}

const fail = (status: number, code: string, message: string): never => { throw new GuardianApplicationError(status, code, message) }
const iso = (value: Date | null | undefined) => value ? value.toISOString() : null

async function expireLinks() {
  const now = new Date()
  await prisma.guardianLink.updateMany({
    where: { status: { in: ['pending', 'active'] }, expiresAt: { lte: now } },
    data: { status: 'expired' },
  })
}

function serialize(link: any) {
  return {
    id: link.id,
    organizationId: link.organizationId,
    organizationName: link.Organization.name,
    learner: {
      id: link.Learner.id,
      username: link.Learner.username,
      displayName: link.Learner.OrganizationMembership?.find((membership: any) =>
        membership.organizationId === link.organizationId && membership.memberRole === 'student'
        && membership.status === 'active')?.StudentProfile?.name || link.Learner.username,
    },
    status: link.status,
    verificationMethod: link.verificationMethod ?? null,
    verifiedAt: iso(link.verifiedAt),
    expiresAt: iso(link.expiresAt),
    createdAt: link.createdAt.toISOString(),
    updatedAt: link.updatedAt.toISOString(),
  }
}

const linkInclude = {
  Organization: { select: { name: true, status: true } },
  Learner: {
    select: {
      id: true, username: true,
      OrganizationMembership: {
        where: { status: 'active', memberRole: 'student' },
        select: { organizationId: true, memberRole: true, status: true, StudentProfile: { select: { name: true } } },
      },
    },
  },
} as const

export async function listGuardianLinks(userId: number) {
  await expireLinks()
  const links = await prisma.guardianLink.findMany({
    where: { guardianUserId: userId }, include: linkInclude, orderBy: { updatedAt: 'desc' },
  })
  return { items: links.map(serialize), checkedAt: new Date().toISOString() }
}

export async function listOrganizationGuardianLinks(actorUserId: number, organizationId: number) {
  const canManage = await hasOrganizationCapability(actorUserId, organizationId, 'membership.manage.students', { requireMembership: true })
  if (!canManage) fail(403, 'GUARDIAN_LINK_FORBIDDEN', '无权查看当前组织的监护关系')
  await expireLinks()
  const links = await prisma.guardianLink.findMany({
    where: { organizationId }, include: { ...linkInclude, Guardian: { select: { id: true, username: true } } }, orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
  })
  return { items: links.map(link => ({ ...serialize(link), guardian: { id: link.Guardian.id, username: link.Guardian.username } })), checkedAt: new Date().toISOString() }
}

export async function requestGuardianLink(userId: number, body: { organizationId: number; learnerUsername: string; verificationMethod: string }) {
  const organization = await prisma.organization.findFirst({ where: { id: body.organizationId, status: 'active' }, select: { id: true } })
  if (!organization) fail(404, 'GUARDIAN_ORGANIZATION_NOT_FOUND', '组织不存在或已停用')
  const learner = await prisma.user.findUnique({
    where: { username: body.learnerUsername.trim() },
    select: { id: true, username: true, OrganizationMembership: { where: { organizationId: body.organizationId, status: 'active', memberRole: 'student' }, select: { id: true, StudentProfile: { select: { name: true } } }, take: 1 } },
  })
  if (!learner) throw new GuardianApplicationError(404, 'GUARDIAN_LEARNER_NOT_FOUND', '未找到该组织中的学生')
  const membership = learner.OrganizationMembership[0]
  if (!membership || !membership.StudentProfile) fail(404, 'GUARDIAN_LEARNER_NOT_FOUND', '未找到该组织中的学生')
  if (learner.id === userId) fail(422, 'GUARDIAN_SELF_LINK_FORBIDDEN', '不能把自己设置为被监护人')
  const existing = await prisma.guardianLink.findUnique({ where: { guardianUserId_learnerUserId_organizationId: { guardianUserId: userId, learnerUserId: learner.id, organizationId: body.organizationId } } })
  const link = existing
    ? await prisma.guardianLink.update({ where: { id: existing.id }, data: { status: 'pending', verificationMethod: body.verificationMethod, verifiedByUserId: null, verifiedAt: null, revokedAt: null, revokeReason: null }, include: linkInclude })
    : await prisma.guardianLink.create({ data: { guardianUserId: userId, learnerUserId: learner.id, organizationId: body.organizationId, status: 'pending', verificationMethod: body.verificationMethod }, include: linkInclude })
  return serialize(link)
}

export async function decideGuardianLink(actorUserId: number, linkId: number, body: { status: 'active' | 'revoked'; reason?: string; expectedUpdatedAt?: string }) {
  const link = await prisma.guardianLink.findUnique({ where: { id: linkId }, include: linkInclude })
  if (!link) throw new GuardianApplicationError(404, 'GUARDIAN_LINK_NOT_FOUND', '监护关系不存在')
  if (!link.Organization) fail(404, 'GUARDIAN_LINK_NOT_FOUND', '组织不存在')
  const guardianOwns = link.guardianUserId === actorUserId
  const canManage = await hasOrganizationCapability(actorUserId, link.organizationId, 'membership.manage.students', { requireMembership: true })
  if (!guardianOwns && !canManage) fail(403, 'GUARDIAN_LINK_FORBIDDEN', '无权处理该监护关系')
  if (body.status === 'active' && !canManage) fail(403, 'GUARDIAN_LINK_APPROVAL_REQUIRED', '监护关系需要组织管理者确认')
  if (!['pending', 'active'].includes(link.status) && body.status === 'active') fail(409, 'GUARDIAN_LINK_STATE_CONFLICT', '该监护关系已不能确认')
  if (body.expectedUpdatedAt && link.updatedAt.toISOString() !== body.expectedUpdatedAt) fail(409, 'GUARDIAN_LINK_STALE', '监护关系已被其他人修改，请刷新后重试')
  const where: any = { id: linkId, updatedAt: link.updatedAt }
  if (body.status === 'active') where.status = 'pending'
  else if (!guardianOwns) where.status = { in: ['pending', 'active'] }
  const result = await prisma.guardianLink.updateMany({ where, data: body.status === 'active' ? { status: 'active', verifiedByUserId: actorUserId, verifiedAt: new Date(), revokedAt: null, revokeReason: null } : { status: 'revoked', revokedAt: new Date(), revokeReason: body.reason?.trim().slice(0, 500) || null } })
  if (result.count !== 1) fail(409, 'GUARDIAN_LINK_STALE', '监护关系已被其他人修改，请刷新后重试')
  return serialize(await prisma.guardianLink.findUniqueOrThrow({ where: { id: linkId }, include: linkInclude }))
}

export async function getGuardianOverview(actorUserId: number, linkId: number) {
  await expireLinks()
  const link = await prisma.guardianLink.findFirst({ where: { id: linkId, guardianUserId: actorUserId, status: 'active', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, include: linkInclude })
  if (!link) throw new GuardianApplicationError(403, 'GUARDIAN_OVERVIEW_FORBIDDEN', '监护关系未确认或已失效')
  if (!link.Organization) fail(403, 'GUARDIAN_OVERVIEW_FORBIDDEN', '组织不存在')
  const learnerMembership = await prisma.organizationMembership.findFirst({
    where: { organizationId: link.organizationId, userId: link.learnerUserId, status: 'active', memberRole: 'student' },
    select: { id: true },
  })
  if (link.Organization.status !== 'active' || !learnerMembership) {
    fail(403, 'GUARDIAN_OVERVIEW_FORBIDDEN', '孩子已不在当前组织中，暂时无法查看学习概览')
  }
  const recipientRows = await prisma.assignmentRecipient.findMany({ where: { userId: link.learnerUserId, Assignment: { organizationId: link.organizationId, status: { not: 'CANCELLED' } } }, include: { Assignment: { select: { id: true, title: true, status: true, dueAt: true, closeAt: true, Problems: { where: { removedAt: null }, select: { id: true, required: true } } } } }, orderBy: { Assignment: { dueAt: 'desc' } }, take: 30 })
  const assignments = await Promise.all(recipientRows.map(async row => {
    const requiredIds = row.Assignment.Problems.filter(p => p.required).map(p => p.id)
    const completed = requiredIds.length ? await prisma.assignmentProblemProgress.count({ where: { recipientId: row.id, assignmentProblemId: { in: requiredIds }, OR: [{ completedAt: { not: null } }, { manualCompletedAt: { not: null } }] } }) : 0
    return { id: row.Assignment.id, title: row.Assignment.title, status: String(row.Assignment.status), dueAt: row.dueAtEffective.toISOString(), closeAt: row.closeAtEffective.toISOString(), completedRequired: completed, requiredCount: requiredIds.length, completionPercent: requiredIds.length ? Math.round(completed * 100 / requiredIds.length) : 100, isComplete: completed >= requiredIds.length }
  }))
  const feedback = await prisma.assignmentFeedback.findMany({ where: { recipientId: { in: recipientRows.map(row => row.id) }, visibility: 'recipient' }, include: { Assignment: { select: { id: true, title: true } } }, orderBy: { createdAt: 'desc' }, take: 10 })
  const activeSessions = await prisma.trainingSessionParticipant.count({ where: { userId: link.learnerUserId, status: 'active', Session: { organizationId: link.organizationId } } })
  const completedStages = await prisma.trainingSessionRound.count({ where: { lifecycle: 'ENDED', Session: { organizationId: link.organizationId, Participants: { some: { userId: link.learnerUserId, status: 'active' } } } } })
  return { link: serialize(link), assignments, training: { activeSessions, completedStages }, recentFeedback: feedback.map(item => ({ id: item.id, assignmentId: item.Assignment.id, assignmentTitle: item.Assignment.title, content: item.content, createdAt: item.createdAt.toISOString() })), checkedAt: new Date().toISOString() }
}
