import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../../prisma'
import { getAccountRole, isAdmin } from '../../../middleware/auth'
import { assertTrainingSessionContextForUser, canAccessSession, canManageSession } from '../training-engine.service'

export class TrainingMaterialError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message) }
}

export async function requireTrainingMaterialAccess(user: JwtPayload, sessionId: number, manage = false) {
  await assertTrainingSessionContextForUser(user, sessionId)
  const session = await prisma.trainingSession.findUnique({ where: { id: sessionId }, include: { Team: { select: { organizationId: true } } } })
  if (!session || !await canAccessSession(user.userId, session)) throw new TrainingMaterialError(404, '训练资料不存在')
  const organizationId = session.organizationId || session.Team?.organizationId || null
  if (!isAdmin(getAccountRole(user)!) && organizationId !== (user.organizationId ?? null)) {
    throw new TrainingMaterialError(404, '训练资料不存在')
  }
  const canManage = await canManageSession(user.userId, session)
  if (manage && !canManage) throw new TrainingMaterialError(403, '无权管理训练资料')
  if (canManage) return { canManage, available: true }
  const participant = await prisma.trainingSessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId, userId: user.userId } }, select: { id: true },
  })
  const membership = participant && await prisma.trainingRoundMember.findFirst({
    where: { participantId: participant.id, status: 'confirmed', Round: { sessionId, startedAt: { not: null } } },
    select: { id: true },
  })
  const historicalAccess = participant && !membership && await prisma.trainingRoundProblemAccess.findFirst({
    where: { participantId: participant.id, Round: { sessionId, startedAt: { not: null } } }, select: { id: true },
  })
  return { canManage, available: Boolean(membership || historicalAccess) }
}
