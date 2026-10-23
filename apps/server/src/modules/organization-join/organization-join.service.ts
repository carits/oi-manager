import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { notificationService } from '../notification/notification.service'
import { syncOrganizationMembershipBaseRole } from '../authorization/membership-role-assignment'
import {
  resolveOrganizationAuthorization,
  resolveOrganizationAuthorizationsForOrganization,
} from '../authorization/capabilities'
import { isOrganizationV3Enabled } from '../organization/application/organization-rollout'

export class OrganizationJoinError extends Error {
  constructor(public readonly statusCode: number, message: string, public readonly code: string) {
    super(message)
    this.name = 'OrganizationJoinError'
  }
}

export type JoinActor = {
  userId: number
  accountRole: string
  organizationId?: number | null
  organizationMembershipId?: number | null
}

function error(status: number, code: string, message: string): never {
  throw new OrganizationJoinError(status, message, code)
}
const text = (value: unknown, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const profileData = (value: unknown): Prisma.InputJsonValue | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Prisma.InputJsonValue : undefined
const isGlobal = (role: string) => role === 'super_admin' || role === 'platform_admin'
const relationForRole = (role: string, value: unknown) => {
  const requested = text(value, 32)
  if (role === 'student') return requested === 'preselected' ? 'preselected' : 'enrolled'
  if (role === 'teacher') return requested === 'external_coach' ? 'external_coach' : 'employee'
  error(422, 'JOIN_APPLICATION_ROLE_INVALID', '申请身份无效')
}

function requirePersonalActor(actor: JoinActor) {
  if (isGlobal(actor.accountRole)) error(403, 'ORGANIZATION_JOIN_FORBIDDEN', '全局管理员不能申请加入学校')
}

async function expireInvitations() {
  await prisma.organizationInvitation.updateMany({ where: { status: 'pending', expiresAt: { lte: new Date() } }, data: { status: 'expired', respondedAt: new Date() } })
}

async function managerMembership(actor: JoinActor, organizationId: number) {
  if (actor.organizationId !== organizationId) error(403, 'ORGANIZATION_CONTEXT_REQUIRED', '请从对应校园身份进入')
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { type: true } })
  if (!organization || !isOrganizationV3Enabled(organization.type, organizationId)) error(404, 'ORGANIZATION_NOT_FOUND', '组织不存在')
  const authorization = await resolveOrganizationAuthorization(actor.userId, organizationId)
  if (!authorization || authorization.membershipId !== actor.organizationMembershipId) {
    error(403, 'JOIN_APPLICATION_FORBIDDEN', '无权管理该学校的加入流程')
  }
  const managesStudents = authorization.capabilities.has('membership.manage.students')
  const managesTeachers = authorization.capabilities.has('membership.manage.teachers')
  if (!managesStudents && !managesTeachers) error(403, 'JOIN_APPLICATION_FORBIDDEN', '无权管理该学校的加入流程')
  return { id: authorization.membershipId, managesStudents, managesTeachers }
}

async function audit(tx: Prisma.TransactionClient, input: { organizationId: number; actor: JoinActor; action: string; targetUserId?: number; sourceType?: string; sourceId?: number; metadata?: Prisma.InputJsonValue }) {
  await tx.organizationAuditLog.create({ data: {
    organizationId: input.organizationId, actorUserId: String(input.actor.userId),
    actorMembershipId: input.actor.organizationMembershipId ? String(input.actor.organizationMembershipId) : null, action: input.action,
    targetUserId: input.targetUserId === undefined ? null : String(input.targetUserId),
    sourceType: input.sourceType || null, sourceId: input.sourceId === undefined ? null : String(input.sourceId),
    metadata: input.metadata,
  } })
}

export async function listOrganizationDirectory(actor: JoinActor, query: Record<string, unknown>) {
  requirePersonalActor(actor)
  await expireInvitations()
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20))
  const q = text(query.q, 100)
  const visibility: Prisma.OrganizationWhereInput[] = [
    { type: 'school', School: { is: { status: 'active', directoryStatus: 'verified' } } },
    ...(isOrganizationV3Enabled('training_institution') ? [{ type: 'training_institution' as const, InstitutionProfile: { is: { directoryStatus: 'verified' as const } } }] : []),
    ...(isOrganizationV3Enabled('coach_studio') ? [{ type: 'coach_studio' as const, CoachStudioProfile: { is: { directoryStatus: 'verified' as const } } }] : []),
  ]
  const search: Prisma.OrganizationWhereInput[] = [
    { name: { contains: q, mode: 'insensitive' } },
    { School: { is: { shortName: { contains: q, mode: 'insensitive' } } } },
    { School: { is: { region: { contains: q, mode: 'insensitive' } } } },
    { InstitutionProfile: { is: { shortName: { contains: q, mode: 'insensitive' } } } },
    { InstitutionProfile: { is: { region: { contains: q, mode: 'insensitive' } } } },
    { CoachStudioProfile: { is: { shortName: { contains: q, mode: 'insensitive' } } } },
  ]
  const where: Prisma.OrganizationWhereInput = { status: 'active', AND: [{ OR: visibility }, ...(q ? [{ OR: search }] : [])] }
  const [items, total] = await Promise.all([
    prisma.organization.findMany({ where, include: {
      School: { select: { shortName: true, region: true, schoolType: true, schoolNature: true } },
      InstitutionProfile: { select: { shortName: true, region: true, educationFocus: true } },
      CoachStudioProfile: { select: { shortName: true, focus: true } },
      Membership: { where: { userId: actor.userId }, select: { id: true, status: true, memberRole: true, relationType: true }, take: 1 },
      JoinApplications: { where: { userId: actor.userId, status: 'pending' }, select: { id: true, status: true }, take: 1 },
      Invitations: { where: { userId: actor.userId, status: 'pending' }, select: { id: true, status: true, expiresAt: true }, take: 1 },
    }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organization.count({ where }),
  ])
  return { items: items.map(item => ({
    id: item.id, name: item.name,
    shortName: item.School?.shortName || item.InstitutionProfile?.shortName || item.CoachStudioProfile?.shortName || null,
    type: item.type as 'school' | 'training_institution' | 'coach_studio',
    region: item.School?.region || item.InstitutionProfile?.region || null,
    schoolType: item.School?.schoolType || null, schoolNature: item.School?.schoolNature || null,
    educationFocus: item.InstitutionProfile?.educationFocus || null,
    focus: item.CoachStudioProfile?.focus || null,
    joinPolicy: item.joinPolicy as 'open' | 'approval' | 'invite_only' | 'closed',
    relationship: item.Membership[0] ? { type: 'membership', ...item.Membership[0] }
      : item.JoinApplications[0] ? { type: 'application', ...item.JoinApplications[0] }
      : item.Invitations[0] ? { type: 'invitation', ...item.Invitations[0] }
      : null,
  })), total, page, pageSize }
}

export async function listMyOrganizations(actor: JoinActor) {
  requirePersonalActor(actor)
  await expireInvitations()
  const [memberships, applications, invitations] = await Promise.all([
    prisma.organizationMembership.findMany({ where: { userId: actor.userId, status: { in: ['active', 'disabled', 'archived'] }, Organization: { OR: [
          { type: 'school', School: { is: { directoryStatus: { not: 'legacy' } } } },
          ...(isOrganizationV3Enabled('training_institution') ? [{ type: 'training_institution' as const }] : []),
          ...(isOrganizationV3Enabled('coach_studio') ? [{ type: 'coach_studio' as const }] : []),
        ] } }, include: { Organization: { include: { School: true, InstitutionProfile: true, CoachStudioProfile: true } } }, orderBy: { updatedAt: 'desc' } }),
    prisma.organizationJoinApplication.findMany({ where: { userId: actor.userId, Organization: { OR: [
          { type: 'school', School: { is: { directoryStatus: { not: 'legacy' } } } },
          ...(isOrganizationV3Enabled('training_institution') ? [{ type: 'training_institution' as const }] : []),
          ...(isOrganizationV3Enabled('coach_studio') ? [{ type: 'coach_studio' as const }] : []),
        ] } }, include: { Organization: { include: { School: true, InstitutionProfile: true, CoachStudioProfile: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.organizationInvitation.findMany({ where: { userId: actor.userId, Organization: { OR: [
          { type: 'school', School: { is: { directoryStatus: { not: 'legacy' } } } },
          ...(isOrganizationV3Enabled('training_institution') ? [{ type: 'training_institution' as const }] : []),
          ...(isOrganizationV3Enabled('coach_studio') ? [{ type: 'coach_studio' as const }] : []),
        ] } }, include: { Organization: { include: { School: true, InstitutionProfile: true, CoachStudioProfile: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ])
  return { memberships, applications, invitations }
}

export async function createJoinApplication(actor: JoinActor, body: Record<string, unknown>) {
  requirePersonalActor(actor)
  const organizationId = Number(body.organizationId)
  const requestedRole = text(body.requestedRole, 20)
  const realName = text(body.realName, 80)
  if (!Number.isInteger(organizationId) || organizationId < 1 || !realName || !['student', 'teacher'].includes(requestedRole)) {
    error(422, 'JOIN_APPLICATION_INVALID', '请选择组织、申请身份并填写真实姓名')
  }
  const organization = await prisma.organization.findFirst({
    where: { id: organizationId, status: 'active', joinPolicy: 'approval', OR: [
      { type: 'school', School: { is: { status: 'active', directoryStatus: 'verified' } } },
      { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: 'verified' } } },
      { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: 'verified' } } },
    ] },
    select: { id: true, name: true, type: true },
  })
  if (!organization || !isOrganizationV3Enabled(organization.type, organizationId)) error(409, 'ORGANIZATION_JOIN_APPLICATION_CLOSED', '该组织当前不接收主动申请，请使用开放注册或一次性邀请')
  const relationType = relationForRole(requestedRole, body.requestedRelationType)
  const existingMembership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId: actor.userId } }, select: { status: true } })
  if (existingMembership?.status === 'active') error(409, 'ORGANIZATION_ALREADY_MEMBER', '你已经是该学校成员')
  if (existingMembership?.status === 'disabled') error(409, 'ORGANIZATION_MEMBERSHIP_DISABLED', '你的学校成员关系已停用，请联系学校管理员')
  const managers = await resolveOrganizationAuthorizationsForOrganization(organizationId)
  const recipients = managers.filter(item => item.capabilities.has('membership.manage.students') || item.capabilities.has('membership.manage.teachers'))
  let created: Awaited<ReturnType<typeof prisma.organizationJoinApplication.create>>
  try {
    created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${organizationId} AS text), 0))`
      const pending = await tx.organizationJoinApplication.findFirst({ where: { organizationId, userId: actor.userId, status: 'pending' }, select: { id: true } })
      if (pending) error(409, 'JOIN_APPLICATION_PENDING', '你已有一条待审核申请')
      const application = await tx.organizationJoinApplication.create({ data: {
        organizationId, userId: actor.userId, requestedRole, requestedRelationType: relationType,
        realName, profileData: profileData(body.profileData), message: text(body.message, 1000) || null,
      } })
      await audit(tx, { organizationId, actor, action: 'join_application_created', targetUserId: actor.userId, sourceType: 'join_application', sourceId: application.id })
      return application
    }, { isolationLevel: 'Serializable' })
  } catch (cause) {
    const databaseError = cause as { code?: string; meta?: { code?: string } }
    if (databaseError.code === 'P2034' || (databaseError.code === 'P2010' && databaseError.meta?.code === '40001')) {
      error(409, 'JOIN_APPLICATION_PENDING', '你已有一条待审核申请')
    }
    throw cause
  }
  await Promise.all(recipients.map(manager => notificationService.create({
    userId: manager.userId, contextType: 'organization', organizationId,
    type: 'organization_join_application_received', title: '收到组织加入申请',
    body: `${realName} 申请以${requestedRole === 'teacher' ? '教师' : '学生'}身份加入「${organization.name}」`,
    href: `/org/${organizationId}/management?tab=applications`, sourceType: 'organization_join_application', sourceId: String(created.id),
  })))
  return created
}

export async function cancelJoinApplication(actor: JoinActor, id: number) {
  const application = await prisma.organizationJoinApplication.findFirst({ where: { id, userId: actor.userId } })
  if (!application) error(404, 'JOIN_APPLICATION_NOT_FOUND', '申请不存在')
  await prisma.$transaction(async tx => {
    const updated = await tx.organizationJoinApplication.updateMany({ where: { id, userId: actor.userId, status: 'pending' }, data: { status: 'cancelled' } })
    if (!updated.count) error(409, 'JOIN_APPLICATION_ALREADY_PROCESSED', '该申请已经被处理')
    await audit(tx, { organizationId: application.organizationId, actor, action: 'join_application_cancelled', targetUserId: actor.userId, sourceType: 'join_application', sourceId: id })
  })
}

export async function listJoinApplications(actor: JoinActor, organizationId: number, query: Record<string, unknown>) {
  const manager = await managerMembership(actor, organizationId)
  const page = Math.max(1, Number(query.page) || 1), pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20))
  const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(String(query.status)) ? String(query.status) : undefined
  const requestedRole = !manager.managesTeachers ? 'student' : ['student', 'teacher'].includes(String(query.role)) ? String(query.role) : undefined
  const q = text(query.q, 100)
  const where: Prisma.OrganizationJoinApplicationWhereInput = { organizationId, ...(status ? { status } : {}), ...(requestedRole ? { requestedRole } : {}), ...(q ? { OR: [{ realName: { contains: q, mode: 'insensitive' } }, { User: { username: { contains: q, mode: 'insensitive' } } }] } : {}) }
  const [items, total, pending] = await Promise.all([
    prisma.organizationJoinApplication.findMany({ where, include: { User: { select: { username: true, avatar: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationJoinApplication.count({ where }),
    prisma.organizationJoinApplication.count({ where: { organizationId, status: 'pending', ...(!manager.managesTeachers ? { requestedRole: 'student' } : {}) } }),
  ])
  return { items, total, pending, page, pageSize }
}

export async function getJoinApplication(actor: JoinActor, organizationId: number, id: number) {
  const manager = await managerMembership(actor, organizationId)
  const application = await prisma.organizationJoinApplication.findFirst({ where: { id, organizationId, ...(!manager.managesTeachers ? { requestedRole: 'student' } : {}) }, include: { User: { select: { username: true, avatar: true } } } })
  if (!application) error(404, 'JOIN_APPLICATION_NOT_FOUND', '申请不存在')
  return application
}

export async function activateMembership(tx: Prisma.TransactionClient, input: { organizationId: number; userId: number; role: string; relationType: string; realName: string; profile: Record<string, unknown>; headTeacherMembershipId?: number | null }) {
  const existing = await tx.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } } })
  if (existing?.status === 'active') error(409, 'ORGANIZATION_ALREADY_MEMBER', '该用户已经是学校成员')
  if (existing?.status === 'disabled') error(409, 'ORGANIZATION_MEMBERSHIP_DISABLED', '该成员已停用，请先在成员管理中启用')
  const membership = existing
    ? await tx.organizationMembership.update({ where: { id: existing.id }, data: { memberRole: input.role, relationType: input.relationType, status: 'active', joinedAt: new Date() } })
    : await tx.organizationMembership.create({ data: { organizationId: input.organizationId, userId: input.userId, memberRole: input.role, relationType: input.relationType, status: 'active', joinedAt: new Date() } })
  await syncOrganizationMembershipBaseRole(tx, membership.id, input.role, { source: 'organization_join' })
  if (input.role === 'student') {
    await tx.organizationTeacherProfile.updateMany({ where: { membershipId: membership.id }, data: { status: 'archived' } })
    await tx.organizationStudentProfile.upsert({ where: { membershipId: membership.id }, create: {
      membershipId: membership.id, name: input.realName,
      enrollmentYear: Number(input.profile.enrollmentYear) || null, headTeacherMembershipId: input.headTeacherMembershipId || null, status: 'active',
    }, update: { name: input.realName, enrollmentYear: Number(input.profile.enrollmentYear) || null, headTeacherMembershipId: input.headTeacherMembershipId || null, status: 'active' } })
  } else {
    await tx.organizationStudentProfile.updateMany({ where: { membershipId: membership.id }, data: { status: 'archived' } })
    await tx.organizationTeacherProfile.upsert({ where: { membershipId: membership.id }, create: {
      id: crypto.randomUUID(), membershipId: membership.id, name: input.realName, title: text(input.profile.title, 100) || null, status: 'active',
    }, update: { name: input.realName, title: text(input.profile.title, 100) || null, status: 'active' } })
  }
  return membership
}

export async function decideJoinApplication(actor: JoinActor, organizationId: number, id: number, decision: 'approve' | 'reject', body: Record<string, unknown>) {
  const manager = await managerMembership(actor, organizationId)
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${organizationId} AS text), 0))`
    const application = await tx.organizationJoinApplication.findFirst({ where: { id, organizationId } })
    if (!application) error(404, 'JOIN_APPLICATION_NOT_FOUND', '申请不存在')
    if (application.status !== 'pending') error(409, 'JOIN_APPLICATION_ALREADY_PROCESSED', '该申请已经被处理')
    if (!manager.managesTeachers && application.requestedRole !== 'student') error(403, 'JOIN_APPLICATION_FORBIDDEN', '当前权限只能审批学生申请')
    const decisionMessage = text(body.decisionMessage, 500) || null
    const internalReviewNote = text(body.internalReviewNote, 1000) || null
    if (decision === 'reject') {
      await tx.organizationJoinApplication.update({ where: { id }, data: { status: 'rejected', reviewedByUserId: actor.userId, reviewedByMembershipId: manager.id, reviewedAt: new Date(), decisionMessage, internalReviewNote } })
      await audit(tx, { organizationId, actor, action: 'join_application_rejected', targetUserId: application.userId, sourceType: 'join_application', sourceId: id })
      await notificationService.create({ userId: application.userId, contextType: 'account', type: 'organization_join_application_rejected', title: '加入申请未通过', body: decisionMessage || '学校未通过你的加入申请', href: '/personal/organizations', sourceType: 'organization_join_application_decision', sourceId: String(id) }, tx)
      return { status: 'rejected' }
    }
    const relationType = relationForRole(application.requestedRole, body.relationType || application.requestedRelationType)
    const requestedHeadTeacher = Number(body.headTeacherMembershipId)
    let headTeacherMembershipId = application.requestedRole === 'student' && Number.isInteger(requestedHeadTeacher) && requestedHeadTeacher > 0 ? requestedHeadTeacher : null
    if (!manager.managesTeachers) headTeacherMembershipId = manager.id
    if (headTeacherMembershipId) {
      const teacher = await tx.organizationMembership.findFirst({ where: { id: headTeacherMembershipId, organizationId, status: 'active', TeacherProfile: { is: { status: 'active' } } } })
      if (!teacher) error(422, 'HEAD_TEACHER_INVALID', '指定教师不存在或不可用')
    }
    const baseProfile = application.profileData && typeof application.profileData === 'object' && !Array.isArray(application.profileData) ? application.profileData as Record<string, unknown> : {}
    const providedProfile = body.profile && typeof body.profile === 'object' && !Array.isArray(body.profile) ? body.profile as Record<string, unknown> : {}
    const membership = await activateMembership(tx, { organizationId, userId: application.userId, role: application.requestedRole, relationType, realName: text(providedProfile.name, 80) || application.realName, profile: { ...baseProfile, ...providedProfile }, headTeacherMembershipId })
    await tx.organizationJoinApplication.update({ where: { id }, data: { status: 'approved', reviewedByUserId: actor.userId, reviewedByMembershipId: manager.id, reviewedAt: new Date(), decisionMessage, internalReviewNote } })
    await tx.organizationInvitation.updateMany({ where: { organizationId, userId: application.userId, status: 'pending' }, data: { status: 'revoked', respondedAt: new Date() } })
    const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } })
    await audit(tx, { organizationId, actor, action: 'join_application_approved', targetUserId: application.userId, sourceType: 'join_application', sourceId: id, metadata: { membershipId: membership.id } })
    await notificationService.create({ userId: application.userId, contextType: 'account', type: 'organization_join_application_approved', title: '加入申请已通过', body: `你已加入「${organization.name}」`, href: `/org/${organizationId}/overview`, sourceType: 'organization_join_application_decision', sourceId: String(id) }, tx)
    return { status: 'approved', membershipId: membership.id }
  }, { isolationLevel: 'Serializable' })
}

export async function createOrganizationInvitation(actor: JoinActor, organizationId: number, body: Record<string, unknown>) {
  const manager = await managerMembership(actor, organizationId)
  const memberRole = text(body.memberRole, 20) === 'teacher' ? 'teacher' : 'student'
  if (!manager.managesTeachers && memberRole !== 'student') error(403, 'ORGANIZATION_INVITATION_FORBIDDEN', '当前权限只能邀请学生')
  const organization = await prisma.organization.findFirst({ where: { id: organizationId, status: 'active', OR: [
    { type: 'school', School: { is: { directoryStatus: { not: 'legacy' } } } },
    { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
    { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
  ] } })
  if (!organization) error(404, 'ORGANIZATION_NOT_FOUND', '组织不存在')
  if (organization.joinPolicy === 'closed') error(409, 'ORGANIZATION_JOIN_CLOSED', '该学校已关闭加入和邀请')
  const username = text(body.username, 80)
  const target = await prisma.user.findUnique({ where: { username }, select: { id: true, username: true } })
  if (!target) error(404, 'USER_NOT_FOUND', '用户不存在')
  const membership = await prisma.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId: target.id } } })
  if (membership?.status === 'active') error(409, 'ORGANIZATION_ALREADY_MEMBER', '该用户已经是学校成员')
  if (membership?.status === 'disabled') error(409, 'ORGANIZATION_MEMBERSHIP_DISABLED', '该成员已停用，请先在成员管理中启用')
  const application = await prisma.organizationJoinApplication.findFirst({ where: { organizationId, userId: target.id, status: 'pending' } })
  if (application) error(409, 'JOIN_APPLICATION_PENDING', '该用户已有待审核申请，请直接处理申请')
  if (await prisma.organizationInvitation.findFirst({ where: { organizationId, userId: target.id, status: 'pending' } })) error(409, 'ORGANIZATION_INVITATION_EXISTS', '该用户已有待处理邀请')
  const relationType = relationForRole(memberRole, body.relationType)
  const requestedHeadTeacherValue = Number(body.headTeacherMembershipId)
  const requestedHeadTeacherId = memberRole === 'student' ? !manager.managesTeachers ? manager.id : (Number.isInteger(requestedHeadTeacherValue) && requestedHeadTeacherValue > 0 ? requestedHeadTeacherValue : null) : null
  if (requestedHeadTeacherId) {
    const assignedTeacher = await prisma.organizationMembership.findFirst({ where: { id: requestedHeadTeacherId, organizationId, status: 'active', TeacherProfile: { is: { status: 'active' } } }, select: { id: true } })
    if (!assignedTeacher) error(422, 'HEAD_TEACHER_INVALID', '指定教师不存在或不可用')
  }
  const invitation = await prisma.$transaction(async tx => {
    const created = await tx.organizationInvitation.create({ data: {
      organizationId, userId: target.id, memberRole, relationType,
      invitedByUserId: actor.userId, invitedByMembershipId: manager.id,
      headTeacherMembershipId: requestedHeadTeacherId,
      profileData: profileData(body.profileData), message: text(body.message, 1000) || null,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60_000),
    } })
    await audit(tx, { organizationId, actor, action: 'invitation_created', targetUserId: target.id, sourceType: 'organization_invitation', sourceId: created.id })
    await notificationService.create({ userId: target.id, contextType: 'account', type: 'organization_invitation', title: '收到学校邀请', body: `${organization.name} 邀请你以${memberRole === 'teacher' ? '教师' : '学生'}身份加入`, href: '/personal/organizations', sourceType: 'organization_invitation', sourceId: String(created.id) }, tx)
    return created
  })
  return invitation
}

export async function listOrganizationInvitations(actor: JoinActor, organizationId: number, query: Record<string, unknown>) {
  const manager = await managerMembership(actor, organizationId)
  await expireInvitations()
  const page = Math.max(1, Number(query.page) || 1), pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20))
  const status = ['pending', 'accepted', 'declined', 'revoked', 'expired'].includes(String(query.status)) ? String(query.status) : undefined
  const where: Prisma.OrganizationInvitationWhereInput = { organizationId, ...(status ? { status } : {}), ...(!manager.managesTeachers ? { memberRole: 'student', invitedByMembershipId: manager.id } : {}) }
  const [items, total, pending] = await Promise.all([
    prisma.organizationInvitation.findMany({ where, include: { User: { select: { username: true, avatar: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationInvitation.count({ where }), prisma.organizationInvitation.count({ where: { ...where, status: 'pending' } }),
  ])
  return { items, total, pending, page, pageSize }
}

export async function revokeOrganizationInvitation(actor: JoinActor, organizationId: number, id: number) {
  const manager = await managerMembership(actor, organizationId)
  const invitation = await prisma.organizationInvitation.findFirst({ where: { id, organizationId, ...(!manager.managesTeachers ? { invitedByMembershipId: manager.id, memberRole: 'student' } : {}) } })
  if (!invitation) error(404, 'ORGANIZATION_INVITATION_NOT_FOUND', '邀请不存在')
  await prisma.$transaction(async tx => {
    const result = await tx.organizationInvitation.updateMany({ where: { id, status: 'pending' }, data: { status: 'revoked', respondedAt: new Date() } })
    if (!result.count) error(409, 'ORGANIZATION_INVITATION_ALREADY_PROCESSED', '该邀请已经被处理')
    await audit(tx, { organizationId, actor: { ...actor, organizationMembershipId: manager.id }, action: 'invitation_revoked', targetUserId: invitation.userId, sourceType: 'organization_invitation', sourceId: id })
  })
}

export async function respondToInvitation(actor: JoinActor, id: number, decision: 'accept' | 'decline') {
  requirePersonalActor(actor)
  return prisma.$transaction(async tx => {
    const invitation = await tx.organizationInvitation.findFirst({ where: { id, userId: actor.userId } })
    if (!invitation) error(404, 'ORGANIZATION_INVITATION_NOT_FOUND', '邀请不存在')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${invitation.organizationId} AS text), 0))`
    const current = await tx.organizationInvitation.findUniqueOrThrow({ where: { id } })
    const available = await tx.organization.findFirst({ where: { id: current.organizationId, status: 'active', OR: [
      { type: 'school', School: { is: { status: 'active', directoryStatus: { not: 'legacy' } } } },
      { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
      { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
    ] }, select: { id: true, type: true } })
    if (!available || !isOrganizationV3Enabled(available.type, current.organizationId)) error(404, 'ORGANIZATION_NOT_AVAILABLE', '该组织不可用')
    if (current.status !== 'pending') error(409, 'ORGANIZATION_INVITATION_ALREADY_PROCESSED', '该邀请已经被处理')
    if (current.expiresAt && current.expiresAt <= new Date()) {
      await tx.organizationInvitation.update({ where: { id }, data: { status: 'expired', respondedAt: new Date() } })
      error(409, 'ORGANIZATION_INVITATION_EXPIRED', '该邀请已经过期')
    }
    if (decision === 'decline') {
      await tx.organizationInvitation.update({ where: { id }, data: { status: 'declined', respondedAt: new Date() } })
      await tx.userNotification.updateMany({ where: { userId: actor.userId, contextKey: 'account', sourceType: 'organization_invitation', sourceId: String(id), readAt: null }, data: { readAt: new Date() } })
      await audit(tx, { organizationId: current.organizationId, actor, action: 'invitation_declined', targetUserId: actor.userId, sourceType: 'organization_invitation', sourceId: id })
      return { status: 'declined' }
    }
    const p = current.profileData && typeof current.profileData === 'object' && !Array.isArray(current.profileData) ? current.profileData as Record<string, unknown> : {}
    const user = await tx.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { username: true } })
    const membership = await activateMembership(tx, { organizationId: current.organizationId, userId: actor.userId, role: current.memberRole, relationType: current.relationType, realName: text(p.name, 80) || user.username, profile: p, headTeacherMembershipId: current.headTeacherMembershipId })
    await tx.organizationInvitation.update({ where: { id }, data: { status: 'accepted', respondedAt: new Date() } })
    await tx.userNotification.updateMany({ where: { userId: actor.userId, contextKey: 'account', sourceType: 'organization_invitation', sourceId: String(id), readAt: null }, data: { readAt: new Date() } })
    await tx.organizationJoinApplication.updateMany({ where: { organizationId: current.organizationId, userId: actor.userId, status: 'pending' }, data: { status: 'cancelled' } })
    await audit(tx, { organizationId: current.organizationId, actor, action: 'invitation_accepted', targetUserId: actor.userId, sourceType: 'organization_invitation', sourceId: id, metadata: { membershipId: membership.id } })
    await notificationService.create({ userId: current.invitedByUserId, contextType: 'organization', organizationId: current.organizationId, type: 'organization_invitation_accepted', title: '组织邀请已接受', body: `${user.username} 已接受邀请`, href: `/org/${current.organizationId}/management?tab=invitations`, sourceType: 'organization_invitation_response', sourceId: String(id) }, tx)
    return { status: 'accepted', membershipId: membership.id, organizationId: current.organizationId }
  }, { isolationLevel: 'Serializable' })
}

export async function updateJoinPolicy(actor: JoinActor, organizationId: number, value: unknown) {
  const policy = text(value, 32)
  if (!['open', 'approval', 'invite_only', 'closed'].includes(policy)) error(422, 'ORGANIZATION_JOIN_POLICY_INVALID', '加入策略无效')
  if (actor.accountRole !== 'super_admin') {
    const manager = await managerMembership(actor, organizationId)
    const authorization = await resolveOrganizationAuthorization(actor.userId, organizationId)
    if (!authorization?.capabilities.has('organization.settings') || authorization.membershipId !== manager.id) {
      error(403, 'ORGANIZATION_JOIN_POLICY_FORBIDDEN', '当前身份无权修改加入策略')
    }
  }
  const organization = await prisma.organization.findFirst({ where: { id: organizationId, status: 'active', OR: [
    { type: 'school', School: { is: { directoryStatus: { not: 'legacy' } } } },
    { type: 'training_institution', InstitutionProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
    { type: 'coach_studio', CoachStudioProfile: { is: { directoryStatus: { in: ['verified', 'pending'] } } } },
  ] } })
  if (!organization || !isOrganizationV3Enabled(organization.type, organizationId)) error(404, 'ORGANIZATION_NOT_FOUND', '组织不存在')
  await prisma.$transaction([
    prisma.organization.update({ where: { id: organizationId }, data: { joinPolicy: policy } }),
    prisma.organizationAuditLog.create({ data: { organizationId, actorUserId: String(actor.userId), actorMembershipId: actor.organizationMembershipId ? String(actor.organizationMembershipId) : null, action: 'join_policy_updated', metadata: { policy } } }),
  ])
  return { joinPolicy: policy }
}
