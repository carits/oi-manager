import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import { paginatedResponse } from '../../lib/pagination'
import { prisma } from '../../prisma'
import { fileService } from '../../lib/storage'
import logger from '../../lib/logger'
import { notificationService } from '../notification/notification.service'
import { createSchoolOrganizationCore, findLegacySchoolNameConflict, normalizeSchoolName, SchoolNameConflictError } from '../organization/application/school-creation.service'
import { createGenericOrganizationCore } from '../organization/application/generic-organization-creation.service'
import { assertBrandingDrafts } from '../organization/application/organization-branding.service'
import { isOrganizationV3Enabled } from '../organization/application/organization-rollout'

const DAY_MS = 24 * 60 * 60 * 1000
const SCHOOL_TYPES = new Set(['小学', '初中', '高中', '小学+初中', '初中+高中', '小学+初中+高中'])
const SCHOOL_NATURES = new Set(['公办', '民办', '其他'])
const EDUCATION_SYSTEMS = new Set(['6-3-3', '5-4-3'])
const ORGANIZATION_CREATION_ACCOUNT_ROLES = new Set(['user'])

export type CreationActor = { userId: number; accountRole: string }

export class OrganizationCreationError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message)
    this.name = 'OrganizationCreationError'
  }
}

const fail = (status: number, code: string, message: string): never => { throw new OrganizationCreationError(status, code, message) }
const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''

function validateInput(body: Record<string, unknown>) {
  const lengthLimits: Array<[string, number]> = [['name', 100], ['shortName', 30], ['schoolType', 30], ['schoolNature', 20], ['region', 120], ['educationSystem', 20], ['educationFocus', 120], ['focus', 120], ['applicantRealName', 80], ['applicantTitle', 80], ['contactPerson', 80], ['contactPhone', 30], ['contactEmail', 160], ['description', 2000], ['evidenceNote', 2000]]
  for (const [field, limit] of lengthLimits) if (typeof body[field] === 'string' && body[field].trim().length > limit) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', `${field} 超过 ${limit} 字符限制`)
  const organizationType = body.organizationType === undefined ? 'school' : text(body.organizationType, 40)
  if (!['school', 'training_institution', 'coach_studio'].includes(organizationType)) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '组织类型无效')
  const avatarFileId = Number(body.avatarFileId)
  const logoFileId = body.logoFileId === undefined || body.logoFileId === null || body.logoFileId === '' ? null : Number(body.logoFileId)
  const bannerFileId = body.bannerFileId === undefined || body.bannerFileId === null || body.bannerFileId === '' ? null : Number(body.bannerFileId)
  if (!Number.isSafeInteger(avatarFileId) || avatarFileId <= 0 ||
    (logoFileId !== null && (!Number.isSafeInteger(logoFileId) || logoFileId <= 0)) ||
    (bannerFileId !== null && (!Number.isSafeInteger(bannerFileId) || bannerFileId <= 0)) ||
    (logoFileId === null && bannerFileId === null)) {
    fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '请上传组织头像，以及横向 LOGO 或横向横幅')
  }
  const name = text(body.name, 100)
  const shortName = text(body.shortName, 30) || null
  const schoolType = text(body.schoolType, 30) || null
  const schoolNature = text(body.schoolNature, 20) || null
  const region = text(body.region, 120) || null
  const educationSystem = text(body.educationSystem, 20) || null
  const educationFocus = text(body.educationFocus, 120) || null
  const focus = text(body.focus, 120) || null
  const applicantRealName = text(body.applicantRealName, 80)
  const applicantTitle = text(body.applicantTitle, 80) || null
  const contactPerson = text(body.contactPerson, 80) || null
  const contactPhone = text(body.contactPhone, 30) || null
  const contactEmail = text(body.contactEmail, 160) || null
  const description = text(body.description, 2000)
  const evidenceNote = text(body.evidenceNote, 2000) || null
  if (name.length < 2 || applicantRealName.length < 2 || description.length < 20) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '请完整填写组织名称、负责人姓名和不少于 20 字的申请说明')
  if (organizationType === 'school') {
    const regionParts = (region || '').split('/').filter(Boolean)
    if (!schoolType || !SCHOOL_TYPES.has(schoolType) || regionParts.length !== 3) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '请完整填写学校类型和省市区')
    if (schoolNature && !SCHOOL_NATURES.has(schoolNature)) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '学校性质无效')
    if (!educationSystem || !EDUCATION_SYSTEMS.has(educationSystem)) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '学制无效')
  }
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '联系邮箱格式无效')
  if (contactPhone && !/^[0-9+()\s-]{6,30}$/.test(contactPhone)) fail(422, 'ORGANIZATION_CREATION_APPLICATION_INVALID', '联系电话格式无效')
  return {
    organizationType, name, nameKey: normalizeSchoolName(name), shortName, schoolType, schoolNature,
    region, educationSystem, educationFocus, focus, applicantRealName, applicantTitle, contactPerson, contactPhone, contactEmail,
    avatarFileId, logoFileId, bannerFileId, description, evidenceData: (evidenceNote || educationFocus || focus) ? { ...(evidenceNote ? { note: evidenceNote } : {}), ...(educationFocus ? { educationFocus } : {}), ...(focus ? { focus } : {}) } : Prisma.JsonNull,
  }
}

function publicSelection() {
  return {
    id: true, organizationType: true, name: true, shortName: true, region: true, schoolType: true,
    avatarFileId: true, logoFileId: true, bannerFileId: true,
    schoolNature: true, educationSystem: true, applicantRealName: true, applicantTitle: true,
    contactPerson: true, contactPhone: true, contactEmail: true, description: true, evidenceData: true,
    status: true, reviewedAt: true, decisionMessage: true, createdOrganizationId: true, createdAt: true, updatedAt: true,
  } satisfies Prisma.OrganizationCreationApplicationSelect
}

async function writePlatformAudit(tx: Prisma.TransactionClient, actorUserId: number | null, action: string, targetId: number, metadata?: Prisma.InputJsonValue) {
  await tx.platformAuditLog.create({ data: { actorUserId, action, targetType: 'organization_creation_application', targetId: String(targetId), metadata } })
}

export async function createOrganizationApplication(actor: CreationActor, body: Record<string, unknown>) {
  if (!ORGANIZATION_CREATION_ACCOUNT_ROLES.has(actor.accountRole)) fail(403, 'ORGANIZATION_CREATION_APPLICATION_FORBIDDEN', '平台管理员不能使用个人组织创建申请')
  const input = validateInput(body)
  if (input.organizationType !== 'school' && !isOrganizationV3Enabled(input.organizationType)) {
    fail(404, 'ORGANIZATION_TYPE_NOT_AVAILABLE', '该组织类型暂未开放')
  }
  const now = new Date()
  const since = new Date(now.getTime() - DAY_MS)
  try {
    return await prisma.$transaction(async tx => {
      const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { status: true, role: true } })
      if (!user || user.status !== 'active' || !ORGANIZATION_CREATION_ACCOUNT_ROLES.has(user.role)) fail(409, 'ORGANIZATION_CREATION_APPLICANT_INVALID', '当前账号不能申请创建组织')
      if ((input.organizationType === 'school' && (await tx.school.findUnique({ where: { nameKey: input.nameKey }, select: { id: true } }) || await findLegacySchoolNameConflict(tx, input.nameKey))) || await tx.organization.findFirst({ where: { name: input.name, status: { not: 'archived' } }, select: { id: true } })) {
        fail(409, 'ORGANIZATION_NAME_CONFLICT', '该组织已存在，请使用其他名称')
      }
      if (await tx.organizationCreationApplication.findFirst({ where: { applicantUserId: actor.userId, status: 'pending' }, select: { id: true } })) {
        fail(409, 'ORGANIZATION_CREATION_APPLICATION_EXISTS', '你已有一条待审核的组织创建申请')
      }
      if (await tx.organizationCreationApplication.findFirst({ where: { nameKey: input.nameKey, status: 'pending' }, select: { id: true } })) {
        fail(409, 'ORGANIZATION_CREATION_APPLICATION_EXISTS', '该组织已有待审核的创建申请')
      }
      if (await tx.organizationCreationApplication.count({ where: { applicantUserId: actor.userId, createdAt: { gte: since } } }) >= 3) {
        fail(429, 'ORGANIZATION_CREATION_RATE_LIMITED', '24 小时内最多提交 3 次组织创建申请')
      }
      if (await tx.organizationCreationApplication.findFirst({ where: { applicantUserId: actor.userId, nameKey: input.nameKey, status: 'rejected', reviewedAt: { gte: since } }, select: { id: true } })) {
        fail(429, 'ORGANIZATION_CREATION_NAME_COOLDOWN', '该组织名称被拒绝后 24 小时内不能重复申请')
      }
      await assertBrandingDrafts(tx, actor.userId, input.avatarFileId, input.logoFileId, input.bannerFileId)
      const { educationFocus: _educationFocus, focus: _focus, ...applicationInput } = input
      const application = await tx.organizationCreationApplication.create({ data: { applicantUserId: actor.userId, ...applicationInput }, select: publicSelection() })
      await writePlatformAudit(tx, actor.userId, 'organization_creation_application_submitted', application.id, { nameKey: input.nameKey })
      const reviewers = await tx.user.findMany({ where: { role: 'super_admin', status: 'active' }, select: { id: true } })
      for (const reviewer of reviewers) await notificationService.create({
        userId: reviewer.id, contextType: 'account', type: 'organization_creation_application_received',
        title: '收到组织创建申请', body: `${input.applicantRealName} 申请创建「${input.name}」`,
        href: `/admin/schools?tab=applications&applicationId=${application.id}`,
        sourceType: 'organization_creation_application', sourceId: String(application.id),
      }, tx)
      return application
    }, { isolationLevel: 'Serializable' })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') fail(409, 'ORGANIZATION_CREATION_APPLICATION_EXISTS', '已有相同的待审核申请')
    throw error
  }
}

export async function listMyOrganizationApplications(actor: CreationActor, query: Record<string, unknown>) {
  if (!ORGANIZATION_CREATION_ACCOUNT_ROLES.has(actor.accountRole)) fail(403, 'ORGANIZATION_CREATION_APPLICATION_FORBIDDEN', '无权查看个人组织创建申请')
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20))
  const [rows, total] = await Promise.all([
    prisma.organizationCreationApplication.findMany({ where: { applicantUserId: actor.userId }, select: publicSelection(), orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationCreationApplication.count({ where: { applicantUserId: actor.userId } }),
  ])
  return { ...paginatedResponse(rows, total, page, pageSize), items: rows }
}

export async function getMyOrganizationApplication(actor: CreationActor, id: number) {
  if (!ORGANIZATION_CREATION_ACCOUNT_ROLES.has(actor.accountRole)) fail(403, 'ORGANIZATION_CREATION_APPLICATION_FORBIDDEN', '无权查看个人组织创建申请')
  const row = await prisma.organizationCreationApplication.findFirst({ where: { id, applicantUserId: actor.userId }, select: publicSelection() })
  if (!row) fail(404, 'ORGANIZATION_CREATION_APPLICATION_NOT_FOUND', '创建申请不存在')
  return row
}

export async function cancelOrganizationApplication(actor: CreationActor, id: number) {
  if (!ORGANIZATION_CREATION_ACCOUNT_ROLES.has(actor.accountRole)) fail(403, 'ORGANIZATION_CREATION_APPLICATION_FORBIDDEN', '无权撤销个人组织创建申请')
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "OrganizationCreationApplication" WHERE id = ${id} FOR UPDATE`
    const current = await tx.organizationCreationApplication.findFirst({ where: { id, applicantUserId: actor.userId } })
    if (!current) throw new OrganizationCreationError(404, 'ORGANIZATION_CREATION_APPLICATION_NOT_FOUND', '创建申请不存在')
    if (current.status !== 'pending') fail(409, 'ORGANIZATION_CREATION_APPLICATION_ALREADY_PROCESSED', '该创建申请已经处理')
    const updated = await tx.organizationCreationApplication.update({ where: { id }, data: { status: 'cancelled' }, select: publicSelection() })
    await retireApplicationDrafts(tx, current)
    await writePlatformAudit(tx, actor.userId, 'organization_creation_application_cancelled', id)
    return updated
  }, { isolationLevel: 'Serializable' })
  await recycleApplicationDraftFiles(updated)
  return updated
}

function requireSuperAdmin(actor: CreationActor) {
  if (actor.accountRole !== 'super_admin') fail(403, 'ORGANIZATION_CREATION_APPLICATION_FORBIDDEN', '仅超级管理员可以审核组织创建申请')
}

export async function listOrganizationApplications(actor: CreationActor, query: Record<string, unknown>) {
  requireSuperAdmin(actor)
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20))
  const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(String(query.status)) ? String(query.status) : undefined
  const q = text(query.q, 100)
  const where: Prisma.OrganizationCreationApplicationWhereInput = {
    ...(status ? { status } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { Applicant: { username: { contains: q, mode: 'insensitive' } } }, { applicantRealName: { contains: q, mode: 'insensitive' } }] } : {}),
  }
  const [rows, total, pending] = await Promise.all([
    prisma.organizationCreationApplication.findMany({ where, include: { Applicant: { select: { username: true, status: true } } }, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.organizationCreationApplication.count({ where }),
    prisma.organizationCreationApplication.count({ where: { status: 'pending' } }),
  ])
  return { ...paginatedResponse(rows, total, page, pageSize), items: rows, pending }
}

export async function getOrganizationApplication(actor: CreationActor, id: number) {
  requireSuperAdmin(actor)
  const row = await prisma.organizationCreationApplication.findUnique({ where: { id }, include: { Applicant: { select: { username: true, status: true, role: true } }, ReviewedBy: { select: { username: true } } } })
  if (!row) fail(404, 'ORGANIZATION_CREATION_APPLICATION_NOT_FOUND', '创建申请不存在')
  const { role, ...applicant } = row!.Applicant
  return { ...row, Applicant: { ...applicant, accountRole: role } }
}

export async function decideOrganizationApplication(actor: CreationActor, id: number, decision: 'approve' | 'reject', body: Record<string, unknown>) {
  requireSuperAdmin(actor)
  const decisionMessage = text(body.decisionMessage, 1000) || null
  const internalReviewNote = text(body.internalReviewNote, 2000) || null
  try {
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "OrganizationCreationApplication" WHERE id = ${id} FOR UPDATE`
      const current = await tx.organizationCreationApplication.findUnique({ where: { id }, include: { Applicant: { select: { status: true, role: true, username: true } } } })
      if (!current) throw new OrganizationCreationError(404, 'ORGANIZATION_CREATION_APPLICATION_NOT_FOUND', '创建申请不存在')
      if (current.status !== 'pending') fail(409, 'ORGANIZATION_CREATION_APPLICATION_ALREADY_PROCESSED', '该创建申请已经处理')
      if (decision === 'reject') {
        const updated = await tx.organizationCreationApplication.update({ where: { id }, data: { status: 'rejected', reviewedByUserId: actor.userId, reviewedAt: new Date(), decisionMessage, internalReviewNote } })
        await retireApplicationDrafts(tx, current)
        await writePlatformAudit(tx, actor.userId, 'organization_creation_application_rejected', id, { applicantUserId: current.applicantUserId })
        await notificationService.create({ userId: current.applicantUserId, contextType: 'account', type: 'organization_creation_application_rejected', title: '组织创建申请未通过', body: decisionMessage ? `「${current.name}」未通过：${decisionMessage}` : `「${current.name}」的创建申请未通过`, href: '/personal/organizations', sourceType: 'organization_creation_application', sourceId: String(id) }, tx)
        return updated
      }
      if (current.Applicant.status !== 'active' || !ORGANIZATION_CREATION_ACCOUNT_ROLES.has(current.Applicant.role)) fail(409, 'ORGANIZATION_CREATION_APPLICANT_INVALID', '申请人账号状态或角色已变化，不能创建学校')
      if (current.organizationType !== 'school' && !isOrganizationV3Enabled(current.organizationType)) {
        fail(409, 'ORGANIZATION_TYPE_NOT_AVAILABLE', '该组织类型当前未开放，不能批准')
      }
      const created = current.organizationType === 'school'
        ? await createSchoolOrganizationCore(tx, {
          name: current.name, shortName: current.shortName, region: current.region, schoolType: current.schoolType,
          schoolNature: current.schoolNature, educationSystem: current.educationSystem,
          contactPerson: current.contactPerson, contactPhone: current.contactPhone, contactEmail: current.contactEmail,
          description: current.description, principalName: current.applicantRealName, principalTitle: current.applicantTitle,
          brandingOwnerUserId: current.applicantUserId, avatarFileId: current.avatarFileId || 0, logoFileId: current.logoFileId, bannerFileId: current.bannerFileId,
        }, { type: 'existing', userId: current.applicantUserId })
        : await createGenericOrganizationCore(tx, {
          organizationType: current.organizationType as 'training_institution' | 'coach_studio', name: current.name,
          shortName: current.shortName, region: current.region, educationFocus: (current.evidenceData as any)?.educationFocus || null,
          focus: (current.evidenceData as any)?.focus || null, contactPerson: current.contactPerson, contactPhone: current.contactPhone,
          contactEmail: current.contactEmail, description: current.description, principalName: current.applicantRealName,
          principalTitle: current.applicantTitle, brandingOwnerUserId: current.applicantUserId,
          avatarFileId: current.avatarFileId || 0, logoFileId: current.logoFileId, bannerFileId: current.bannerFileId,
        }, { type: 'existing', userId: current.applicantUserId })
      const updated = await tx.organizationCreationApplication.update({ where: { id }, data: { status: 'approved', reviewedByUserId: actor.userId, reviewedAt: new Date(), decisionMessage, internalReviewNote, createdOrganizationId: created.organizationId } })
      await writePlatformAudit(tx, actor.userId, 'organization_creation_application_approved', id, { organizationId: created.organizationId, applicantUserId: current.applicantUserId })
      await tx.organizationAuditLog.create({ data: { organizationId: created.organizationId, actorUserId: String(actor.userId), action: 'organization_created_from_application', targetUserId: String(current.applicantUserId), sourceType: 'organization_creation_application', sourceId: String(id), metadata: { nameKey: created.nameKey } } })
      await notificationService.create({ userId: current.applicantUserId, contextType: 'account', type: 'organization_creation_application_approved', title: '组织创建申请已通过', body: `「${current.name}」已创建，你已成为组织负责人`, href: `/org/${created.organizationId}/overview`, sourceType: 'organization_creation_application', sourceId: String(id) }, tx)
      return updated
    }, { isolationLevel: 'Serializable' })
    if (result.status === 'rejected') await recycleApplicationDraftFiles(result)
    return result
  } catch (error) {
    if (error instanceof SchoolNameConflictError) fail(409, 'ORGANIZATION_NAME_CONFLICT', error.message)
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || (error.code === 'P2010' && String(error.meta?.code) === '40001'))) {
      fail(409, 'ORGANIZATION_CREATION_APPLICATION_ALREADY_PROCESSED', '该创建申请已被其他审核操作处理')
    }
    throw error
  }
}


async function retireApplicationDrafts(
  tx: Prisma.TransactionClient,
  application: { applicantUserId: number; avatarFileId: number | null; logoFileId: number | null; bannerFileId?: number | null },
) {
  const ids = [application.avatarFileId, application.logoFileId, application.bannerFileId].filter((id): id is number => id !== null && id !== undefined)
  if (!ids.length) return
  await tx.file.updateMany({
    where: { id: { in: ids }, ownerType: 'organization_branding_draft', ownerId: String(application.applicantUserId), status: 'active' },
    data: { status: 'deleted', deletedAt: new Date() },
  })
}

async function recycleApplicationDraftFiles(application: { avatarFileId: number | null; logoFileId: number | null; bannerFileId?: number | null }) {
  const ids = [application.avatarFileId, application.logoFileId, application.bannerFileId].filter((id): id is number => id !== null && id !== undefined)
  const results = await Promise.allSettled(ids.map(id => fileService.softDelete(id)))
  if (results.some(result => result.status === 'rejected')) {
    logger.warn('organization_branding_draft_cleanup_failed', { action: 'organization_branding_cleanup', metadata: { fileIds: ids } })
  }
}
