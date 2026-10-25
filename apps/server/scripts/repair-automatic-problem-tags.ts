import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import dotenv from 'dotenv'
import { AutomaticTagRepairPreviewSchema, AutomaticTagRepairReceiptSchema, AccountRoleSchema } from '@oi-manager/contracts'

const args = process.argv.slice(2)
function option(name: string) { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1] }
function required(name: string) { const value = option(name); if (!value || value.startsWith('--')) throw new Error('缺少必要参数：' + name); return value }
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
async function main() {
  dotenv.config({ path: path.resolve(required('--env-file')) })
  if (!process.env.DATABASE_URL) throw new Error('没有配置数据库')
  const database = new URL(process.env.DATABASE_URL)
  const target = hash(JSON.stringify({ host: database.hostname, port: database.port || '5432', database: database.pathname,
    account: database.username, schema: database.searchParams.get('schema') || 'public' }))
  const { prisma } = await import('../src/prisma')
  const { previewAutomaticTagRepair, applyAutomaticTagRepair } = await import('../src/modules/problem/problem-tags-repair.service')
  try {
    const account = await prisma.user.findUnique({ where: { username: required('--actor') }, select: { id: true, username: true, role: true, status: true } })
    const role = AccountRoleSchema.safeParse(account?.role)
    if (!account || account.status !== 'active' || !role.success || !['platform_admin', 'super_admin'].includes(role.data)) throw new Error('必须指定有效的平台题库管理者')
    const actor = { userId: account.id, username: account.username, accountRole: role.data }
    const output = path.resolve(required('--output'))
    const directory = await fs.stat(path.dirname(output))
    if (!directory.isDirectory() || (directory.mode & 0o077)) throw new Error('输出目录必须为仅当前用户可读写的专用目录')
    if (!args.includes('--apply')) {
      const ids = await prisma.problemTagAssignment.findMany({ where: { scopeKey: 'problem', source: 'IMPORTED',
        Problem: { status: 'published', libraryScope: 'platform' } }, distinct: ['problemId'], select: { problemId: true }, orderBy: { problemId: 'asc' } })
      const items = []
      for (const item of ids) items.push(AutomaticTagRepairPreviewSchema.parse(await previewAutomaticTagRepair(actor, item.problemId)))
      const report = { task: 'automatic-problem-tags-v3', target, actor: account.id, createdAt: new Date().toISOString(), items }
      const content = JSON.stringify(report, null, 2)
      await fs.writeFile(output, content, { flag: 'wx', mode: 0o600 })
      console.log(JSON.stringify({ preview: output, sha256: hash(content), problems: items.length,
        changes: items.flatMap(item => item.changes).reduce((total, change) => ({ ...total, [change.action]: (total[change.action] || 0) + 1 }), {} as Record<string, number>) }))
      return
    }
    const content = await fs.readFile(path.resolve(required('--preview')), 'utf8')
    if (hash(content) !== required('--confirm-preview-sha256')) throw new Error('预览文件校验失败')
    const preview = JSON.parse(content)
    if (preview.task !== 'automatic-problem-tags-v3' || preview.target !== target || preview.actor !== account.id || !Array.isArray(preview.items)) throw new Error('任务、数据库或操作者与预览不一致')
    const backup = path.resolve(required('--backup-file'))
    const backupStat = await fs.stat(backup)
    if (!backupStat.isFile() || backupStat.size < 1) throw new Error('缺少迁移前数据库备份')
    const backupSha256 = hash(await fs.readFile(backup))
    if (backupSha256 !== required('--backup-sha256')) throw new Error('备份校验值与已验证回执不一致')
    const items = preview.items.map((item: unknown) => AutomaticTagRepairPreviewSchema.parse(item))
    if (new Set(items.map((item: { problemId: number }) => item.problemId)).size !== items.length) throw new Error('预览存在重复题目')
    // 先全量复核；写入事务仍逐题再次校验，发生并发变更立即停止并保留已应用回执。
    for (const item of items) {
      if ((await previewAutomaticTagRepair(actor, item.problemId)).digest !== item.digest) throw new Error('预览已经过期，请重新预览')
    }
    const receipt = { task: preview.task, target, previewSha256: hash(content), backup, backupSha256,
      startedAt: new Date().toISOString(), status: 'applying', items: [] as unknown[] }
    await fs.writeFile(output, JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 })
    try {
      for (const item of items) {
        if (!item.changes.some((change: { action: string }) => ['withdraw', 'add'].includes(change.action))) continue
        receipt.items.push(AutomaticTagRepairReceiptSchema.parse(await applyAutomaticTagRepair(actor, item.problemId, item.digest)))
        await fs.writeFile(output, JSON.stringify(receipt, null, 2), { mode: 0o600 })
      }
      receipt.status = 'completed'
    } catch (error) {
      receipt.status = 'stopped'
      throw error
    } finally { await fs.writeFile(output, JSON.stringify(receipt, null, 2), { mode: 0o600 }) }
    console.log(JSON.stringify({ receipt: output, appliedProblems: receipt.items.length, status: receipt.status }))
  } finally { await prisma.$disconnect() }
}
void main().catch(error => { console.error(error instanceof Error ? error.message : '自动标签修复未完成'); process.exitCode = 1 })
