import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '../prisma'
import { STORAGE_ROOT, STORAGE_DIRS } from '../config/storage'
import { resolveStoragePath } from './file-security'
import logger from './logger'

// 先持久化删除意图和不可访问状态，再执行可重试的文件操作。
export async function requestFileDeletion(fileId: number, mode: 'SOFT' | 'HARD') {
  const job = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${fileId}::int, 7139) IS NULL AS locked`
    const file = await tx.file.findUnique({ where: { id: fileId } })
    if (!file) return null
    // 原题可解除关联，活动仍引用的文件不能移入回收站。
    if (file.ownerType === 'problem' && await tx.activityEvaluationSnapshot.findFirst({
      where: { problemId: Number(file.ownerId), snapshot: { path: ['content', 'fileIds'], array_contains: [fileId] } },
      select: { referenceId: true },
    })) return null
    if (file.storageType !== 'local') throw new Error('不支持的文件存储类型')
    const existing = await tx.fileDeletionJob.findUnique({ where: { fileId } })
    const id = existing?.id || crypto.randomUUID()
    const nextMode = mode === 'HARD' || existing?.mode === 'HARD' ? 'HARD' : 'SOFT'
    await tx.file.update({ where: { id: fileId }, data: { status: 'deleted', deletedAt: file.deletedAt || new Date() } })
    return tx.fileDeletionJob.upsert({ where: { fileId }, create: {
      id, fileId, mode: nextMode, relativePath: file.relativePath, fileName: file.fileName,
      trashName: `${id}-${file.fileName}`, fileSize: file.fileSize, sha256Hash: file.sha256Hash, md5Hash: file.md5Hash,
    }, update: existing?.mode === nextMode ? {} : { mode: nextMode, status: 'PENDING', nextAttemptAt: new Date(), lastError: null } })
  })
  if (job && job.status !== 'SUCCEEDED') await processFileDeletion(job.id)
}

async function exists(filePath: string) {
  try { await fs.stat(filePath); return true } catch (error: any) { if (error?.code === 'ENOENT') return false; throw error }
}

async function syncParent(filePath: string) {
  if (process.platform === 'win32') return
  let directory
  try { directory = await fs.open(path.dirname(filePath), 'r'); await directory.sync() }
  catch (error: any) { if (error?.code !== 'ENOENT') throw error }
  finally { await directory?.close() }
}

export async function processFileDeletion(jobId: string) {
  try {
    await prisma.$transaction(async tx => {
      const found = await tx.fileDeletionJob.findUnique({ where: { id: jobId } })
      if (!found) return
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${found.fileId}::int, 7139) IS NULL AS locked`
      const job = await tx.fileDeletionJob.findUniqueOrThrow({ where: { id: jobId } })
      if (job.status === 'SUCCEEDED') return
      const source = resolveStoragePath(STORAGE_ROOT, job.relativePath, job.fileName)
      const trash = resolveStoragePath(STORAGE_ROOT, STORAGE_DIRS.trash, job.trashName)
      if (job.mode === 'SOFT') {
        const sourceExists = await exists(source)
        const trashExists = await exists(trash)
        if (sourceExists && trashExists) throw new Error('FILE_DELETE_PATH_CONFLICT')
        if (!sourceExists && !trashExists) throw new Error('FILE_DELETE_SOURCE_MISSING')
        const bytes = await fs.readFile(sourceExists ? source : trash)
        if (bytes.length !== job.fileSize || (job.sha256Hash && crypto.createHash('sha256').update(bytes).digest('hex') !== job.sha256Hash)
            || (job.md5Hash && crypto.createHash('md5').update(bytes).digest('hex') !== job.md5Hash)) throw new Error('FILE_DELETE_CONTENT_MISMATCH')
        if (sourceExists) { await fs.mkdir(path.dirname(trash), { recursive: true }); await fs.rename(source, trash) }
      } else {
        // 引用未清除时不执行不可逆的物理删除。事务失败仍保留删除意图和墓碑。
        await tx.file.deleteMany({ where: { id: job.fileId, status: 'deleted' } })
        await fs.rm(source, { force: true })
        await fs.rm(trash, { force: true })
      }
      await syncParent(source)
      await syncParent(trash)
      await tx.fileDeletionJob.update({ where: { id: job.id }, data: { status: 'SUCCEEDED', completedAt: new Date(), lastError: null, attempts: { increment: 1 } } })
    }, { timeout: 30_000 })
  } catch (error) {
    // 错误仅记稳定代码，不把私有文件路径写入日志或响应。
    const code = error instanceof Error && /^FILE_DELETE_[A-Z_]+$/.test(error.message) ? error.message : 'FILE_DELETE_RETRY_REQUIRED'
    await prisma.fileDeletionJob.updateMany({ where: { id: jobId, status: 'PENDING' }, data: { lastError: code, attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 60_000) } })
    logger.warn('file_deletion_deferred', { action: 'file_delete', metadata: { jobId, code } })
  }
}

export async function reconcileFileDeletions() {
  const jobs = await prisma.fileDeletionJob.findMany({ where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } }, orderBy: { createdAt: 'asc' }, take: 25 })
  for (const job of jobs) await processFileDeletion(job.id)
  return jobs.length
}

export function startFileDeletionReconciler() {
  let stopped = false
  let inFlight: Promise<unknown> | null = null
  const run = () => {
    if (stopped || inFlight) return
    inFlight = reconcileFileDeletions().catch(error => logger.error('file_deletion_reconcile_failed', error, { action: 'file_delete' })).finally(() => { inFlight = null })
  }
  const timer = setInterval(run, 30_000)
  timer.unref()
  run()
  return async () => { stopped = true; clearInterval(timer); await inFlight }
}
