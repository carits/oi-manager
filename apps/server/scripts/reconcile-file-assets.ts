import 'dotenv/config'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '../src/prisma'
import { STORAGE_ROOT } from '../src/config/storage'
import { resolveStoragePath } from '../src/lib/file-security'

// 默认只读。恢复仅限明确指定的已解包、已核验备份，不修改数据库业务记录。
const restore = process.argv.includes('--restore-known-files')
const backupArgument = process.argv.find(value => value.startsWith('--verified-backup-root='))?.split('=').slice(1).join('=')

async function checkedBytes(root: string, file: { relativePath: string; fileName: string; fileSize: number; sha256Hash: string | null; md5Hash: string | null }) {
  const target = resolveStoragePath(root, file.relativePath, file.fileName)
  const realRoot = await fs.realpath(root)
  const real = await fs.realpath(target)
  if (!real.startsWith(realRoot + path.sep)) throw new Error('PATH_OUTSIDE_ROOT')
  const stat = await fs.stat(real)
  if (!stat.isFile() || stat.size !== file.fileSize || stat.size > 100 * 1024 * 1024) throw new Error('SIZE_MISMATCH')
  const bytes = await fs.readFile(real)
  if (!file.sha256Hash && !file.md5Hash) throw new Error('HASH_UNKNOWN')
  if ((file.sha256Hash && crypto.createHash('sha256').update(bytes).digest('hex') !== file.sha256Hash)
    || (file.md5Hash && crypto.createHash('md5').update(bytes).digest('hex') !== file.md5Hash)) throw new Error('HASH_MISMATCH')
  return bytes
}

async function main() {
  if (restore && !backupArgument) throw new Error('恢复必须指定已核验备份根目录')
  const backupRoot = backupArgument ? await fs.realpath(backupArgument) : null
  const storageRoot = await fs.realpath(STORAGE_ROOT)
  if (backupRoot && (backupRoot === storageRoot || backupRoot.startsWith(storageRoot + path.sep) || storageRoot.startsWith(backupRoot + path.sep))) throw new Error('备份必须与当前存储隔离')
  let cursor = 0, checked = 0, restored = 0
  const issues: Array<{ fileId: number; code: string; recoverable: boolean; restored: boolean }> = []
  for (;;) {
    const files = await prisma.file.findMany({ where: { id: { gt: cursor }, storageType: 'local', status: 'active' }, orderBy: { id: 'asc' }, take: 100 })
    if (!files.length) break
    for (const file of files) {
      checked++
      cursor = file.id
      try { await checkedBytes(storageRoot, file); continue } catch (error: any) {
        const code = error?.code === 'ENOENT' ? 'MISSING' : ['SIZE_MISMATCH', 'HASH_MISMATCH', 'HASH_UNKNOWN', 'PATH_OUTSIDE_ROOT'].includes(error?.message) ? error.message : 'UNREADABLE'
        const issue = { fileId: file.id, code, recoverable: false, restored: false }
        issues.push(issue)
        if (!backupRoot || code !== 'MISSING') continue
        let bytes: Buffer
        try { bytes = await checkedBytes(backupRoot, file); issue.recoverable = true } catch { continue }
        if (!restore) continue
        await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(${file.id}::int, 7139) IS NULL AS locked`
          const current = await tx.file.findFirst({ where: { id: file.id, status: 'active', relativePath: file.relativePath, fileName: file.fileName, fileSize: file.fileSize, sha256Hash: file.sha256Hash, md5Hash: file.md5Hash } })
          if (!current) return
          const target = resolveStoragePath(storageRoot, file.relativePath, file.fileName)
          await fs.mkdir(path.dirname(target), { recursive: true })
          if (!(await fs.realpath(path.dirname(target))).startsWith(storageRoot + path.sep)) throw new Error('PATH_OUTSIDE_ROOT')
          const temporary = target + '.' + crypto.randomUUID() + '.restore'
          const handle = await fs.open(temporary, 'wx', 0o600)
          try {
            await handle.writeFile(bytes); await handle.sync(); await handle.close()
            // link 的目标创建是排他的，恢复期间出现的新文件绝不被覆盖。
            await fs.link(temporary, target)
            await checkedBytes(storageRoot, file)
            issue.restored = true; restored++
          } finally { await handle.close().catch(() => undefined); await fs.rm(temporary, { force: true }) }
        }, { timeout: 30_000 })
      }
    }
  }
  const pendingDeletionCount = await prisma.fileDeletionJob.count({ where: { status: 'PENDING' } })
  console.log(JSON.stringify({ checked, restored, pendingDeletionCount, issues, mode: restore ? 'restore-known-files' : 'read-only' }, null, 2))
  if (issues.some(issue => !issue.restored)) process.exitCode = 2
}

main().catch(() => { console.error('附件对账未完成，请检查数据库、存储根目录及备份权限'); process.exitCode = 1 }).finally(() => prisma.$disconnect())
