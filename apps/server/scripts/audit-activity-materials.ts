import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import dotenv from 'dotenv'

const envIndex = process.argv.indexOf('--env-file')
if (envIndex < 0 || !process.argv[envIndex + 1]) throw new Error('必须显式指定 --env-file；本任务只读，不写入业务数据')
const envFile = path.resolve(process.argv[envIndex + 1])
if (!fs.existsSync(envFile)) throw new Error('指定的环境文件不存在')
dotenv.config({ path: envFile, override: true })

async function main() {
  const { prisma } = await import('../src/prisma')
  const { fileService } = await import('../src/lib/storage')
  try {
    const rows = await prisma.contestResource.findMany({ where: { fileType: { notIn: ['statement', 'solution'] } }, orderBy: { id: 'asc' } })
    const blockers: Array<{ resourceId: number; reason: string }> = []
    const objects: Array<{ resourceId: number; fileId: number; fileSize: number; sha256: string }> = []
    for (const row of rows) {
      const raw = row.fileUrl.match(/^\/api\/files\/([1-9]\d*)\/(?:download|public)$/)?.[1]
        || row.fileUrl.match(/^\/api\/files\/download\/([1-9]\d*)$/)?.[1]
      if (!raw) { blockers.push({ resourceId: row.id, reason: '缺少可校验的托管文件引用' }); continue }
      const file = await prisma.file.findUnique({ where: { id: Number(raw) } })
      if (!file || file.status !== 'active' || file.deletedAt || file.category === 'testdata') {
        blockers.push({ resourceId: row.id, reason: '文件不存在、不可用或属于评测数据' }); continue
      }
      if (row.contestProblemId === null) {
        const actor = await prisma.user.findFirst({ where: { id: Number(row.uploadedBy) || -1 }, select: { id: true } })
        const shared = await prisma.contestResource.count({ where: { fileUrl: row.fileUrl, id: { not: row.id } } })
        if (!actor || String(actor.id) !== row.uploadedBy || shared || !['contest', 'contest_material'].includes(file.ownerType)
          || file.ownerId !== String(row.contestId) || file.isPublic || file.relativePath.startsWith('public/')) {
          blockers.push({ resourceId: row.id, reason: '整场文件归属、私有性、操作者或引用不唯一' }); continue
        }
      }
      try {
        const content = await fileService.download(file.id)
        const sha256 = crypto.createHash('sha256').update(content.buffer).digest('hex')
        if (content.buffer.length !== file.fileSize || file.sha256Hash && file.sha256Hash !== sha256) throw new Error('摘要不一致')
        objects.push({ resourceId: row.id, fileId: file.id, fileSize: file.fileSize, sha256 })
      } catch { blockers.push({ resourceId: row.id, reason: '物理文件缺失、长度或摘要不一致' }) }
    }
    const unbound = rows.filter(row => row.contestProblemId === null)
    let migratedCount: number | null = null
    if (process.argv.includes('--verify-migrated')) {
      const materials = await prisma.contestMaterial.findMany({ where: { legacyResourceId: { not: null } }, include: { File: true } })
      migratedCount = materials.length
      for (const row of unbound) {
        const material = materials.find(item => item.legacyResourceId === row.id)
        if (!material || material.contestId !== row.contestId || material.File.ownerType !== 'contest_material' || material.File.isPublic) {
          blockers.push({ resourceId: row.id, reason: '迁移后归属或私有文件引用不一致' })
        }
      }
      if (migratedCount !== unbound.length) blockers.push({ resourceId: 0, reason: '迁移前后资料记录数不一致' })
    }
    console.log(JSON.stringify({ readOnly: true, resourceCount: rows.length, unboundCount: unbound.length, migratedCount, objects, blockers }, null, 2))
    if (blockers.length) process.exitCode = 1
  } finally { await prisma.$disconnect() }
}
main().catch(error => { console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/g, 'postgresql://***@') : '资料审计失败'); process.exitCode = 1 })
