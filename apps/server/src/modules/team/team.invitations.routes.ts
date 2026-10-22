/**
 * Team Invitations Routes
 * 团队邀请处理路由（邀请列表、接受、拒绝）
 */

import { Router } from 'express'
import { authenticate, getMembershipType } from '../../middleware/auth'
import { teamService } from './team.service'
import { teamRepository } from './team.repository'
import { getUserDisplayName } from './team.utils'
import { asyncHandler } from '../../lib/asyncHandler'
import type { MemberType } from './team.types'
import { notificationService } from '../notification/notification.service'
import { processInvitation } from './application/team-route-operations.service'
import { TeamContracts } from '@oi-manager/contracts'
import { parseContractBody, sendContractData } from '../../lib/api-contract'

export const teamInvitationsRouter = Router()

function isOrganizationTeacherIdentity(user: { organizationRole?: string }) {
  return user.organizationRole === 'teacher' || user.organizationRole === 'school_principal' || user.organizationRole === 'organization_admin'
}

// ==================== 邀请列表 ====================

teamInvitationsRouter.get('/invitations', authenticate, asyncHandler(async (req, res) => {
  const user = (req as any).user!
  const userId = user.userId
  const userType = getMembershipType(user)
  const scope = teamService.getScopeForUser(user)

  const invitations = await teamRepository.findUserPendingInvites(userId, userType as MemberType, scope, scope === 'campus' ? user.organizationId : undefined)

  const formattedInvitations = await Promise.all(
    invitations.map(async (invite) => {
      const team = await teamRepository.findById(invite.teamId)
      const ownerMember = await teamRepository.findOwner(invite.teamId)
      const ownerName = ownerMember ? await getUserDisplayName(ownerMember.userId, ownerMember.userType as MemberType, scope, team?.organizationId || undefined) : '未知'

      let invitedByName = '未知'
      if (invite.invitedBy) {
        invitedByName = await getUserDisplayName(Number(invite.invitedBy), scope === 'personal' ? 'user' : 'teacher', scope, team?.organizationId || undefined)
      }

      return {
        id: invite.id,
        teamId: invite.teamId,
        teamName: team?.name || '',
        teamAvatar: team?.avatar,
        schoolName: team?.Organization?.name || '',
        memberCount: team?.TeamMember?.length || 0,
        ownerName,
        invitedBy: invitedByName,
        invitedAt: invite.joinedAt,
        role: invite.role,
        isPublic: team?.isPublic
      }
    })
  )

  sendContractData(res, TeamContracts.invitations, formattedInvitations)
}))

// ==================== 管理员团队列表 ====================

teamInvitationsRouter.get('/my-admin-teams', authenticate, asyncHandler(async (req, res) => {
  const user = (req as any).user!
  const userId = user.userId
  const userType = getMembershipType(user)
  const scope = teamService.getScopeForUser(user)

  const memberRecords = await teamRepository.findUserAdminTeams(userId, userType as MemberType, scope, scope === 'campus' ? user.organizationId : undefined)

  const teams = await Promise.all(
    memberRecords.map(async (record) => {
      const team = await teamRepository.findById(record.teamId)
      return team ? {
        id: team.id,
        name: team.name,
        avatar: team.avatar,
        description: team.description,
        isPublic: team.isPublic,
        school: team.Organization
      } : null
    })
  )

  res.json({ success: true, data: teams.filter(Boolean) })
}))

// ==================== 成员团队列表 ====================

teamInvitationsRouter.get('/my-member-teams', authenticate, asyncHandler(async (req, res) => {
  const user = (req as any).user!
  if (!isOrganizationTeacherIdentity(user)) {
    return res.json({ success: true, data: [] })
  }

  const memberRecords = await teamRepository.findUserMemberTeams(user.userId, 'teacher', 'campus', user.organizationId)

  const teams = await Promise.all(
    memberRecords.map(async (record) => {
      const team = await teamRepository.findById(record.teamId)
      return team ? {
        id: team.id,
        name: team.name,
        avatar: team.avatar,
        description: team.description,
        isPublic: team.isPublic,
        school: team.Organization
      } : null
    })
  )

  res.json({ success: true, data: teams.filter(Boolean) })
}))

// ==================== 管理员邀请处理 ====================

teamInvitationsRouter.get('/admin-invitations', authenticate, asyncHandler(async (req, res) => {
  const user = (req as any).user!
  const userId = user.userId
  const userType = getMembershipType(user)
  const scope = teamService.getScopeForUser(user)
  const requestedOrganizationId = typeof req.query.organizationId === 'string' && req.query.organizationId ? req.query.organizationId : undefined
  const organizationId = scope === 'campus' ? user.organizationId : undefined
  if (requestedOrganizationId && requestedOrganizationId !== String(organizationId)) {
    return res.status(403).json({ success: false, message: '无权查看其他学校的团队邀请' })
  }

  const invitations = await teamRepository.findUserAdminInvites(userId, userType as MemberType, scope, organizationId)

  const invitationsWithOwner = await Promise.all(
    invitations.map(async (invite) => {
      const team = await teamRepository.findById(invite.teamId)
      const ownerMember = await teamRepository.findOwner(invite.teamId)
      const ownerName = ownerMember ? await getUserDisplayName(ownerMember.userId, ownerMember.userType as MemberType, scope, team?.organizationId || undefined) : '未知'

      return {
        id: invite.id,
        teamId: invite.teamId,
        teamName: team?.name || '',
        schoolName: team?.Organization?.name || '',
        memberCount: team?.TeamMember?.length || 0,
        ownerName,
        invitedAt: invite.joinedAt
      }
    })
  )

  sendContractData(res, TeamContracts.adminInvitations, invitationsWithOwner)
}))

teamInvitationsRouter.post('/admin-invitations/:invitationId/accept', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  const isMyInvitation = invitation.userId === user.userId
  if (!isMyInvitation) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.status !== 'pending') {
    return res.status(400).json({ success: false, message: '邀请已处理' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  await teamRepository.updateMemberStatus(invitationId, 'active')
  sendContractData(res, TeamContracts.respondInvitation, { message: '已加入团队' })
}))

teamInvitationsRouter.post('/admin-invitations/:invitationId/reject', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  const isMyInvitation = invitation.userId === user.userId
  if (!isMyInvitation) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.status !== 'pending') {
    return res.status(400).json({ success: false, message: '邀请已处理' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  await teamRepository.deleteMember(invitationId)
  sendContractData(res, TeamContracts.respondInvitation, { message: '已拒绝邀请' })
}))

// ==================== 成员邀请处理 ====================

teamInvitationsRouter.get('/member-invitations', authenticate, asyncHandler(async (req, res) => {
  const user = (req as any).user!

  if (!isOrganizationTeacherIdentity(user)) {
    return res.json({ success: true, data: [] })
  }

  const invitations = await teamRepository.findUserMemberInvites(user.userId, 'teacher', 'campus', user.organizationId)

  const invitationsWithOwner = await Promise.all(
    invitations.map(async (invite) => {
      const ownerMember = await teamRepository.findOwner(invite.teamId)
      const ownerName = ownerMember ? await getUserDisplayName(ownerMember.userId, ownerMember.userType as MemberType, 'campus') : '未知'
      const team = await teamRepository.findById(invite.teamId)

      return {
        id: invite.id,
        teamId: invite.teamId,
        teamName: team?.name || '',
        schoolName: team?.Organization?.name || '',
        memberCount: team?.TeamMember?.length || 0,
        ownerName,
        invitedAt: invite.joinedAt,
        type: 'member'
      }
    })
  )

  sendContractData(res, TeamContracts.memberInvitations, invitationsWithOwner)
}))

teamInvitationsRouter.post('/member-invitations/:invitationId/accept', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  if (!isOrganizationTeacherIdentity(user)) {
    return res.status(400).json({ success: false, message: '只有教师可以处理成员邀请' })
  }

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation || invitation.userId !== user.userId) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.status !== 'pending') {
    return res.status(400).json({ success: false, message: '邀请已处理' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  await teamRepository.updateMemberStatus(invitationId, 'active')
  sendContractData(res, TeamContracts.respondInvitation, { message: '已加入团队' })
}))

teamInvitationsRouter.post('/member-invitations/:invitationId/reject', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  if (!isOrganizationTeacherIdentity(user)) {
    return res.status(400).json({ success: false, message: '只有教师可以处理成员邀请' })
  }

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation || invitation.userId !== user.userId) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.status !== 'pending') {
    return res.status(400).json({ success: false, message: '邀请已处理' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  await teamRepository.deleteMember(invitationId)
  sendContractData(res, TeamContracts.respondInvitation, { message: '已拒绝邀请' })
}))

// ==================== 统一邀请处理 ====================

teamInvitationsRouter.post('/invitations/:invitationId/accept', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  const userId = user.userId
  const userType = getMembershipType(user)

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation || invitation.userId !== userId) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.invitedBy === null) {
    return res.status(400).json({ success: false, message: '这是申请记录，应使用申请审批接口' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  const team = await teamRepository.findById(invitation.teamId)

  const callerType = getMembershipType(user)
  try {
    await processInvitation({
      invitationId, teamId: String(invitation.teamId), userId: String(userId),
      userType: invitation.userType as MemberType,
      operatorType: callerType as MemberType,
      accepted: true,
    })
    await notificationService.markSourceRead(userId, team!.scope as any, 'team_invitation', invitationId)
    if (invitation.invitedBy) {
      await notificationService.createInvitationResponse({
        recipientId: Number(invitation.invitedBy),
        scope: team!.scope as any,
        invitationId,
        teamId: invitation.teamId,
        teamName: team!.name,
        memberId: invitation.userId,
        memberType: invitation.userType as MemberType,
        accepted: true,
        organizationId: team!.organizationId || undefined
      })
    }
    sendContractData(res, TeamContracts.respondInvitation, { message: '已加入团队' })
  } catch (error) {
    if (error instanceof Error && error.message === 'ALREADY_PROCESSED') {
      return res.status(400).json({ success: false, message: '邀请已处理' })
    }
    throw error
  }
}))
teamInvitationsRouter.post('/invitations/:invitationId/reject', authenticate, asyncHandler(async (req, res) => {
  const { invitationId } = req.params
  parseContractBody(TeamContracts.respondInvitation, req.body || {})
  const user = (req as any).user!

  const userId = user.userId

  const invitation = await teamRepository.findMemberById(invitationId)

  if (!invitation || invitation.userId !== userId) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invitation.invitedBy === null) {
    return res.status(400).json({ success: false, message: '这是申请记录，应使用申请审批接口' })
  }

  await teamService.assertTeamScope(invitation.teamId, user)
  const team = await teamRepository.findById(invitation.teamId)

  const callerType = getMembershipType(user)
  try {
    await processInvitation({
      invitationId, teamId: String(invitation.teamId), userId: String(userId),
      userType: invitation.userType as MemberType,
      operatorType: callerType as MemberType,
      accepted: false,
    })
    await notificationService.markSourceRead(userId, team!.scope as any, 'team_invitation', invitationId)
    if (invitation.invitedBy) {
      await notificationService.createInvitationResponse({
        recipientId: Number(invitation.invitedBy),
        scope: team!.scope as any,
        invitationId,
        teamId: invitation.teamId,
        teamName: team!.name,
        memberId: invitation.userId,
        memberType: invitation.userType as MemberType,
        accepted: false,
        organizationId: team!.organizationId || undefined
      })
    }
    sendContractData(res, TeamContracts.respondInvitation, { message: '已拒绝邀请' })
  } catch (error) {
    if (error instanceof Error && error.message === 'ALREADY_PROCESSED') {
      return res.status(400).json({ success: false, message: '邀请已处理' })
    }
    throw error
  }
}))
