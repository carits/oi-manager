import bcrypt from 'bcryptjs'
import { paginatedResponse } from '../../../lib/pagination'
import { prisma } from '../../../prisma'
import { validatePassword, validateUsername } from '../../../utils/validation'

export class UserApplicationError extends Error {
  constructor(public readonly statusCode: number, message: string, public readonly code?: string) {
    super(message)
    this.name = 'UserApplicationError'
  }
}

export interface UserActor {
  userId: number
  accountRole: string
  organizationId?: number | null
  personalContext: boolean
}

function fail(statusCode: number, message: string): never { throw new UserApplicationError(statusCode, message) }
export function userIdFromRoute(raw: string): number {
  if (!/^[1-9]\d*$/.test(raw)) {
    if (!raw || /^-?\d+(?:\.\d+)?$/.test(raw)) fail(400, '用户编号必须为正整数')
    fail(410, '旧版用户链接已停用')
  }
  const id = Number(raw)
  if (!Number.isSafeInteger(id) || id > 2147483647) fail(400, '用户编号必须为正整数')
  return id
}
function requireAdmin(actor: UserActor) {
  if (actor.accountRole !== 'super_admin' && actor.accountRole !== 'platform_admin') fail(403, '权限不足')
}

export async function getUserProfile(actor: UserActor, userId: string, requestedType: unknown) {
  const userType = typeof requestedType === 'string' ? requestedType : 'user'
  if (!['teacher', 'student', 'user'].includes(userType)) fail(400, 'userType 参数无效')
  const id = userIdFromRoute(userId)
  const organizationId = actor.personalContext ? undefined : actor.organizationId || undefined

  if (userType === 'user' && organizationId) {
    const membership = await prisma.organizationMembership.findFirst({
      where: { userId: id, organizationId, status: 'active' },
      include: {
        User: { select: { id: true, username: true, avatar: true, bio: true, status: true } },
        Organization: { select: { id: true, name: true } },
        TeacherProfile: true,
        StudentProfile: true,
      },
    })
    if (membership && membership.User.status === 'active') {
      if (membership.TeacherProfile) {
        return {
          id: membership.userId,
          profileId: membership.TeacherProfile.id,
          name: membership.TeacherProfile.name,
          username: membership.User.username,
          avatar: membership.User.avatar || membership.TeacherProfile.avatar,
          bio: membership.User.bio || membership.TeacherProfile.bio,
          userType: 'teacher' as const,
          school: membership.Organization,
        }
      }
      if (membership.StudentProfile) {
        return {
          id: membership.userId,
          profileId: membership.StudentProfile.id,
          name: membership.StudentProfile.name,
          username: membership.User.username,
          avatar: membership.User.avatar || membership.StudentProfile.avatar,
          bio: membership.User.bio,
          userType: 'student' as const,
          school: membership.Organization,
        }
      }
    }
  }

  if (!organizationId || userType === 'user') {
    if (userType !== 'user' && !actor.personalContext) fail(404, '用户不存在')
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, username: true, avatar: true, bio: true, status: true },
    })
    if (!user || user.status !== 'active') fail(404, '用户不存在')
    return { ...user, userType: 'user' as const }
  }
  if (userType === 'student') {
    const profile = await prisma.organizationStudentProfile.findFirst({
      where: { Membership: { userId: id, organizationId, status: 'active' } },
      include: {
        Membership: {
          include: {
            User: { select: { id: true, username: true, avatar: true, bio: true } },
            Organization: { select: { id: true, name: true } },
          },
        },
      },
    })
    if (!profile || profile.Membership.organizationId !== organizationId) fail(404, '用户不存在')
    return {
      id: profile.Membership.userId,
      profileId: profile.id,
      name: profile.name,
      username: profile.Membership.User.username,
      avatar: profile.Membership.User.avatar || profile.avatar,
      bio: profile.Membership.User.bio,
      userType: 'student',
      school: profile.Membership.Organization,
    }
  }

  const profile = await prisma.organizationTeacherProfile.findFirst({
    where: { Membership: { userId: id, organizationId, status: 'active' } },
    include: {
      Membership: {
        include: {
          User: { select: { id: true, username: true, avatar: true, bio: true } },
          Organization: { select: { id: true, name: true } },
        },
      },
    },
  })
  if (!profile || profile.Membership.organizationId !== organizationId) fail(404, '用户不存在')
  return {
    id: profile.Membership.userId,
    profileId: profile.id,
    name: profile.name,
    username: profile.Membership.User.username,
    avatar: profile.Membership.User.avatar || profile.avatar,
    bio: profile.Membership.User.bio || profile.bio,
    userType: 'teacher',
    school: profile.Membership.Organization,
  }
}

export async function listGlobalUsers(actor: UserActor, query: any, page: number, pageSize: number, skip: number) {
  requireAdmin(actor)
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const status = query.status === 'active' || query.status === 'disabled' ? query.status : undefined
  const accountRole = typeof query.accountRole === 'string' ? query.accountRole : undefined
  const allowedRoles = actor.accountRole === 'platform_admin' ? ['user'] : ['user', 'platform_admin', 'super_admin']
  const where = {
    role: accountRole && allowedRoles.includes(accountRole) ? accountRole : { in: allowedRoles },
    ...(status ? { status } : {}),
    ...(keyword ? { username: { contains: keyword, mode: 'insensitive' as const } } : {}),
  }
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, skip, take: pageSize, orderBy: { createdAt: 'desc' } }),
    prisma.user.count({ where }),
  ])
  return { users: users.map(({ role, ...user }) => ({ ...user, accountRole: role, name: user.username })), ...paginatedResponse([], total, page, pageSize) }
}

export async function getGlobalUser(actor: UserActor, userId: string) {
  requireAdmin(actor)
  const id = userIdFromRoute(userId)
  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      OrganizationMembership: {
        where: { status: 'active' },
        include: {
          Organization: { select: { id: true, name: true } },
          StudentProfile: true,
          TeacherProfile: true,
        },
      },
    },
  })
  if (!user) fail(404, '用户不存在')
  const { role, ...account } = user
  return { ...account, accountRole: role }
}

export async function createPlatformAdmin(actor: UserActor, body: any) {
  if (actor.accountRole !== 'super_admin') fail(403, '只有超级管理员可以创建平台管理员')
  const { username, password, name, phone, email, bio } = body
  const usernameValidation = validateUsername(username)
  if (!usernameValidation.valid) fail(400, usernameValidation.message || '用户名无效')
  const passwordValidation = validatePassword(password)
  if (!passwordValidation.valid) fail(400, passwordValidation.message || '密码无效')
  if (!name || !String(name).trim()) fail(400, '姓名不能为空')
  if (await prisma.user.findUnique({ where: { username }, select: { id: true } })) fail(409, '用户名已存在')
  const user = await prisma.user.create({
    data: {
      username, passwordHash: await bcrypt.hash(password, 10),
      role: 'platform_admin', phone: phone || null, email: email || null, bio: bio || null,
    },
  })
  return { userId: user.id, username: user.username, accountRole: user.role }
}

function protectAdminTarget(actor: UserActor, targetRole: string, message: string) {
  if (actor.accountRole === 'platform_admin' && (targetRole === 'platform_admin' || targetRole === 'super_admin')) fail(403, message)
}

export async function updateGlobalUserStatus(actor: UserActor, userId: string, body: any) {
  requireAdmin(actor)
  const id = userIdFromRoute(userId)
  const status = body.status
  if (status !== 'active' && status !== 'disabled') fail(400, '状态值无效')
  const target = await prisma.user.findUnique({ where: { id } })
  if (!target) fail(404, '用户不存在')
  protectAdminTarget(actor, target.role, '平台管理员不能操作管理员账号')
  const [updated] = await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { status } }),
    prisma.userStatusLog.create({
      data: {
        targetId: target.id, operatorId: actor.userId, operatorRole: actor.accountRole,
        oldStatus: target.status, newStatus: status, reason: String(body.reason || ''),
      },
    }),
  ])
  return { userId: updated.id, status: updated.status }
}

export async function resetGlobalUserPassword(actor: UserActor, userId: string, newPassword: unknown) {
  requireAdmin(actor)
  const id = userIdFromRoute(userId)
  const password = typeof newPassword === 'string' ? newPassword : ''
  const validation = validatePassword(password)
  if (!validation.valid) fail(400, validation.message || '密码无效')
  const target = await prisma.user.findUnique({ where: { id } })
  if (!target) fail(404, '用户不存在')
  protectAdminTarget(actor, target.role, '平台管理员不能重置管理员密码')
  await prisma.user.update({
    where: { id: target.id },
    data: { passwordHash: await bcrypt.hash(password, 10), sessionVersion: { increment: 1 } },
  })
}
