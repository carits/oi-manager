import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { RegisterRequestSchema } from '@oi-manager/contracts'
import { prisma } from '../../prisma'
import { getJwtSecret } from '../../lib/jwtSecret'
import { createRecoveryCodes } from '../auth/auth-security.service'
import { activateMembership, type JoinActor } from './organization-join.service'
import { resolveOrganizationAuthorization } from '../authorization/capabilities'
import { findOrganizationBrandingBySlug } from '../organization/application/organization-branding.service'
import { isOrganizationV3Enabled } from '../organization/application/organization-rollout'

type RegistrationInput = z.infer<typeof RegisterRequestSchema>
type OrganizationContext = Extract<RegistrationInput['context'], { kind: 'organization' }>

export class OrganizationRegistrationError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}

function reject(status: number, code: string, message: string): never {
  throw new OrganizationRegistrationError(status, code, message)
}

function hashCode(value: string): string {
  return crypto.createHmac('sha256', getJwtSecret()).update('organization-registration:' + value.trim().toUpperCase()).digest('hex')
}
async function availableOrganization(tx: Prisma.TransactionClient, organizationId: number) {
  const organization = await tx.organization.findFirst({
    where: { id: organizationId, status: 'active', OR: [
      { type: 'school', School: { is: { status: 'active', directoryStatus: { not: 'legacy' } } } },
      { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
      { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
    ] },
  })
  if (!organization || !isOrganizationV3Enabled(organization.type, organization.id)) reject(404, 'ORGANIZATION_NOT_AVAILABLE', '组织入口不可用')
  return organization
}

export async function registrationOrganization(slug: string) {
  const branding = await findOrganizationBrandingBySlug(slug)
  const organization = branding?.Organization
  const profileAvailable = organization?.type === 'school'
    ? organization.School?.status === 'active' && organization.School.directoryStatus !== 'legacy'
    : organization?.type === 'training_institution'
      ? isOrganizationV3Enabled(organization.type, organization.id) && organization.InstitutionProfile?.directoryStatus === 'verified'
      : organization?.type === 'coach_studio' && isOrganizationV3Enabled(organization.type, organization.id) && organization.CoachStudioProfile?.directoryStatus === 'verified'
  if (!branding?.entryEnabled || !organization || organization.status !== 'active' || !profileAvailable) {
    reject(404, 'ORGANIZATION_ENTRY_NOT_FOUND', '组织入口不存在')
  }
  return organization
}

async function consumeInvitation(
  tx: Prisma.TransactionClient, organizationId: number, userId: number, invitationCode: string, username: string,
) {
  const tokenHash = hashCode(invitationCode)
  await tx.$queryRaw`SELECT id FROM "OrganizationRegistrationInvitation" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`
  const invitation = await tx.organizationRegistrationInvitation.findUnique({ where: { tokenHash } })
  if (!invitation || invitation.organizationId !== organizationId || invitation.status !== 'pending' || invitation.expiresAt <= new Date()) {
    reject(409, 'REGISTRATION_INVITATION_INVALID', '邀请码无效或已失效')
  }
  const organization = await availableOrganization(tx, organizationId)
  if (organization.joinPolicy === 'closed') reject(409, 'ORGANIZATION_JOIN_CLOSED', '组织暂不接受新成员')
  if (invitation.headTeacherMembershipId) {
    const teacher = await tx.organizationMembership.findFirst({ where: {
      id: invitation.headTeacherMembershipId, organizationId, status: 'active',
    } })
    if (!teacher) reject(409, 'REGISTRATION_INVITATION_INVALID', '邀请码指定的教师已不可用')
  }
  const membership = await activateMembership(tx, {
    organizationId, userId, role: invitation.memberRole, relationType: invitation.relationType,
    realName: invitation.realName || username, profile: {},
    headTeacherMembershipId: invitation.headTeacherMembershipId,
  })
  const redeemed = await tx.organizationRegistrationInvitation.updateMany({
    where: { id: invitation.id, status: 'pending', redeemedByUserId: null, expiresAt: { gt: new Date() } },
    data: { status: 'redeemed', redeemedByUserId: userId, redeemedAt: new Date() },
  })
  if (redeemed.count !== 1) reject(409, 'REGISTRATION_INVITATION_ALREADY_USED', '邀请码已被使用')
  await tx.organizationJoinApplication.updateMany({
    where: { organizationId, userId, status: 'pending' }, data: { status: 'cancelled' },
  })
  await tx.organizationInvitation.updateMany({
    where: { organizationId, userId, status: 'pending' }, data: { status: 'revoked', respondedAt: new Date() },
  })
  await tx.organizationAuditLog.create({ data: {
    organizationId, actorUserId: String(userId), actorMembershipId: String(membership.id),
    action: 'registration_invitation_redeemed', targetUserId: String(userId),
    sourceType: 'registration_invitation', sourceId: String(invitation.id),
  } })
  return membership
}

export async function registerAccount(input: RegistrationInput) {
  const passwordHash = await bcrypt.hash(input.password, 12)
  const organization = input.context.kind === 'organization'
    ? await registrationOrganization(input.context.slug) : null
  try {
    return await prisma.$transaction(async tx => {
      const user = await tx.user.create({ data: { username: input.username, passwordHash, role: 'user' } })
      await tx.personalProfile.create({ data: { userId: user.id } })
      const recoveryCodes = await createRecoveryCodes(tx, user.id)
      let next = '/personal'
      if (organization && input.context.kind === 'organization') {
        const context: OrganizationContext = input.context
        const active = await availableOrganization(tx, organization.id)
        if (context.join.mode === 'invite') {
          await consumeInvitation(tx, organization.id, user.id, context.join.invitationCode, user.username)
          next = '/org/' + organization.id + '/overview'
        } else {
          // 公开注册只能创建普通学生/学员成员；教练、教师和管理员身份
          // 必须通过已授权的组织邀请或后续审批授予，不能由请求体自选。
          if (context.join.requestedRole !== 'student') {
            reject(403, 'ORGANIZATION_STAFF_REGISTRATION_FORBIDDEN', '公开注册只能以学生身份加入，教练或教师请使用组织邀请')
          }
          if (active.joinPolicy !== 'open' && active.joinPolicy !== 'approval') {
            reject(409, 'ORGANIZATION_JOIN_CLOSED', '该组织目前不开放直接注册')
          }
          if (active.joinPolicy === 'approval') {
            const application = await tx.organizationJoinApplication.create({ data: {
              organizationId: active.id, userId: user.id, requestedRole: 'student',
              requestedRelationType: 'enrolled', realName: context.join.realName,
              profileData: {}, message: context.join.message?.trim() || null,
            } })
            await tx.organizationAuditLog.create({ data: {
              organizationId: active.id, actorUserId: String(user.id), actorMembershipId: null,
              action: 'join_application_created', targetUserId: String(user.id),
              sourceType: 'join_application', sourceId: String(application.id),
              metadata: { source: 'organization_registration' },
            } })
            next = '/personal/organizations'
          } else {
            await activateMembership(tx, {
              organizationId: organization.id, userId: user.id, role: 'student',
              relationType: 'enrolled',
              realName: context.join.realName, profile: {}, headTeacherMembershipId: null,
            })
            next = '/org/' + organization.id + '/overview'
          }
        }
      }
      await tx.platformAuditLog.create({ data: {
        actorUserId: user.id, action: 'account_self_registered',
        targetType: 'user', targetId: String(user.id),
        metadata: { context: input.context.kind, organizationId: organization?.id || null },
      } })
      return { user, recoveryCodes, next }
    }, { isolationLevel: 'Serializable' })
  } catch (cause: any) {
    if ((cause?.code === 'P2034' || (cause?.code === 'P2010' && cause?.meta?.code === '40001'))) reject(409, 'REGISTRATION_INVITATION_ALREADY_USED', '邀请码正在被处理，请刷新后重试')
    if (cause?.code === 'P2002' && String(cause?.meta?.target || '').includes('username')) {
      reject(409, 'USERNAME_TAKEN', '用户名已存在')
    }
    throw cause
  }
}

export async function redeemRegistrationInvitation(actor: JoinActor, slug: string, code: string) {
  if (actor.accountRole !== 'user') reject(403, 'REGISTRATION_INVITATION_FORBIDDEN', '平台管理员不能使用学校邀请码')
  const organization = await registrationOrganization(slug)
  const user = await prisma.user.findUnique({ where: { id: actor.userId }, select: { username: true, status: true } })
  if (!user || user.status !== 'active') reject(403, 'ACCOUNT_NOT_AVAILABLE', '当前账号不可用')
  try {
    return await prisma.$transaction(async tx => {
      const membership = await consumeInvitation(tx, organization.id, actor.userId, code, user.username)
      return { organizationId: organization.id, membershipId: membership.id }
    }, { isolationLevel: 'Serializable' })
  } catch (cause: any) {
    if ((cause?.code === 'P2034' || (cause?.code === 'P2010' && cause?.meta?.code === '40001'))) reject(409, 'REGISTRATION_INVITATION_ALREADY_USED', '邀请码正在被处理，请刷新后重试')
    throw cause
  }
}

async function inviteManager(actor: JoinActor, organizationId: number, role: 'student' | 'teacher') {
  if (actor.organizationId !== organizationId || !actor.organizationMembershipId) {
    reject(403, 'REGISTRATION_INVITATION_FORBIDDEN', '请切换至对应学校工作区')
  }
  const authorization = await resolveOrganizationAuthorization(actor.userId, organizationId)
  if (!authorization || authorization.membershipId !== actor.organizationMembershipId) {
    reject(403, 'REGISTRATION_INVITATION_FORBIDDEN', '没有成员邀请权限')
  }
  const capability = role === 'teacher' ? 'membership.manage.teachers' : 'membership.manage.students'
  if (!authorization.capabilities.has(capability)) reject(403, 'REGISTRATION_INVITATION_FORBIDDEN', '没有该身份的邀请权限')
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, status: 'active', OR: [
      { type: 'school', School: { is: { status: 'active', directoryStatus: { not: 'legacy' } } } },
      { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
      { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
    ] },
  })
  if (!organization || !isOrganizationV3Enabled(organization.type, organization.id)) reject(404, 'ORGANIZATION_NOT_AVAILABLE', '组织不可用')
  if (organization.joinPolicy === 'closed') reject(409, 'ORGANIZATION_JOIN_CLOSED', '组织已关闭加入')
  return authorization
}

export async function createRegistrationInvitations(
  actor: JoinActor, organizationId: number, body: { memberRole: 'student' | 'teacher'; count: number; realName?: string },
) {
  const manager = await inviteManager(actor, organizationId, body.memberRole)
  const count = Math.min(30, body.count)
  const branding = await prisma.organizationBranding.findUnique({ where: { organizationId }, select: { slug: true } })
  if (!branding) reject(404, 'ORGANIZATION_ENTRY_NOT_FOUND', '学校注册入口未配置')
  return prisma.$transaction(async tx => {
    const created = []
    for (let i = 0; i < count; i++) {
      const code = 'CARITS-' + crypto.randomBytes(18).toString('base64url').toUpperCase()
      const row = await tx.organizationRegistrationInvitation.create({ data: {
        organizationId, tokenHash: hashCode(code), memberRole: body.memberRole,
        relationType: body.memberRole === 'teacher' ? 'employee' : 'enrolled',
        realName: body.realName || null, createdByUserId: actor.userId,
        createdByMembershipId: manager.membershipId,
        headTeacherMembershipId: body.memberRole === 'student' && !manager.capabilities.has('membership.manage.teachers')
          ? manager.membershipId : null,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000),
      } })
      // 邀请码只放在地址片段中，避免进入服务器访问日志、Referer 和代理缓存。
      created.push({ id: row.id, code, url: '/' + branding.slug + '/register#invite=' + encodeURIComponent(code), expiresAt: row.expiresAt.toISOString(), memberRole: row.memberRole })
    }
    await tx.organizationAuditLog.create({ data: {
      organizationId, actorUserId: String(actor.userId), actorMembershipId: String(manager.membershipId),
      action: 'registration_invitations_created', metadata: { count: created.length, memberRole: body.memberRole },
    } })
    return { invitations: created }
  }, { isolationLevel: 'Serializable' })
}

export async function listRegistrationInvitations(
  actor: JoinActor, organizationId: number, query: { page: number; pageSize: number } = { page: 1, pageSize: 20 },
) {
  const manager = await inviteManager(actor, organizationId, 'student')
  await prisma.organizationRegistrationInvitation.updateMany({
    where: { organizationId, status: 'pending', expiresAt: { lte: new Date() } },
    data: { status: 'expired' },
  })
  const where = {
    organizationId,
    ...(manager.capabilities.has('membership.manage.teachers') ? {} : {
      createdByMembershipId: manager.membershipId, memberRole: 'student' as const,
    }),
  }
  const [total, rows] = await prisma.$transaction([
    prisma.organizationRegistrationInvitation.count({ where }),
    prisma.organizationRegistrationInvitation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: { id: true, memberRole: true, status: true, expiresAt: true, redeemedAt: true, createdAt: true },
    }),
  ])
  return {
    invitations: rows.map(row => ({
      ...row, expiresAt: row.expiresAt.toISOString(), redeemedAt: row.redeemedAt?.toISOString() || null,
      createdAt: row.createdAt.toISOString(),
    })),
    page: query.page, pageSize: query.pageSize, total,
    totalPages: Math.ceil(total / query.pageSize), hasMore: query.page * query.pageSize < total,
  }
}

export async function revokeRegistrationInvitation(actor: JoinActor, organizationId: number, id: number) {
  const manager = await inviteManager(actor, organizationId, 'student')
  const result = await prisma.$transaction(async tx => {
    const row = await tx.organizationRegistrationInvitation.findFirst({ where: { id, organizationId } })
    if (!row || (!manager.capabilities.has('membership.manage.teachers') &&
      (row.createdByMembershipId !== manager.membershipId || row.memberRole !== 'student'))) {
      reject(403, 'REGISTRATION_INVITATION_FORBIDDEN', '无权撤销该邀请码')
    }
    if (row.status !== 'pending' || row.expiresAt <= new Date()) {
      reject(409, 'REGISTRATION_INVITATION_ALREADY_PROCESSED', '邀请码已被使用、撤销或过期')
    }
    const changed = await tx.organizationRegistrationInvitation.updateMany({
      where: { id, organizationId, status: 'pending', expiresAt: { gt: new Date() } },
      data: { status: 'revoked', revokedAt: new Date() },
    })
    if (changed.count !== 1) reject(409, 'REGISTRATION_INVITATION_ALREADY_PROCESSED', '邀请码已被处理')
    await tx.organizationAuditLog.create({ data: {
      organizationId, actorUserId: String(actor.userId), actorMembershipId: String(manager.membershipId),
      action: 'registration_invitation_revoked', sourceType: 'registration_invitation', sourceId: String(id),
    } })
    return { revoked: true as const }
  }, { isolationLevel: 'Serializable' })
  return result
}
