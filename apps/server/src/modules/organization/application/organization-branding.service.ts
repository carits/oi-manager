import fs from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { fileService } from '../../../lib/storage'
import { cleanupGenericTemporaryFile } from '../../file/infrastructure/file-upload'
import { isOrganizationV3Enabled } from './organization-rollout'

export type BrandingImageKind = 'avatar' | 'logo' | 'banner'

export class OrganizationBrandingError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string) {
    super(message)
    this.name = 'OrganizationBrandingError'
  }
}

const invalid = (message: string): never => {
  throw new OrganizationBrandingError(422, 'ORGANIZATION_BRANDING_INVALID', message)
}

export const brandingFileUrl = (id: number | null | undefined) => id ? `/api/files/${id}/public` : null

// 根路径由学校分享地址直接占用，不能与平台一级页面及已停用入口冲突。
const reservedEntrySlugs = new Set([
  'account', 'admin', 'api', 'blog', 'identity', 'login', 'ops-version', 'org',
  'personal', 'platform-admin', 'profile', 'recover', 'register', 's',
  'student', 'super-admin', 'teacher',
])

export async function uploadBrandingDraft(userId: number, kind: BrandingImageKind, file: Express.Multer.File) {
  try {
    if (file.size > 20 * 1024 * 1024) invalid('原图不能超过 20 MB')
    const expectedMime: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
    const source = await fs.readFile(file.path)
    const metadata = await sharp(source, { limitInputPixels: 4096 * 4096 }).metadata()
    const mime = expectedMime[metadata.format || '']
    if (!mime || file.mimetype !== mime || (metadata.pages || 1) !== 1) invalid('请上传 JPG、PNG 或静态 WebP 图片')
    const extension = path.extname(file.originalname).toLowerCase()
    if (!({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' } as Record<string, string>)[extension] ||
      ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' } as Record<string, string>)[extension] !== mime) {
      invalid('图片扩展名与内容不一致')
    }
    const rotated = [5, 6, 7, 8].includes(metadata.orientation || 1)
    const width = rotated ? metadata.height || 0 : metadata.width || 0
    const height = rotated ? metadata.width || 0 : metadata.height || 0
    const minHeight = kind === 'avatar' ? 128 : 64
    if (width < 128 || height < minHeight || width > 4096 || height > 4096) {
      invalid(kind === 'avatar' ? '组织头像边长须至少 128 像素' : '横向品牌图宽度须至少 128、高度须至少 64 像素')
    }
    const ratio = width / height
    if (kind === 'avatar' && (ratio < 0.8 || ratio > 1.25)) invalid('组织头像请使用接近正方形的图片')
    if ((kind === 'logo' || kind === 'banner') && (ratio < 1.8 || ratio > 8)) invalid('横向品牌图的宽高比须为 1.8～8')
    const normalized = await sharp(source, { limitInputPixels: 4096 * 4096 })
      .rotate().resize({ width: kind === 'avatar' ? 512 : 1600, height: kind === 'avatar' ? 512 : 400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 }).toBuffer()
    if (normalized.length > 4 * 1024 * 1024) invalid('图片处理后超过 4 MB，请压缩后重试')
    const result = await fileService.upload(normalized, {
      category: 'image', ownerType: 'organization_branding_draft', ownerId: String(userId),
      originalName: `organization-${kind}.webp`, mimeType: 'image/webp', isPublic: false,
    })
    return { id: result.id, kind, previewUrl: `/api/organization-branding/drafts/${result.id}` }
  } catch (error) {
    if (error instanceof OrganizationBrandingError) throw error
    if (error instanceof Error && /Input file|unsupported image|extract|pixel limit/.test(error.message)) {
      invalid('图片无法解码或尺寸超出限制')
    }
    throw error
  } finally {
    cleanupGenericTemporaryFile(file)
  }
}

async function assertBrandingDraftFiles(tx: Prisma.TransactionClient, userId: number, ids: number[]) {
  if (!ids.length || ids.length !== new Set(ids).size || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    invalid('请选择有效的图片草稿')
  }
  await tx.$queryRaw`SELECT id FROM "File" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`
  const files = await tx.file.findMany({ where: { id: { in: ids } } })
  if (files.length !== ids.length || files.some(file =>
    file.ownerType !== 'organization_branding_draft' || file.ownerId !== String(userId) ||
    file.status !== 'active' || file.category !== 'image' || file.mimeType !== 'image/webp' || file.isPublic
  )) invalid('图片草稿不存在、已使用或不属于当前账号')
}

export async function assertBrandingDrafts(
  tx: Prisma.TransactionClient,
  userId: number,
  avatarFileId: number,
  logoFileId?: number | null,
  bannerFileId?: number | null,
) {
  const horizontalIds = [logoFileId, bannerFileId].filter((id): id is number => id !== undefined && id !== null)
  if (!horizontalIds.length) invalid('请至少上传横向 LOGO 或横向横幅')
  if (new Set([avatarFileId, ...horizontalIds]).size !== horizontalIds.length + 1) invalid('头像和横向品牌图不能使用同一张图片')
  await assertBrandingDraftFiles(tx, userId, [avatarFileId, ...horizontalIds])
}

export async function attachNewOrganizationBranding(
  tx: Prisma.TransactionClient,
  organizationId: number,
  ownerUserId: number,
  avatarFileId: number,
  logoFileId?: number | null,
  bannerFileId?: number | null,
) {
  await assertBrandingDrafts(tx, ownerUserId, avatarFileId, logoFileId, bannerFileId)
  const horizontalIds = [logoFileId, bannerFileId].filter((id): id is number => id !== undefined && id !== null)
  const branding = await tx.organizationBranding.create({
    data: {
      organizationId,
      slug: 'school-' + organizationId,
      avatarFileId,
      ...(logoFileId === undefined || logoFileId === null ? {} : { logoFileId }),
      ...(bannerFileId === undefined || bannerFileId === null ? {} : { bannerFileId }),
      ...(logoFileId === undefined || logoFileId === null ? { displayMode: 'banner' } : {}),
    },
  })
  const changed = await tx.file.updateMany({
    where: { id: { in: [avatarFileId, ...horizontalIds] }, ownerType: 'organization_branding_draft', ownerId: String(ownerUserId), status: 'active', isPublic: false },
    data: { ownerType: 'organization', ownerId: String(organizationId), accessLevel: 'public', isPublic: true },
  })
  if (changed.count !== horizontalIds.length + 1) invalid('图片草稿已被其他操作使用')
  return branding
}

export async function findOrganizationBrandingBySlug(slug: string) {
  return prisma.organizationBranding.findUnique({
    where: { slug }, include: { Organization: { include: {
      School: true, InstitutionProfile: true, CoachStudioProfile: true,
    } } },
  })
}

function publicOrganizationEntry(branding: Awaited<ReturnType<typeof findOrganizationBrandingBySlug>>) {
  const organization = branding?.Organization
  const profileAvailable = organization?.type === 'school'
    ? organization.School?.status === 'active' && organization.School.directoryStatus !== 'legacy'
    : organization?.type === 'training_institution'
      ? isOrganizationV3Enabled(organization.type, organization.id) && organization.InstitutionProfile?.directoryStatus === 'verified'
      : organization?.type === 'coach_studio' && isOrganizationV3Enabled(organization.type, organization.id) && organization.CoachStudioProfile?.directoryStatus === 'verified'
  if (!branding?.entryEnabled || !organization || organization.status !== 'active' || !profileAvailable) {
    throw new OrganizationBrandingError(404, 'ORGANIZATION_ENTRY_NOT_FOUND', '组织入口不存在')
  }
  return {
    organizationId: branding.organizationId, organizationType: organization.type as 'school' | 'training_institution' | 'coach_studio',
    slug: branding.slug, name: organization.name,
    avatarUrl: brandingFileUrl(branding.avatarFileId), logoUrl: brandingFileUrl(branding.logoFileId),
    bannerUrl: brandingFileUrl(branding.bannerFileId),
    displayMode: (branding.displayMode === 'banner' && branding.bannerFileId ? 'banner' : 'logo') as 'logo' | 'banner',
    joinPolicy: organization.joinPolicy as 'open' | 'approval' | 'invite_only' | 'closed', version: branding.version,
  }
}

export async function getOrganizationBrandingBySlug(slug: string) {
  return publicOrganizationEntry(await findOrganizationBrandingBySlug(slug))
}

export async function getOrganizationBrandingByOrganizationId(organizationId: number) {
  const branding = await prisma.organizationBranding.findUnique({
    where: { organizationId }, include: { Organization: { include: {
      School: true, InstitutionProfile: true, CoachStudioProfile: true,
    } } },
  })
  return publicOrganizationEntry(branding)
}

export async function getOrganizationBrandingContext(organizationId?: number | null) {
  if (!organizationId) return { organizationAvatarUrl: null, organizationLogoUrl: null, organizationEntrySlug: null }
  const branding = await prisma.organizationBranding.findUnique({
    where: { organizationId }, select: { avatarFileId: true, logoFileId: true, bannerFileId: true, slug: true },
  })
  return {
    organizationAvatarUrl: brandingFileUrl(branding?.avatarFileId),
    organizationLogoUrl: brandingFileUrl(branding?.logoFileId || branding?.bannerFileId),
    organizationEntrySlug: branding?.slug || null,
  }
}

export async function getOrganizationBranding(organizationId: number) {
  const branding = await prisma.organizationBranding.findUnique({ where: { organizationId } })
  if (!branding) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_NOT_FOUND', '组织品牌不存在')
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { type: true } })
  return {
    organizationId, organizationType: (organization?.type || 'school') as 'school' | 'training_institution' | 'coach_studio',
    slug: branding.slug, avatarUrl: brandingFileUrl(branding.avatarFileId),
    logoUrl: brandingFileUrl(branding.logoFileId), bannerUrl: brandingFileUrl(branding.bannerFileId),
    displayMode: (branding.displayMode === 'banner' && branding.bannerFileId ? 'banner' : 'logo') as 'logo' | 'banner', version: branding.version,
  }
}

export async function readBrandingDraft(userId: number, fileId: number) {
  const file = await prisma.file.findFirst({
    where: { id: fileId, ownerType: 'organization_branding_draft', ownerId: String(userId), status: 'active', mimeType: 'image/webp' },
  })
  if (!file) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_DRAFT_NOT_FOUND', '图片草稿不存在')
  return fileService.download(file.id)
}


export async function updateOrganizationBranding(input: {
  organizationId: number
  actorUserId: number
  slug?: string
  avatarFileId?: number
  logoFileId?: number
  bannerFileId?: number
  expectedVersion: number
}) {
  const newIds = [input.avatarFileId, input.logoFileId, input.bannerFileId].filter((id): id is number => id !== undefined)
  if (!newIds.length && input.slug === undefined) invalid('请修改分享地址或选择要更换的图片')
  if (input.slug !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug)) invalid('分享地址只能使用小写英文字母、数字和连字符')
  if (input.slug !== undefined && (input.slug.length < 3 || input.slug.length > 48)) invalid('分享地址长度须为 3～48 个字符')
  if (input.slug !== undefined && reservedEntrySlugs.has(input.slug)) invalid('这个地址属于平台页面，请换一个')
  return prisma.$transaction(async tx => {
    const current = await tx.organizationBranding.findUnique({ where: { organizationId: input.organizationId } })
    if (!current) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_NOT_FOUND', '组织品牌不存在')
    const organization = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { type: true } })
    if (!organization) throw new OrganizationBrandingError(404, 'ORGANIZATION_BRANDING_NOT_FOUND', '组织不存在')
    if (current.version !== input.expectedVersion) throw new OrganizationBrandingError(409, 'ORGANIZATION_BRANDING_STALE', '组织品牌已更新，请刷新后重试')
    if (input.slug && input.slug !== current.slug) {
      if (/^school-\d+$/.test(input.slug) && input.slug !== `school-${input.organizationId}`) {
        invalid('其他学校的默认地址不能使用')
      }
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(7142, 1)`
      const occupied = await tx.organizationBranding.findUnique({ where: { slug: input.slug } })
      if (occupied && occupied.organizationId !== input.organizationId) {
        throw new OrganizationBrandingError(409, 'ORGANIZATION_BRANDING_SLUG_TAKEN', '这个分享地址已被使用，请换一个')
      }
    }
    if (newIds.length) await assertBrandingDraftFiles(tx, input.actorUserId, newIds)
    const result = await tx.organizationBranding.updateMany({
      where: { organizationId: input.organizationId, version: input.expectedVersion },
      data: {
        ...(input.slug === undefined ? {} : { slug: input.slug }),
        ...(input.avatarFileId === undefined ? {} : { avatarFileId: input.avatarFileId }),
        ...(input.logoFileId === undefined ? {} : { logoFileId: input.logoFileId }),
        ...(input.bannerFileId === undefined ? {} : { bannerFileId: input.bannerFileId, displayMode: 'banner' }),
        version: { increment: 1 },
      },
    })
    if (result.count !== 1) throw new OrganizationBrandingError(409, 'ORGANIZATION_BRANDING_STALE', '组织品牌已更新，请刷新后重试')
    if (newIds.length) {
      const changed = await tx.file.updateMany({
        where: {
          id: { in: newIds }, ownerType: 'organization_branding_draft',
          ownerId: String(input.actorUserId), status: 'active', isPublic: false,
        },
        data: { ownerType: 'organization', ownerId: String(input.organizationId), accessLevel: 'public', isPublic: true },
      })
      if (changed.count !== newIds.length) invalid('图片草稿已被使用')
    }
    const previousIds = [
      input.avatarFileId === undefined ? null : current.avatarFileId,
      input.logoFileId === undefined ? null : current.logoFileId,
      input.bannerFileId === undefined ? null : current.bannerFileId,
    ].filter((id): id is number => id !== null)
    if (previousIds.length) await tx.file.updateMany({
      where: { id: { in: previousIds }, ownerType: 'organization', ownerId: String(input.organizationId) },
      data: { isPublic: false, accessLevel: 'private', status: 'deleted', deletedAt: new Date() },
    })
    await tx.organizationAuditLog.create({
      data: {
        organizationId: input.organizationId, actorUserId: String(input.actorUserId),
        action: 'organization_branding_updated', metadata: { fromVersion: current.version, toVersion: current.version + 1, ...(input.slug && input.slug !== current.slug ? { fromSlug: current.slug, toSlug: input.slug } : {}) },
      },
    })
    await tx.platformAuditLog.create({
      data: {
        actorUserId: input.actorUserId, action: 'organization_branding_updated',
        targetType: 'organization', targetId: String(input.organizationId),
        metadata: { fromVersion: current.version, toVersion: current.version + 1, ...(input.slug && input.slug !== current.slug ? { fromSlug: current.slug, toSlug: input.slug } : {}) },
      },
    })
    return {
      organizationId: input.organizationId,
      organizationType: organization.type as 'school' | 'training_institution' | 'coach_studio',
      slug: input.slug ?? current.slug,
      avatarUrl: brandingFileUrl(input.avatarFileId ?? current.avatarFileId),
      logoUrl: brandingFileUrl(input.logoFileId ?? current.logoFileId),
      bannerUrl: brandingFileUrl(input.bannerFileId ?? current.bannerFileId),
      displayMode: (input.bannerFileId !== undefined ? 'banner' : current.displayMode === 'banner' ? 'banner' : 'logo') as 'logo' | 'banner',
      version: current.version + 1,
    }
  }, { isolationLevel: 'Serializable' }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.code === 'P2002')) {
      throw new OrganizationBrandingError(409, 'ORGANIZATION_BRANDING_STALE', '组织品牌或分享地址刚被更新，请刷新后重试')
    }
    throw error
  })
}


/** 回收已废弃和超过两天未提交的品牌草稿；待审核申请中的图片始终保留。 */
export async function cleanupOrganizationBrandingDrafts(limit = 100) {
  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000)
  const candidates = await prisma.file.findMany({
    where: {
      OR: [
        { ownerType: 'organization_branding_draft', status: 'active', createdAt: { lt: cutoff } },
        { ownerType: { in: ['organization_branding_draft', 'organization'] }, status: 'deleted' },
      ],
    },
    select: { id: true, status: true }, orderBy: { createdAt: 'asc' }, take: limit,
  })
  let recycled = 0
  for (const file of candidates) {
    const allowed = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "File" WHERE id = ${file.id} FOR UPDATE`
      const current = await tx.file.findUnique({ where: { id: file.id } })
      if (!current || current.status !== 'active') return current?.status === 'deleted'
      if (current.ownerType !== 'organization_branding_draft' || current.createdAt >= cutoff) return false
      const pending = await tx.organizationCreationApplication.findFirst({
        where: { status: 'pending', OR: [{ avatarFileId: file.id }, { logoFileId: file.id }, { bannerFileId: file.id }] },
        select: { id: true },
      })
      if (pending) return false
      await tx.file.update({ where: { id: file.id }, data: { status: 'deleted', deletedAt: new Date() } })
      return true
    })
    if (!allowed) continue
    await fileService.softDelete(file.id)
    recycled++
  }
  return { scanned: candidates.length, recycled }
}
