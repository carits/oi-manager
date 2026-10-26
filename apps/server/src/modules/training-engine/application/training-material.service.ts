import type { JwtPayload } from '@oi-manager/shared'
import type { ActivityMaterial } from '@oi-manager/contracts'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { fileService } from '../../../lib/storage'
import { TrainingMaterialError, requireTrainingMaterialAccess } from './training-material-access'

type Material = Prisma.TrainingSessionMaterialGetPayload<{ include: { File: true } }>
function dto(row: Material): ActivityMaterial {
  return { id: row.id, fileName: row.File.originalName, fileSize: row.File.fileSize,
    mimeType: row.File.mimeType, description: row.description, uploadedAt: row.uploadedAt.toISOString(),
    downloadUrl: `/api/training-sessions/${row.sessionId}/materials/${row.id}/download` }
}
const active = { withdrawnAt: null, File: { status: 'active', deletedAt: null } } as const

export async function listTrainingMaterials(user: JwtPayload, sessionId: number) {
  const access = await requireTrainingMaterialAccess(user, sessionId)
  const rows = access.available ? await prisma.trainingSessionMaterial.findMany({
    where: { sessionId, ...active }, include: { File: true }, orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
  }) : []
  return { ...access, items: rows.map(dto) }
}

export async function uploadTrainingMaterial(user: JwtPayload, sessionId: number, file: Express.Multer.File | undefined,
  input: { description?: string; requestKey: string }) {
  await requireTrainingMaterialAccess(user, sessionId, true)
  if (!file) throw new TrainingMaterialError(422, '请选择资料文件')
  const existing = await prisma.trainingSessionMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
  if (existing) {
    if (existing.sessionId !== sessionId || existing.uploadedBy !== user.userId || existing.withdrawnAt) {
      throw new TrainingMaterialError(409, '本次上传请求已处理，请重新选择文件')
    }
    return dto(existing)
  }
  let uploaded: Awaited<ReturnType<typeof fileService.uploadFromMulter>>
  try {
    uploaded = await fileService.uploadFromMulter(file, { category: 'attachment', ownerType: 'training_material', ownerId: String(sessionId), isPublic: false })
  } catch { throw new TrainingMaterialError(422, '文件格式、内容或大小不符合上传要求') }
  try {
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`training-material:${input.requestKey}`}, 0))`
      const duplicate = await tx.trainingSessionMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
      if (duplicate) {
        if (duplicate.sessionId !== sessionId || duplicate.uploadedBy !== user.userId || duplicate.withdrawnAt) throw new TrainingMaterialError(409, '上传请求冲突')
        return duplicate
      }
      await requireTrainingMaterialAccess(user, sessionId, true)
      const created = await tx.trainingSessionMaterial.create({ data: { sessionId, fileId: uploaded.id, uploadedBy: user.userId,
        description: input.description || null, requestKey: input.requestKey }, include: { File: true } })
      await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'training.material.upload', targetType: 'training', targetId: String(sessionId),
        metadata: { materialId: created.id, fileId: uploaded.id, organizationId: user.organizationId || null } } })
      return created
    })
    if (row.fileId !== uploaded.id) await fileService.softDelete(uploaded.id)
    return dto(row)
  } catch (error) { await fileService.softDelete(uploaded.id); throw error }
}

export async function updateTrainingMaterial(user: JwtPayload, sessionId: number, materialId: number, description: string | null) {
  await requireTrainingMaterialAccess(user, sessionId, true)
  return prisma.$transaction(async tx => {
    const before = await tx.trainingSessionMaterial.findFirst({ where: { id: materialId, sessionId, ...active }, include: { File: true } })
    if (!before) throw new TrainingMaterialError(404, '训练资料不存在')
    const updated = await tx.trainingSessionMaterial.updateMany({ where: { id: materialId, sessionId, withdrawnAt: null }, data: { description } })
    if (!updated.count) throw new TrainingMaterialError(409, '资料已被撤下，请刷新列表')
    await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'training.material.update', targetType: 'training', targetId: String(sessionId),
      metadata: { materialId, before: before.description, after: description } } })
    return dto({ ...before, description })
  })
}

export async function withdrawTrainingMaterial(user: JwtPayload, sessionId: number, materialId: number) {
  await requireTrainingMaterialAccess(user, sessionId, true)
  await prisma.$transaction(async tx => {
    const changed = await tx.trainingSessionMaterial.updateMany({ where: { id: materialId, sessionId, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    if (!changed.count) throw new TrainingMaterialError(404, '训练资料不存在')
    await tx.platformAuditLog.create({ data: { actorUserId: user.userId, action: 'training.material.withdraw', targetType: 'training', targetId: String(sessionId), metadata: { materialId } } })
  })
  return { id: materialId }
}

export async function downloadTrainingMaterial(user: JwtPayload, sessionId: number, materialId: number) {
  const access = await requireTrainingMaterialAccess(user, sessionId)
  if (!access.available) throw new TrainingMaterialError(404, '训练资料不存在')
  const row = await prisma.trainingSessionMaterial.findFirst({ where: { id: materialId, sessionId, ...active } })
  if (!row) throw new TrainingMaterialError(404, '训练资料不存在')
  return fileService.download(row.fileId)
}
