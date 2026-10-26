import type { JwtPayload } from '@oi-manager/shared'
import type { ActivityMaterial } from '@oi-manager/contracts'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { fileService } from '../../../lib/storage'
import { ContestMaterialError, requireContestMaterialAccess } from './contest-material-access'

type Material = Prisma.ContestMaterialGetPayload<{ include: { File: true } }>
function dto(row: Material): ActivityMaterial {
  return { id: row.id, fileName: row.File.originalName, fileSize: row.File.fileSize,
    mimeType: row.File.mimeType, description: row.description, uploadedAt: row.uploadedAt.toISOString(),
    downloadUrl: `/api/contests/${row.contestId}/materials/${row.id}/download` }
}
const active = { withdrawnAt: null, File: { status: 'active', deletedAt: null } } as const

export async function listContestMaterials(user: JwtPayload, contestId: number) {
  const access = await requireContestMaterialAccess(user, contestId)
  const rows = access.available ? await prisma.contestMaterial.findMany({
    where: { contestId, ...active }, include: { File: true }, orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
  }) : []
  return { ...access, items: rows.map(dto) }
}

export async function uploadContestMaterial(user: JwtPayload, contestId: number, file: Express.Multer.File | undefined,
  input: { description?: string; requestKey: string }) {
  await requireContestMaterialAccess(user, contestId, true)
  if (!file) throw new ContestMaterialError(422, '请选择资料文件')
  const existing = await prisma.contestMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
  if (existing) {
    if (existing.contestId !== contestId || existing.uploadedBy !== user.userId || existing.withdrawnAt) {
      throw new ContestMaterialError(409, '本次上传请求已处理，请重新选择文件')
    }
    return dto(existing)
  }
  let uploaded: Awaited<ReturnType<typeof fileService.uploadFromMulter>>
  try {
    uploaded = await fileService.uploadFromMulter(file, { category: 'attachment', ownerType: 'contest_material', ownerId: String(contestId), isPublic: false })
  } catch { throw new ContestMaterialError(422, '文件格式、内容或大小不符合上传要求') }
  try {
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`contest-material:${input.requestKey}`}, 0))`
      const duplicate = await tx.contestMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
      if (duplicate) {
        if (duplicate.contestId !== contestId || duplicate.uploadedBy !== user.userId || duplicate.withdrawnAt) throw new ContestMaterialError(409, '上传请求冲突')
        return duplicate
      }
      await requireContestMaterialAccess(user, contestId, true)
      const created = await tx.contestMaterial.create({ data: { contestId, fileId: uploaded.id, uploadedBy: user.userId,
        description: input.description || null, requestKey: input.requestKey }, include: { File: true } })
      await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'contest.material.upload', targetType: 'contest', targetId: String(contestId),
        metadata: { materialId: created.id, fileId: uploaded.id, organizationId: user.organizationId || null } } })
      return created
    })
    if (row.fileId !== uploaded.id) await fileService.softDelete(uploaded.id)
    return dto(row)
  } catch (error) { await fileService.softDelete(uploaded.id); throw error }
}

export async function updateContestMaterial(user: JwtPayload, contestId: number, materialId: number, description: string | null) {
  await requireContestMaterialAccess(user, contestId, true)
  return prisma.$transaction(async tx => {
    const before = await tx.contestMaterial.findFirst({ where: { id: materialId, contestId, ...active }, include: { File: true } })
    if (!before) throw new ContestMaterialError(404, '比赛资料不存在')
    const updated = await tx.contestMaterial.updateMany({ where: { id: materialId, contestId, withdrawnAt: null }, data: { description } })
    if (!updated.count) throw new ContestMaterialError(409, '资料已被撤下，请刷新列表')
    await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'contest.material.update', targetType: 'contest', targetId: String(contestId),
      metadata: { materialId, before: before.description, after: description } } })
    return dto({ ...before, description })
  })
}

export async function withdrawContestMaterial(user: JwtPayload, contestId: number, materialId: number) {
  await requireContestMaterialAccess(user, contestId, true)
  await prisma.$transaction(async tx => {
    const changed = await tx.contestMaterial.updateMany({ where: { id: materialId, contestId, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    if (!changed.count) throw new ContestMaterialError(404, '比赛资料不存在')
    await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'contest.material.withdraw', targetType: 'contest', targetId: String(contestId), metadata: { materialId } } })
  })
  return { id: materialId }
}

export async function downloadContestMaterial(user: JwtPayload, contestId: number, materialId: number) {
  const access = await requireContestMaterialAccess(user, contestId)
  if (!access.available) throw new ContestMaterialError(404, '比赛资料不存在')
  const row = await prisma.contestMaterial.findFirst({ where: { id: materialId, contestId, ...active } })
  if (!row) throw new ContestMaterialError(404, '比赛资料不存在')
  return fileService.download(row.fileId)
}
