/**
 * 存储服务模块
 * 提供统一的文件存储接口，支持本地存储和未来扩展到 OSS
 */

import { requestFileDeletion } from './file-deletion'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { prisma } from '../prisma'
import {
  STORAGE_ROOT,
  STORAGE_DIRS,
  getFullPath,
  getDirByCategory,
  getSizeLimit,
  ALLOWED_MIME_TYPES,
  ALLOWED_EXTENSIONS
} from '../config/storage'
import type { StorageType, AccessLevel, FileCategory, OwnerType } from '../config/storage'
import type { JwtPayload } from '@oi-manager/shared'
import { collectManagedProblemFileIds } from '../modules/problem-list/application/problem-list-access.service'
import { canModifyProblem, canReadProblem, canReadMigratedStatement } from '../modules/problem/problem.access'
import { canAccessContest } from '../modules/contest/contest.helpers'
import { resolveStoragePath, validateMimeForExtension, validateUploadedFileContent } from './file-security'
import { requireContestMaterialAccess } from '../modules/contest/application/contest-material-access'
import { requireTrainingMaterialAccess } from '../modules/training-engine/application/training-material-access'

/** 浏览器 multipart 文件名按 UTF-8 发送，Busboy/Multer 默认按 Latin-1 解析，此处安全还原。 */
export function decodeMulterFilename(name: string): string {
  if (!name || !/[\u0080-\u00ff]/.test(name) || !/^[\u0000-\u00ff]*$/.test(name)) return name
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(name, 'latin1'))
  } catch {
    return name
  }
}

// ==================== 类型定义 ====================

export interface UploadOptions {
  category: FileCategory
  ownerType: OwnerType
  ownerId: string
  originalName: string
  mimeType: string
  isPublic?: boolean
  description?: string
}

export interface UploadResult {
  id: number
  fileName: string
  originalName: string
  relativePath: string
  fileUrl: string
  fileSize: number
  mimeType: string
  md5Hash?: string
}

export interface StorageProvider {
  upload(buffer: Buffer, options: UploadOptions): Promise<UploadResult>
  download(relativePath: string, fileName: string): Promise<Buffer>
  delete(relativePath: string, fileName: string): Promise<void>
  exists(relativePath: string, fileName: string): boolean
  getUrl(file: { storageType: string; relativePath: string; fileName: string; isPublic: boolean }): string
  move(oldPath: string, oldName: string, newPath: string, newName: string): Promise<void>
}

// ==================== 本地存储提供者 ====================

export class LocalStorageProvider implements StorageProvider {
  /**
   * 上传文件
   */
  async upload(buffer: Buffer, options: UploadOptions): Promise<UploadResult> {
    const {
      category,
      ownerType,
      ownerId,
      originalName,
      mimeType,
      isPublic = false
    } = options

    // 获取目标目录
    const relativePath = getDirByCategory(category, isPublic)
    const targetDir = getFullPath(relativePath)

    // 确保目录存在
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true })
    }

    // 生成安全文件名
    const fileName = this.generateSafeFileName(originalName)

    // 写入文件；如果数据库记录创建失败，必须回滚磁盘文件。
    const filePath = path.join(targetDir, fileName)
    fs.writeFileSync(filePath, buffer)

    const md5Hash = this.calculateMd5(buffer)
    let file
    try {
      file = await prisma.file.create({
        data: {
          storageType: 'local',
          disk: 'default',
          relativePath,
          fileName,
          originalName,
          mimeType,
          fileSize: buffer.length,
          md5Hash,
          sha256Hash: crypto.createHash('sha256').update(buffer).digest('hex'),
          accessLevel: isPublic ? 'public' : 'private',
          isPublic,
          ownerType,
          ownerId,
          category,
          status: 'active'
        }
      })
    } catch (error) {
      try { fs.rmSync(filePath, { force: true }) } catch { /* best effort */ }
      throw error
    }

    // 生成访问 URL
    const fileUrl = this.getUrl(file)

    return {
      id: file.id,
      fileName,
      originalName,
      relativePath,
      fileUrl,
      fileSize: buffer.length,
      mimeType,
      md5Hash
    }
  }

  /**
   * 下载文件
   */
  async download(relativePath: string, fileName: string): Promise<Buffer> {
    const filePath = this.getPhysicalPath(relativePath, fileName)

    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`)
    }

    return fs.readFileSync(filePath)
  }

  /**
   * 删除文件（移动到回收站）
   */
  async delete(relativePath: string, fileName: string): Promise<void> {
    const sourcePath = this.getPhysicalPath(relativePath, fileName)

    if (!fs.existsSync(sourcePath)) {
      return // 文件不存在，直接返回
    }

    // 移动到回收站
    const today = new Date().toISOString().split('T')[0]
    const trashDir = getFullPath(`${STORAGE_DIRS.trash}/${today}`)

    if (!fs.existsSync(trashDir)) {
      fs.mkdirSync(trashDir, { recursive: true })
    }

    const trashPath = path.join(trashDir, fileName)
    fs.renameSync(sourcePath, trashPath)
  }

  /**
   * 检查文件是否存在
   */
  exists(relativePath: string, fileName: string): boolean {
    const filePath = this.getPhysicalPath(relativePath, fileName)
    return fs.existsSync(filePath)
  }

  /**
   * 获取访问 URL
   */
  getUrl(file: { storageType: string; relativePath: string; fileName: string; isPublic: boolean; id?: number }): string {
    if (file.storageType === 'local') {
      // 公开文件返回静态路径（支持缓存）
      if (file.isPublic) {
        return `/uploads/${file.relativePath}/${file.fileName}`
      }
      // 私有文件通过 API 访问（支持认证和下载响应头）
      return `/api/files/${file.id}/download`
    }
    // OSS 等其他存储类型可以在这里扩展
    return `/api/files/${file.id}/download`
  }

  /**
   * 移动文件
   */
  async move(oldPath: string, oldName: string, newPath: string, newName: string): Promise<void> {
    const sourcePath = this.getPhysicalPath(oldPath, oldName)
    const targetDir = getFullPath(newPath)

    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Source file not found: ${sourcePath}`)
    }

    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true })
    }

    const targetPath = path.join(targetDir, newName)
    fs.renameSync(sourcePath, targetPath)
  }

  // ==================== 私有方法 ====================

  /**
   * 获取物理路径
   */
  private getPhysicalPath(relativePath: string, fileName: string): string {
    return resolveStoragePath(STORAGE_ROOT, relativePath, fileName)
  }

  /**
   * 生成安全文件名
   */
  private generateSafeFileName(originalName: string): string {
    const timestamp = Date.now()
    const random = Math.round(Math.random() * 1e9)
    const ext = path.extname(originalName).toLowerCase()

    return `${timestamp}-${random}${ext}`
  }

  /**
   * 计算 MD5 哈希
   */
  private calculateMd5(buffer: Buffer): string {
    return crypto.createHash('md5').update(buffer).digest('hex')
  }
}

// ==================== 存储服务 ====================

class FileService {
  private provider: StorageProvider

  constructor() {
    // 目前只支持本地存储
    this.provider = new LocalStorageProvider()
  }

  /**
   * 上传文件
   */
  async upload(buffer: Buffer, options: UploadOptions): Promise<UploadResult> {
    // 验证文件类型
    this.validateFileType(options.originalName, options.mimeType, options.category)

    // 验证文件大小
    this.validateFileSize(buffer.length, options.category)

    // Do not trust multipart MIME headers: verify binary signatures/text shape.
    validateUploadedFileContent(buffer, options.originalName)

    return this.provider.upload(buffer, options)
  }

  /**
   * 上传文件（从 Multer 文件对象）
   */
  async uploadFromMulter(
    file: Express.Multer.File,
    options: Omit<UploadOptions, 'originalName' | 'mimeType'>
  ): Promise<UploadResult> {
    try {
      const buffer = fs.readFileSync(file.path)
      return await this.upload(buffer, {
        ...options,
        originalName: decodeMulterFilename(file.originalname),
        mimeType: file.mimetype
      })
    } finally {
      try { fs.rmSync(file.path, { force: true }) } catch { /* best effort */ }
    }
  }

  /**
   * 下载文件
   */
  async download(fileId: number): Promise<{ buffer: Buffer; originalName: string; mimeType: string }> {
    const file = await prisma.file.findUnique({
      where: { id: fileId }
    })

    if (!file) {
      throw new Error('File not found')
    }

    if (file.status !== 'active') {
      throw new Error('File is not available')
    }

    const buffer = await this.provider.download(file.relativePath, file.fileName)

    return {
      buffer,
      originalName: file.originalName,
      mimeType: file.mimeType
    }
  }

  /**
   * 软删除文件
   */
  async softDelete(fileId: number): Promise<void> {
    await requestFileDeletion(fileId, 'SOFT')
  }

  async hardDelete(fileId: number): Promise<void> {
    await requestFileDeletion(fileId, 'HARD')
  }

  /**
   * 获取文件信息
   */
  async getFile(fileId: number) {
    return prisma.file.findUnique({
      where: { id: fileId }
    })
  }

  /**
   * 根据业务对象获取文件列表
   */
  async getFilesByOwner(ownerType: OwnerType, ownerId: string, category?: FileCategory) {
    const where: any = {
      ownerType,
      ownerId,
      status: 'active'
    }

    if (category) {
      where.category = category
    }

    return prisma.file.findMany({
      where,
      orderBy: { createdAt: 'desc' }
    })
  }

  /**
   * 获取文件 URL
   */
  getFileUrl(file: { id: number; storageType: string; relativePath: string; fileName: string; isPublic: boolean }): string {
    if (file.isPublic) {
      return this.provider.getUrl(file)
    }
    // 私有文件通过 API 访问
    return `/api/files/${file.id}/download`
  }

  /**
   * 检查文件访问权限
   */
  async checkAccess(user: JwtPayload, fileId: number): Promise<boolean> {
    const file = await prisma.file.findUnique({
      where: { id: fileId }
    })

    if (!file || file.deletedAt || file.status !== 'active') {
      return false
    }

    // 整场资料始终走领域授权，不能被通用下载或错误的公开标志绕过。
    if (file.ownerType === 'contest_material' || file.ownerType === 'training_material') {
      try {
        if (file.deletedAt || file.isPublic) return false
        if (file.ownerType === 'contest_material') {
          const material = await prisma.contestMaterial.findUnique({ where: { fileId }, select: { contestId: true, withdrawnAt: true } })
          return Boolean(material && !material.withdrawnAt && material.contestId === Number(file.ownerId)
            && (await requireContestMaterialAccess(user, material.contestId)).available)
        }
        const material = await prisma.trainingSessionMaterial.findUnique({ where: { fileId }, select: { sessionId: true, withdrawnAt: true } })
        return Boolean(material && !material.withdrawnAt && material.sessionId === Number(file.ownerId)
          && (await requireTrainingMaterialAccess(user, material.sessionId)).available)
      } catch { return false }
    }

    // 公开文件允许访问
    if (file.isPublic && file.ownerType !== 'problem') {
      return true
    }

    // 根据业务类型检查权限
    switch (file.ownerType) {
      case 'problem': {
        // 检查题目可见性和所有权
        const problem = await prisma.problem.findUnique({ where: { id: Number(file.ownerId) } })
        if (!problem) return false
        if (canModifyProblem(user, problem)) return true
        if (user.organizationId && ['pdf', 'attachment', 'image'].includes(file.category)) {
          const references = await prisma.activityEvaluationSnapshot.findMany({
            where: { activityType: 'assignment', problemId: problem.id, snapshot: { path: ['content', 'fileIds'], array_contains: [fileId] } },
            select: { referenceId: true },
          })
          if (references.length) {
            const rows = await prisma.assignmentProblem.findMany({ where: {
              id: { in: references.map(row => row.referenceId) }, problemId: problem.id, removedAt: null,
              Assignment: { organizationId: user.organizationId },
            }, select: { assignmentId: true } })
            const { requireAssignmentReadScope } = await import('../modules/assignment/assignment.policy')
            for (const row of rows) {
              if (await requireAssignmentReadScope(user.userId, row.assignmentId).catch(() => null)) return true
            }
          }
        }
        if ((!canReadMigratedStatement(user, problem) && !await canReadProblem(user, problem)) || !['pdf', 'attachment', 'image'].includes(file.category)) return false
        // 定向协作只开放题面和公开给协作者的附件，绝不扩大到答案或评测文件。
        const url = `/api/files/${file.id}/download`
        if (problem.statementPdfUrl === url || collectManagedProblemFileIds(problem.description).includes(String(fileId))) return true
        const [statement, attachment] = await Promise.all([
          prisma.problemStatement.findMany({ where: { problemId: problem.id, type: 'statement', isVisible: true, OR: [{ fileUrl: url }, { content: { contains: String(fileId) } }] }, select: { fileUrl: true, content: true } }),
          prisma.problemAttachment.findFirst({ where: { problemId: problem.id, fileUrl: url }, select: { id: true } }),
        ])
        return Boolean(attachment) || statement.some(s => s.fileUrl === url || collectManagedProblemFileIds(s.content).includes(String(fileId)))
      }
      case 'contest': {
        const contestId = Number(file.ownerId)
        if (!Number.isSafeInteger(contestId) || contestId <= 0) return false
        const contest = await prisma.contest.findFirst({
          where: { id: contestId },
          select: {
            id: true,
            teamId: true,
            organizationId: true,
            createdBy: true,
            scope: true,
            Team: { select: { organizationId: true } },
          },
        })
        if (!contest) return false
        const resourceOrganizationId = contest.organizationId || contest.Team?.organizationId || null
        if (resourceOrganizationId !== (user.organizationId ?? null)) return false
        return canAccessContest(user.userId, {
          id: contest.id,
          teamId: contest.teamId,
          organizationId: resourceOrganizationId,
          scope: contest.scope,
        })
      }
      case 'team': {
        // 团队资源：检查是否是团队成员
        return this.checkTeamMembership(user, Number(file.ownerId))
      }
      case 'user': {
        // 用户资源：只有本人可以访问
        return Number(file.ownerId) === user.userId
      }
      default:
        return false
    }
  }

  // ==================== 私有方法 ====================

  /**
   * 验证文件类型
   */
  private validateFileType(originalName: string, mimeType: string, category: FileCategory): void {
    const ext = path.extname(originalName).toLowerCase()

    // avatar 和 image 都使用 image 的扩展名和 MIME 类型
    const effectiveCategory = (category === 'avatar') ? 'image' : category
    const allowedExts = ALLOWED_EXTENSIONS[effectiveCategory] || ALLOWED_EXTENSIONS.attachment
    const allowedMimes = ALLOWED_MIME_TYPES[effectiveCategory] || ALLOWED_MIME_TYPES.attachment

    if (!allowedExts.includes(ext)) {
      throw new Error(`File extension not allowed: ${ext}`)
    }

    if (!allowedMimes.includes(mimeType)) {
      throw new Error(`File type not allowed: ${mimeType}`)
    }

    validateMimeForExtension(originalName, mimeType)
  }

  /**
   * 验证文件大小
   */
  private validateFileSize(size: number, category: string): void {
    const limit = getSizeLimit(category)

    if (size > limit) {
      throw new Error(`File size exceeds limit: ${size} > ${limit}`)
    }
  }

  private async checkTeamMembership(user: JwtPayload, teamId: number): Promise<boolean> {
    const expectedScope = user.organizationId ? 'campus' : 'personal'
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { scope: true, organizationId: true },
    })
    if (!team || team.scope !== expectedScope) return false
    if (expectedScope === 'campus' && team.organizationId !== user.organizationId) return false
    if (expectedScope === 'personal' && team.organizationId) return false

    const member = await prisma.teamMember.findFirst({
      where: { teamId, userId: user.userId, status: 'active' },
    })
    return !!member
  }
}

// 导出单例
export const fileService = new FileService()

// 导出提供者工厂函数（未来扩展用）
export function getStorageProvider(type: StorageType): StorageProvider {
  switch (type) {
    case 'local':
      return new LocalStorageProvider()
    // case 'oss':
    //   return new OSSStorageProvider()
    default:
      throw new Error(`Unknown storage type: ${type}`)
  }
}
