/**
 * Team Members Routes
 * 团队成员管理路由（邀请、移除、管理员、可用成员、待处理邀请）
 */

import { Router } from 'express'
import { authenticate, getMembershipType } from '../../middleware/auth'
import { teamService } from './team.service'
import { teamRepository } from './team.repository'
import { formatMemberForScope, getMemberDetailsBatch, getUserDisplayName, getUserNames } from './team.utils'
import { asyncHandler } from '../../lib/asyncHandler'
import { validate, validateBody, validateParams } from '../../lib/zodValidate'
import { addMembersSchema, memberIdSchema, setAdminSchema } from './schemas/team.schemas'
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library'
import type { MemberType } from './team.types'
import { changeMemberRoleWithLog, findUsernames, removeMemberWithLog } from './application/team-route-operations.service'
import { TeamContracts } from '@oi-manager/contracts'
import { parseContractBody, parseContractQuery, sendContractData, sendContractError } from '../../lib/api-contract'

export const teamMembersRouter = Router()

// ==================== 可邀请成员 ====================

teamMembersRouter.get('/:id/available-members', authenticate, asyncHandler(async (req, res) => {
  const { id } = req.params
  const { keyword, type } = parseContractQuery(TeamContracts.availableMembers, req.query)
  const user = (req as any).user!

  const { isAdmin } = await teamService.isTeamAdmin(Number(id), user)
  if (!isAdmin) {
    return res.status(403).json({ success: false, message: '无权查看' })
  }

  const team = await teamRepository.findById(Number(id))
  if (!team) {
    return res.status(404).json({ success: false, message: '团队不存在' })
  }

  const existingMembers = await teamRepository.findMembers(Number(id))
  const existingTeacherIds = existingMembers.filter(m => m.userType === 'teacher').map(m => m.userId)
  const existingStudentIds = existingMembers.filter(m => m.userType === 'student').map(m => m.userId)
  const existingUserIds = existingMembers.filter(m => m.userType === 'user').map(m => m.userId)

  const result = await teamRepository.findAvailableMembers({
    organizationId: team.organizationId,
    scope: team.scope as 'campus' | 'personal',
    excludeTeacherIds: existingTeacherIds,
    excludeStudentIds: existingStudentIds,
    excludeUserIds: existingUserIds,
    keyword: keyword as string,
    type: type as MemberType
  })

  sendContractData(res, TeamContracts.availableMembers, result)
}))

// ==================== 邀请成员 ====================

teamMembersRouter.post('/:id/members', authenticate, asyncHandler(async (req, res) => {
  const { id } = req.params
  const validated = parseContractBody(TeamContracts.inviteMembers, req.body)
  const { members, usernames, role = 'member' } = validated
  const user = (req as any).user!

  try {
    const result = await teamService.inviteMembers(Number(id), { members: members?.map(member => ({ ...member, userId: Number(member.userId) })), usernames, role }, user)
    sendContractData(res, TeamContracts.inviteMembers, result)
  } catch (error) {
    if (error instanceof PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ success: false, message: '该成员已被邀请，请勿重复操作' })
    }
    handleError(res, error)
  }
}))

// ==================== 移除成员 ====================

teamMembersRouter.delete('/:id/members/:memberId', authenticate, validateParams(memberIdSchema), asyncHandler(async (req, res) => {
  const validated = (req as any).validated?.params
  const { id, memberId } = validated
  const { memberType } = parseContractQuery(TeamContracts.removeMember, req.query)
  const user = (req as any).user!

  const { isAdmin } = await teamService.isTeamAdmin(Number(id), user)
  if (!isAdmin) {
    return res.status(403).json({ success: false, message: '无权操作' })
  }

  let member
  if (memberType && (memberType === 'teacher' || memberType === 'student' || memberType === 'user')) {
    member = await teamRepository.findMember({
      teamId: Number(id),
      userId: Number(memberId),
      userType: memberType
    })
  } else {
    member = await teamRepository.findMemberById(memberId)
  }

  if (!member) {
    return res.status(404).json({ success: false, message: '成员不存在' })
  }

  if (member.teamId !== Number(id)) {
    return res.status(400).json({ success: false, message: '该成员不属于当前团队' })
  }

  if (member.role === 'owner') {
    return res.status(403).json({ success: false, message: '不能移除团队所有者' })
  }

  const { isOwner } = await teamService.isTeamAdmin(Number(id), user)
  if (!isOwner && member.role === 'admin') {
    return res.status(403).json({ success: false, message: '只有所有者可以移除管理员' })
  }

  const callerId = user.userId
  if (member.userId === callerId) {
    return res.status(400).json({ success: false, message: '如需退出团队，请使用退出功能' })
  }

  await removeMemberWithLog(id, member, callerId, getMembershipType(user) as MemberType)

  sendContractData(res, TeamContracts.removeMember, { message: '移除成功' })
}))

// ==================== 待处理邀请 ====================

teamMembersRouter.get('/:id/pending-invites', authenticate, asyncHandler(async (req, res) => {
  const { id } = req.params
  const user = (req as any).user!

  const { isAdmin } = await teamService.isTeamAdmin(Number(id), user)
  if (!isAdmin) {
    return res.status(403).json({ success: false, message: '无权查看' })
  }

  const pendingMembers = await teamRepository.findMembers(Number(id), { status: 'pending' })
  const team = await teamService.assertTeamScope(Number(id), user)
  const scope = team.scope as 'campus' | 'personal'

  const inviterIds = pendingMembers.filter(m => m.invitedBy).map(m => m.invitedBy!)
  const inviterNumericIds = inviterIds.map(Number).filter(id => Number.isSafeInteger(id))
  const [detailsMap, inviterNames, inviterUsers] = await Promise.all([
    getMemberDetailsBatch(pendingMembers.map(m => ({ userId: m.userId, userType: m.userType as MemberType })), team.organizationId || undefined),
    getUserNames(inviterNumericIds, 'teacher', team.organizationId || undefined),
    scope === 'personal'
      ? findUsernames(inviterIds)
      : Promise.resolve([])
  ])
  if (scope === 'personal') {
    for (const inviter of inviterUsers) {
      inviterNames.set(inviter.id, inviter.username)
    }
  }

  const invites = pendingMembers.map(member => {
    const userDetails = detailsMap.get(`${member.userType}:${member.userId}`)
    if (!userDetails) return null
    return {
      id: member.id,
      type: member.userType,
      role: member.role,
      invitedAt: member.joinedAt,
      invitedByName: member.invitedBy ? (inviterNames.get(Number(member.invitedBy)) || '未知') : '未知',
      user: formatMemberForScope(userDetails, scope)
    }
  })

  sendContractData(res, TeamContracts.pendingInvites, invites.filter(Boolean))
}))

// ==================== 管理员列表 ====================

teamMembersRouter.get('/:id/admins', authenticate, asyncHandler(async (req, res) => {
  const { id } = req.params
  const user = (req as any).user!
  const team = await teamService.assertTeamScope(Number(id), user)
  const scope = team.scope as 'campus' | 'personal'

  const adminMembers = await teamRepository.findAdmins(Number(id))

  const detailsMap = await getMemberDetailsBatch(adminMembers.map(m => ({ userId: m.userId, userType: m.userType as MemberType })), team.organizationId || undefined)

  const admins = adminMembers.map(m => {
    const details = detailsMap.get(`${m.userType}:${m.userId}`)
    return details ? { ...formatMemberForScope(details, scope), adminType: m.userType } : null
  })

  res.json({ success: true, data: admins.filter(Boolean) })
}))

// ==================== 设置管理员 ====================

teamMembersRouter.post('/:id/admins', authenticate, asyncHandler(async (req, res) => {
  const { id } = req.params
  const validated = parseContractBody(TeamContracts.setAdmin, req.body)
  const { memberId, memberType } = validated
  const user = (req as any).user!

  const { isOwner } = await teamService.isTeamAdmin(Number(id), user)
  if (!isOwner) {
    return res.status(403).json({ success: false, message: '只有团队所有者可以添加管理员' })
  }

  let existingMember
  if (memberType && (memberType === 'teacher' || memberType === 'student' || memberType === 'user')) {
    existingMember = await teamRepository.findMember({
      teamId: Number(id),
      userId: Number(memberId),
      userType: memberType
    })
  } else {
    existingMember = await teamRepository.findMemberById(memberId)
  }

  if (!existingMember) {
    return res.status(404).json({ success: false, message: '该成员不存在' })
  }

  if (existingMember.teamId !== Number(id)) {
    return res.status(400).json({ success: false, message: '该成员不属于当前团队' })
  }

  if (existingMember.role === 'admin') {
    return res.status(400).json({ success: false, message: '该成员已是管理员' })
  }

  if (existingMember.role === 'owner') {
    return res.status(400).json({ success: false, message: '所有者无需设为管理员' })
  }

  const result = await changeMemberRoleWithLog({
    teamId: id, member: existingMember, role: 'admin', operatorId: user.userId,
    operatorType: getMembershipType(user) as MemberType,
  })

  const team = await teamService.assertTeamScope(Number(id), user)
  const memberName = await getUserDisplayName(
    existingMember.userId,
    existingMember.userType as MemberType,
    team.scope as 'campus' | 'personal'
  )

  sendContractData(res, TeamContracts.setAdmin, { ...result, memberName, message: '已设置为管理员' })
}))

// ==================== 取消管理员 ====================

teamMembersRouter.delete('/:id/admins/:adminId', authenticate, asyncHandler(async (req, res) => {
  const { id, adminId } = req.params
  const adminType = req.query.adminType as string | undefined
  const user = (req as any).user!

  const { isOwner } = await teamService.isTeamAdmin(Number(id), user)
  if (!isOwner) {
    return res.status(403).json({ success: false, message: '只有团队所有者可以移除管理员' })
  }

  let adminMember
  if (adminType && (adminType === 'teacher' || adminType === 'student' || adminType === 'user')) {
    adminMember = await teamRepository.findMember({
      teamId: Number(id),
      userId: Number(adminId),
      userType: adminType
    })
  } else {
    adminMember = await teamRepository.findMemberById(adminId)
  }

  if (!adminMember || adminMember.role !== 'admin') {
    return res.status(404).json({ success: false, message: '管理员不存在' })
  }

  if (adminMember.teamId !== Number(id)) {
    return res.status(400).json({ success: false, message: '该管理员不属于当前团队' })
  }

  await changeMemberRoleWithLog({
    teamId: id, member: adminMember, role: 'member', operatorId: user.userId,
    operatorType: getMembershipType(user) as MemberType,
  })

  res.json({ success: true, message: '移除成功' })
}))

// ==================== 取消邀请 ====================

teamMembersRouter.delete('/:id/invites/:inviteId', authenticate, asyncHandler(async (req, res) => {
  const { id, inviteId } = req.params
  const user = (req as any).user!

  const { isAdmin } = await teamService.isTeamAdmin(Number(id), user)
  if (!isAdmin) {
    return res.status(403).json({ success: false, message: '无权操作' })
  }

  const invite = await teamRepository.findMemberById(inviteId)

  if (!invite) {
    return res.status(404).json({ success: false, message: '邀请不存在' })
  }

  if (invite.teamId !== Number(id)) {
    return res.status(400).json({ success: false, message: '该邀请不属于当前团队' })
  }

  if (invite.status !== 'pending') {
    return res.status(400).json({ success: false, message: '邀请已被处理' })
  }

  const count = await teamRepository.deleteMemberIfPending(inviteId)
  if (count === 0) {
    return res.status(400).json({ success: false, message: '邀请已被处理' })
  }

  sendContractData(res, TeamContracts.cancelInvite, { message: '已取消邀请' })
}))

// ==================== 错误处理工具（局部） ====================

function handleError(res: any, error: unknown, defaultMessage: string = '服务器错误') {
  if (sendContractError(error, res)) return
  if (error instanceof Error) {
    const errorMessages: Record<string, { status: number; message: string }> = {
      'TEAM_NOT_FOUND': { status: 404, message: '团队不存在' },
      'NOT_OWNER': { status: 403, message: '只有团队所有者可以执行此操作' },
      'NOT_ADMIN': { status: 403, message: '只有团队所有者或管理员可以执行此操作' },
      'NOT_MEMBER': { status: 403, message: '您没有权限查看该团队' },
      'MEMBER_NOT_FOUND': { status: 404, message: '成员不存在或无权移除' },
      'NO_PERMISSION': { status: 403, message: '无权操作' },
      'ALREADY_MEMBER': { status: 400, message: '已是团队成员' },
    }
    const errorInfo = errorMessages[error.message]
    if (errorInfo) {
      return res.status(errorInfo.status).json({ success: false, message: errorInfo.message })
    }
  }
  throw error
}
