import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const task = 'boe-all-chat-clear-20261026'
const hash = value => createHash('sha256').update(value).digest('hex')
const encode = value => JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString() : item)
const owners = ['chat_sticker', 'chat_sticker_import']
const tables = ['directMessage', 'chatSticker', 'chatStickerPack', 'chatStickerImport', 'chatUserEvent']
const protectedTables = ['user', 'friendship', 'friendRequest', 'userBlock', 'directConversation',
  'directConversationMember', 'problem', 'submission', 'team', 'organization', 'trainingSession', 'assignment']

export async function snapshot(db) {
  const counts = {}
  const digests = {}
  for (const table of tables) {
    const rows = await db[table].findMany({ orderBy: { id: 'asc' } })
    counts[table] = rows.length
    digests[table] = hash(encode(rows))
  }
  const conversations = await db.directConversation.findMany({ orderBy: { id: 'asc' } })
  const members = await db.directConversationMember.findMany({ orderBy: { id: 'asc' } })
  const refs = await db.blobReference.findMany({ where: { ownerType: { in: owners } }, orderBy: { id: 'asc' } })
  for (const [name, rows] of Object.entries({ conversations, members, refs })) digests[name] = hash(encode(rows))
  counts.stickerReferences = refs.length
  counts.reports = await db.chatReport.count()
  const preserved = {}
  for (const table of protectedTables) preserved[table] = await db[table].count()
  return { counts, digests, preserved }
}

export async function clearChat(db, expected, actorId, metadata) {
  return db.$transaction(async tx => {
    // 与维护窗口共同防止发送、举报和表情导入在清理中途插入。
    await tx.$executeRaw`LOCK TABLE "DirectMessage", "DirectConversation", "DirectConversationMember", "ChatSticker", "ChatStickerPack", "ChatStickerImport", "ChatUserEvent", "ChatReport", "BlobReference" IN EXCLUSIVE MODE`
    const before = await snapshot(tx)
    if (encode(before) !== encode(expected)) throw new Error('预览已过期，拒绝写入')
    if (before.counts.reports) throw new Error('存在举报保全记录，需单独确认保全范围')
    const refs = await tx.blobReference.findMany({ where: { ownerType: { in: owners } }, select: { blobId: true } })
    const conversations = await tx.directConversation.findMany({ select: { id: true, lastMessageSeq: true } })
    await tx.directMessage.deleteMany()
    await tx.chatUserEvent.deleteMany()
    await tx.chatStickerImport.deleteMany()
    await tx.chatSticker.deleteMany()
    await tx.chatStickerPack.deleteMany()
    await tx.blobReference.deleteMany({ where: { ownerType: { in: owners } } })
    await tx.blobObject.updateMany({ where: { id: { in: [...new Set(refs.map(ref => ref.blobId))] },
      References: { none: {} }, StickerAssets: { none: {} }, StickerPosters: { none: {} } },
      data: { deleteAfter: new Date(Date.now() + 30 * 86400000) } })
    for (const conversation of conversations) {
      // 不回退消息序列，避免旧客户端游标与新消息身份重复。
      await tx.directConversationMember.updateMany({ where: { conversationId: conversation.id }, data: {
        unreadCount: 0, lastReadSeq: conversation.lastMessageSeq, clearedThroughSeq: conversation.lastMessageSeq } })
    }
    await tx.directConversation.updateMany({ data: { lastMessageAt: null, lastMessagePreview: null } })
    const after = await snapshot(tx)
    if (Object.values(after.counts).some(value => value !== 0)) throw new Error('清理后仍有聊天内容，事务回滚')
    if (encode(after.preserved) !== encode(before.preserved)) throw new Error('保留对象数量变化，事务回滚')
    await tx.platformAuditLog.create({ data: { actorUserId: actorId, action: task, targetType: 'chat',
      targetId: 'BOE', metadata: { ...metadata, before: before.counts, after: after.counts, preserved: after.preserved } } })
    return { before: before.counts, after: after.counts, preserved: after.preserved }
  }, { timeout: 60000, maxWait: 10000, isolationLevel: 'Serializable' })
}

async function main() {
  const args = process.argv.slice(2)
  function option(name) { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
  function required(name) { const value = option(name); if (!value || value.startsWith('--')) throw new Error('缺少参数 ' + name); return value }
  const runtime = path.resolve(required('--runtime-root'))
  const require = createRequire(path.join(runtime, 'apps/server/package.json'))
  require('dotenv').config({ path: path.resolve(required('--env-file')) })
  const { PrismaClient } = require('@prisma/client')
  const database = new URL(process.env.DATABASE_URL)
  const target = hash(encode({ host: database.hostname, port: database.port || '5432', database: database.pathname,
    schema: database.searchParams.get('schema') || 'public', account: database.username }))
  const output = path.resolve(required('--output'))
  const directory = await fs.stat(path.dirname(output))
  if (!directory.isDirectory() || (directory.mode & 0o077)) throw new Error('审计输出目录必须为0700')
  const db = new PrismaClient()
  try {
    const actor = await db.user.findUnique({ where: { username: required('--actor') }, select: { id: true, role: true, status: true } })
    if (!actor || actor.status !== 'active' || !['platform_admin', 'super_admin'].includes(actor.role)) throw new Error('操作者不是有效的平台管理员')
    if (!args.includes('--apply')) {
      const data = await db.$transaction(tx => snapshot(tx), { isolationLevel: 'RepeatableRead', timeout: 60000 })
      const preview = { task, target, actorId: actor.id, createdAt: new Date().toISOString(), ...data }
      const content = encode(preview)
      await fs.writeFile(output, content, { flag: 'wx', mode: 0o600 })
      console.log(encode({ preview: output, sha256: hash(content), counts: data.counts, preserved: data.preserved }))
      if (data.counts.reports) throw new Error('存在举报保全记录，禁止直接清理')
      return
    }
    if (required('--confirm') !== 'BOE_ALL_CHAT') throw new Error('未确认本次全站聊天清理范围')
    const content = await fs.readFile(path.resolve(required('--preview')), 'utf8')
    if (hash(content) !== required('--confirm-preview-sha256')) throw new Error('预览摘要不一致')
    const preview = JSON.parse(content)
    if (preview.task !== task || preview.target !== target || preview.actorId !== actor.id) throw new Error('任务、数据库或操作者与预览不一致')
    const backup = path.resolve(required('--backup-file'))
    const backupBytes = await fs.readFile(backup)
    const backupSha256 = hash(backupBytes)
    if (!backupBytes.length || backupSha256 !== required('--backup-sha256')) throw new Error('备份校验失败')
    const receipt = { task, target, actorId: actor.id, backup, backupSha256, previewSha256: hash(content),
      startedAt: new Date().toISOString(), status: 'prepared' }
    await fs.writeFile(output, encode(receipt), { flag: 'wx', mode: 0o600 })
    const result = await clearChat(db, { counts: preview.counts, digests: preview.digests, preserved: preview.preserved },
      actor.id, { backup, backupSha256, previewSha256: hash(content) })
    Object.assign(receipt, { status: 'completed', completedAt: new Date().toISOString(), ...result })
    await fs.writeFile(output, encode(receipt), { mode: 0o600 })
    console.log(encode(receipt))
  } finally { await db.$disconnect() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : '聊天清理未完成'); process.exitCode = 1 })
}
