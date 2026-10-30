import type { JwtPayload } from '@oi-manager/shared'
import type { ActivityMaterial } from '@oi-manager/contracts'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { fileService } from '../../lib/storage'
import { AssignmentError } from './assignment.error'
import { requireAssignmentReadScope } from './assignment.policy'

type Material = Prisma.AssignmentMaterialGetPayload<{ include: { File: true } }>
const active = { withdrawnAt: null, File: { status: 'active', deletedAt: null } } as const

function dto(row: Material): ActivityMaterial {
  return {
    id: row.id,
    fileName: row.File.originalName,
    fileSize: row.File.fileSize,
    mimeType: row.File.mimeType,
    description: row.description,
    uploadedAt: row.uploadedAt.toISOString(),
    downloadUrl: '/api/assignments/' + row.assignmentId + '/materials/' + row.id + '/download',
  }
}

async function assertManage(user: JwtPayload, assignmentId: number) {
  const scope = await requireAssignmentReadScope(user.userId, assignmentId)
  if (!scope.manager) throw new AssignmentError(403, 'ASSIGNMENT_FORBIDDEN', '无权管理该作业资料')
  return scope
}

export async function listAssignmentMaterials(user: JwtPayload, assignmentId: number) {
  const scope = await requireAssignmentReadScope(user.userId, assignmentId)
  const rows = await prisma.assignmentMaterial.findMany({
    where: { assignmentId, ...active },
    include: { File: true },
    orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
  })
  return { items: rows.map(dto), canManage: scope.manager, available: true }
}

export async function uploadAssignmentMaterial(user: JwtPayload, assignmentId: number, file: Express.Multer.File | undefined,
  input: { description?: string; requestKey: string }) {
  await assertManage(user, assignmentId)
  if (!file) throw new AssignmentError(422, 'MATERIAL_FILE_REQUIRED', '请选择资料文件')
  const existing = await prisma.assignmentMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
  if (existing) {
    if (existing.assignmentId !== assignmentId || existing.uploadedBy !== user.userId || existing.withdrawnAt) {
      throw new AssignmentError(409, 'MATERIAL_REQUEST_CONFLICT', '本次上传请求已处理，请重新选择文件')
    }
    return dto(existing)
  }
  let uploaded: Awaited<ReturnType<typeof fileService.uploadFromMulter>>
  try {
    uploaded = await fileService.uploadFromMulter(file, {
      category: 'attachment', ownerType: 'assignment_material', ownerId: String(assignmentId), isPublic: false,
    })
  } catch {
    throw new AssignmentError(422, 'MATERIAL_FILE_INVALID', '文件格式、内容或大小不符合上传要求')
  }
  try {
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', 'assignment-material:' + input.requestKey)
      const duplicate = await tx.assignmentMaterial.findUnique({ where: { requestKey: input.requestKey }, include: { File: true } })
      if (duplicate) {
        if (duplicate.assignmentId !== assignmentId || duplicate.uploadedBy !== user.userId || duplicate.withdrawnAt) {
          throw new AssignmentError(409, 'MATERIAL_REQUEST_CONFLICT', '上传请求冲突')
        }
        return duplicate
      }
      const created = await tx.assignmentMaterial.create({
        data: { assignmentId, fileId: uploaded.id, uploadedBy: user.userId, description: input.description || null, requestKey: input.requestKey },
        include: { File: true },
      })
      await tx.platformAuditLog.create({
        data: {
          actorUserId: user.userId, action: 'assignment.material.upload', targetType: 'assignment',
          targetId: String(assignmentId),
          metadata: { materialId: created.id, fileId: uploaded.id, organizationId: user.organizationId || null },
        },
      })
      return created
    })
    if (row.fileId !== uploaded.id) await fileService.softDelete(uploaded.id)
    return dto(row)
  } catch (error) {
    await fileService.softDelete(uploaded.id)
    throw error
  }
}

export async function updateAssignmentMaterial(user: JwtPayload, assignmentId: number, materialId: number, description: string | null) {
  await assertManage(user, assignmentId)
  return prisma.$transaction(async tx => {
    const before = await tx.assignmentMaterial.findFirst({ where: { id: materialId, assignmentId, ...active }, include: { File: true } })
    if (!before) throw new AssignmentError(404, 'MATERIAL_NOT_FOUND', '作业资料不存在')
    const changed = await tx.assignmentMaterial.updateMany({ where: { id: materialId, assignmentId, withdrawnAt: null }, data: { description } })
    if (!changed.count) throw new AssignmentError(409, 'MATERIAL_STALE', '资料已被撤下，请刷新列表')
    await tx.platformAuditLog.create({
      data: {
        actorUserId: user.userId, action: 'assignment.material.update', targetType: 'assignment',
        targetId: String(assignmentId), metadata: { materialId, before: before.description, after: description },
      },
    })
    return dto({ ...before, description })
  })
}

export async function withdrawAssignmentMaterial(user: JwtPayload, assignmentId: number, materialId: number) {
  await assertManage(user, assignmentId)
  await prisma.$transaction(async tx => {
    const changed = await tx.assignmentMaterial.updateMany({ where: { id: materialId, assignmentId, withdrawnAt: null }, data: { withdrawnAt: new Date() } })
    if (!changed.count) throw new AssignmentError(404, 'MATERIAL_NOT_FOUND', '作业资料不存在')
    await tx.platformAuditLog.create({
      data: {
        actorUserId: user.userId, action: 'assignment.material.withdraw', targetType: 'assignment',
        targetId: String(assignmentId), metadata: { materialId },
      },
    })
  })
  return { id: materialId }
}

export async function downloadAssignmentMaterial(user: JwtPayload, assignmentId: number, materialId: number) {
  await requireAssignmentReadScope(user.userId, assignmentId)
  const row = await prisma.assignmentMaterial.findFirst({ where: { id: materialId, assignmentId, ...active } })
  if (!row) throw new AssignmentError(404, 'MATERIAL_NOT_FOUND', '作业资料不存在')
  return fileService.download(row.fileId)
}
