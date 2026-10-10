import type { Prisma } from '@prisma/client'
import crypto from 'node:crypto'
import { prisma } from '../../../prisma'
import { notificationService } from '../../notification/notification.service'
import {
  listTrainingParticipantCandidates,
  type TrainingJoinAction,
} from '../../training-engine/application/training-roster.service'
import {
  canManageContest,
  isOrganizationMember,
  isTeamMember,
} from '../contest.helpers'
import { ContestCrudError } from '../contest.errors'

type ContestScope = { organizationId: number | null; teamId: number | null }
export type ContestParticipantIntent = { userId: number; requestedAction: TrainingJoinAction }

function fail(statusCode: number, code: string, message: string): never {
  throw new ContestCrudError(statusCode, code, message)
}

export async function listContestParticipantCandidates(
  actorUserId: number,
  input: { organizationId?: number | null; teamId?: number | null; teamIds?: number[]; query?: string; selectedUserIds?: number[] },
) {
  try {
    return await listTrainingParticipantCandidates(actorUserId, input)
  } catch (error: any) {
    fail(error.statusCode || 422, error.code || 'CONTEST_PARTICIPANT_QUERY_FAILED', error.message || '参赛学生加载失败')
  }
}

export async function validateContestParticipantIntents(
  actorUserId: number,
  scope: ContestScope,
  intents: ContestParticipantIntent[],
  sourceTeamIds: number[] = [],
) {
  if (!intents.length) fail(422, 'CONTEST_PARTICIPANT_REQUIRED', '校园私有比赛至少需要一名参赛学生或待邀请学生')
  const userIds = intents.map(item => item.userId)
  if (new Set(userIds).size !== userIds.length) fail(422, 'CONTEST_PARTICIPANT_DUPLICATED', '同一学生不能重复加入参赛名单')
  const candidates = await listContestParticipantCandidates(actorUserId, {
    organizationId: scope.organizationId,
    teamId: scope.teamId,
    teamIds: [...new Set([...(sourceTeamIds || []), ...(scope.teamId ? [scope.teamId] : [])])],
    selectedUserIds: userIds,
  })
  const byUser = new Map(candidates.items.map(item => [item.userId, item]))
  if (byUser.size !== userIds.length) fail(422, 'CONTEST_PARTICIPANT_OUT_OF_SCOPE', '参赛名单中包含当前校园或团队以外的学生')
  for (const intent of intents) {
    const candidate = byUser.get(intent.userId)!
    if (candidate.action !== intent.requestedAction) {
      fail(409, 'CONTEST_PARTICIPANT_ACTION_CHANGED', `学生“${candidate.displayName}”的加入方式已变化，请重新确认`)
    }
  }
  return byUser
}

export async function materializeContestParticipantIntents(
  tx: Prisma.TransactionClient,
  input: {
    contestId: number
    actorUserId: number
    organizationId: number | null
    contestEndAt: Date
    intents: ContestParticipantIntent[]
  },
) {
  const invitationExpiresAt = new Date(Math.min(Date.now() + 14 * 24 * 3600_000, input.contestEndAt.getTime()))
  for (const intent of input.intents) {
    if (intent.requestedAction === 'INVITE') {
      await tx.contestInvitation.create({
        data: {
          id: crypto.randomUUID(),
          contestId: input.contestId,
          inviteeUserId: intent.userId,
          invitedBy: input.actorUserId,
          expiresAt: invitationExpiresAt,
        },
      })
      continue
    }
    await tx.contestParticipant.create({
      data: {
        id: crypto.randomUUID(),
        contestId: input.contestId,
        userId: String(intent.userId),
        userType: 'student',
        organizationIdSnapshot: input.organizationId === null ? null : String(input.organizationId),
        accessStatus: 'active',
        accessSource: 'direct',
      },
    })
  }
}

export async function notifyContestInvitees(contestId: number) {
  const contest = await prisma.contest.findUnique({
    where: { id: contestId },
    select: {
      title: true,
      organizationId: true,
      Team: { select: { scope: true, organizationId: true } },
      ContestInvitation: { where: { status: 'pending' } },
    },
  })
  if (!contest) return
  const organizationId = contest.organizationId || contest.Team?.organizationId || null
  await Promise.all(contest.ContestInvitation.map(invitation => notificationService.create({
    userId: invitation.inviteeUserId,
    contextType: organizationId ? 'organization' : 'account',
    organizationId,
    type: 'contest_invitation',
    title: '比赛邀请',
    body: `你收到了“${contest.title}”的参赛邀请`,
    href: '/account/notifications',
    sourceType: 'contest_invitation',
    sourceId: invitation.id,
  })))
}

export async function actOnContestInvitation(userId: number, invitationId: string, action: 'ACCEPT' | 'REJECT') {
  const invitation = await prisma.contestInvitation.findUnique({
    where: { id: invitationId },
    include: {
      Contest: {
        select: {
          id: true,
          teamId: true,
          organizationId: true,
          createdBy: true,
          scope: true,
          endAt: true,
          Team: { select: { organizationId: true } },
        },
      },
    },
  })
  if (!invitation || invitation.inviteeUserId !== userId) fail(404, 'CONTEST_INVITATION_NOT_FOUND', '比赛邀请不存在')
  if (invitation.status !== 'pending' || invitation.expiresAt <= new Date() || !invitation.Contest.endAt || invitation.Contest.endAt <= new Date()) {
    fail(409, 'CONTEST_INVITATION_EXPIRED', '比赛邀请已经失效')
  }
  if (!await canManageContest(invitation.invitedBy, { ...invitation.Contest, createdBy: invitation.Contest.createdBy || null })) {
    fail(409, 'CONTEST_INVITATION_EXPIRED', '邀请人已无权管理该比赛')
  }
  if (action === 'REJECT') {
    return prisma.contestInvitation.update({
      where: { id: invitation.id },
      data: { status: 'rejected', rejectedAt: new Date() },
      select: { id: true, status: true },
    })
  }
  const organizationId = invitation.Contest.organizationId || invitation.Contest.Team?.organizationId || null
  const scopeValid = organizationId
    ? await isOrganizationMember(userId, organizationId)
    : invitation.Contest.teamId ? await isTeamMember(userId, invitation.Contest.teamId) : false
  if (!scopeValid) fail(403, 'CONTEST_INVITATION_SCOPE_INVALID', '你已不具备该比赛的参赛资格')

  return prisma.$transaction(async tx => {
    const existing = await tx.contestParticipant.findFirst({
      where: { contestId: invitation.contestId, userId: String(userId) },
      orderBy: { joinedAt: 'asc' },
    })
    if (existing) {
      await tx.contestParticipant.update({
        where: { id: existing.id },
        data: { accessStatus: 'active', accessSource: 'invitation', accessRevokedAt: null },
      })
    } else {
      await tx.contestParticipant.create({
        data: {
          id: crypto.randomUUID(),
          contestId: invitation.contestId,
          userId: String(userId),
          userType: 'student',
          organizationIdSnapshot: organizationId === null ? null : String(organizationId),
          accessStatus: 'active',
          accessSource: 'invitation',
        },
      })
    }
    return tx.contestInvitation.update({
      where: { id: invitation.id },
      data: { status: 'accepted', acceptedAt: new Date() },
      select: { id: true, status: true },
    })
  })
}
