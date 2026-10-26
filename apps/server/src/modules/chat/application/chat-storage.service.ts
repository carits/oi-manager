import { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { fail } from './chat-errors'
import { notifyChatUsers } from './chat-event.service'

type Tx = Prisma.TransactionClient
const defaults = { globalLimitBytes: 100 * 1024 * 1024, perUserLimitBytes: 10 * 1024 * 1024, revision: 1 }

// 发送和清理都先取此锁，再取会话锁，避免并发发送穿透全站上限。
export async function lockChatStorage(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('chat-storage-budget', 0))`
}

async function storageUsage(tx: Tx) {
  const rows = await tx.$queryRaw<Array<{ senderUserId: number; bytes: bigint }>>`
    SELECT "senderUserId", SUM(octet_length(content))::bigint AS bytes
    FROM "DirectMessage" GROUP BY "senderUserId" ORDER BY "senderUserId"`
  return rows.map(row => ({ userId: row.senderUserId, bytes: Number(row.bytes) }))
}

async function policy(tx: Tx) {
  const row = await tx.chatStoragePolicy.findUnique({ where: { id: 1 } })
  return row ? { globalLimitBytes: row.globalLimitBytes, perUserLimitBytes: row.perUserLimitBytes, revision: row.revision } : defaults
}

export async function requireMessageFitsStorage(tx: Tx, content: string) {
  const limits = await policy(tx)
  if (Buffer.byteLength(content, 'utf8') > limits.perUserLimitBytes) {
    fail(422, 'CHAT_MESSAGE_EXCEEDS_STORAGE', '消息内容超过当前单人容量上限，请缩短后发送')
  }
}

async function pruneOldest(tx: Tx, bytesToRemove: number, affected: Set<number>, userId?: number) {
  const sender = userId === undefined ? Prisma.empty : Prisma.sql`WHERE "senderUserId" = ${userId}`
  const rows = await tx.$queryRaw<Array<{ id: number; conversationId: number; senderUserId: number; clientMessageId: string; bytes: number }>>(Prisma.sql`
    WITH ordered AS (
      SELECT id, "conversationId", "senderUserId", "clientMessageId", octet_length(content) AS bytes,
        COALESCE(SUM(octet_length(content)) OVER (
          ORDER BY "createdAt", id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ), 0) AS previous_bytes
      FROM "DirectMessage" ${sender}
    )
    SELECT id, "conversationId", "senderUserId", "clientMessageId", bytes FROM ordered WHERE previous_bytes < ${bytesToRemove}`)
  let freedBytes = 0
  for (let start = 0; start < rows.length; start += 500) {
    const batch = rows.slice(start, start + 500)
    await tx.chatMessageTombstone.createMany({ data: batch.map(row => ({
      conversationId: row.conversationId, senderUserId: row.senderUserId, clientMessageId: row.clientMessageId,
    })), skipDuplicates: true })
    // 旧发送事件尚未记录发送者；回收正文前补齐自己的事件，以保留原限流事实。
    await tx.$executeRaw(Prisma.sql`
      UPDATE "ChatUserEvent" e SET payload = COALESCE(e.payload, '{}'::jsonb) || jsonb_build_object('senderUserId', m."senderUserId")
      FROM "DirectMessage" m WHERE m.id IN (${Prisma.join(batch.map(row => row.id))})
        AND e."messageId" = m.id::text AND e."userId" = m."senderUserId"
        AND e."eventType" = 'message_created' AND e.payload->>'senderUserId' IS NULL`)
    await tx.directMessage.deleteMany({ where: { id: { in: batch.map(row => row.id) } } })
    for (const row of batch) { affected.add(row.conversationId); freedBytes += row.bytes }
  }
  return { deletedMessages: rows.length, freedBytes }
}

async function refreshConversations(tx: Tx, affected: Set<number>) {
  const notifications: Array<{ conversationId: number; userIds: number[] }> = []
  for (const conversationId of [...affected].sort((a, b) => a - b)) {
    await tx.$queryRaw`SELECT id FROM "DirectConversation" WHERE id = ${conversationId} FOR UPDATE`
    const latest = await tx.directMessage.findFirst({ where: { conversationId }, orderBy: { seq: 'desc' } })
    // seq 仍是单调事实，不因删除消息而回退或重用。
    await tx.directConversation.update({ where: { id: conversationId }, data: {
      lastMessagePreview: latest ? latest.messageType === 'sticker' ? '[表情]' : latest.content.slice(0, 120) : null,
      lastMessageAt: latest?.createdAt || null,
    } })
    const members = await tx.directConversationMember.findMany({ where: { conversationId }, orderBy: { userId: 'asc' } })
    for (const member of members) {
      const unreadCount = await tx.directMessage.count({ where: {
        conversationId, senderUserId: { not: member.userId },
        seq: { gt: Math.max(member.lastReadSeq, member.clearedThroughSeq) },
      } })
      await tx.directConversationMember.update({ where: { id: member.id }, data: { unreadCount } })
    }
    notifications.push({ conversationId, userIds: members.map(member => member.userId) })
  }
  // 全部会话锁取完后才分配事件，不能持事件锁再等待另一会话锁。
  for (const { conversationId, userIds } of notifications) {
    await notifyChatUsers(tx, userIds, 'conversation_retained', conversationId)
  }
}

// 调用方必须已持有容量锁；清理、投影和审计与发送/设置保存共用同一事务。
export async function enforceChatStorage(tx: Tx) {
  const limits = await policy(tx)
  const usage = await storageUsage(tx)
  const initialBytes = usage.reduce((sum, user) => sum + user.bytes, 0)
  const affected = new Set<number>()
  let deletedMessages = 0, freedBytes = 0
  for (const user of usage) {
    if (user.bytes <= limits.perUserLimitBytes) continue
    const removed = await pruneOldest(tx, user.bytes - Math.floor(limits.perUserLimitBytes * 0.9), affected, user.userId)
    deletedMessages += removed.deletedMessages
    freedBytes += removed.freedBytes
  }
  const remaining = initialBytes - freedBytes
  if (remaining > limits.globalLimitBytes) {
    const removed = await pruneOldest(tx, remaining - Math.floor(limits.globalLimitBytes * 0.9), affected)
    deletedMessages += removed.deletedMessages
    freedBytes += removed.freedBytes
  }
  if (deletedMessages) {
    await refreshConversations(tx, affected)
    await tx.platformAuditLog.create({ data: {
      action: 'chat_storage_cleaned', targetType: 'ChatStoragePolicy', targetId: '1',
      metadata: { deletedMessages, freedBytes, remainingBytes: initialBytes - freedBytes, policyRevision: limits.revision },
    } })
  }
  return { deletedMessages, freedBytes }
}

export async function runChatStorageMaintenance() {
  return prisma.$transaction(async tx => {
    await lockChatStorage(tx)
    return enforceChatStorage(tx)
  }, { timeout: 60_000 })
}

export async function getChatStorageAdmin() {
  return prisma.$transaction(async tx => {
    const limits = await policy(tx)
    const usage = await storageUsage(tx)
    const latest = await tx.platformAuditLog.findFirst({ where: { action: 'chat_storage_cleaned' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    const metadata = latest?.metadata as { deletedMessages: number; freedBytes: number } | null
    return {
      policy: limits, usageBytes: usage.reduce((sum, user) => sum + user.bytes, 0),
      lastCleanup: latest && metadata ? { createdAt: latest.createdAt.toISOString(), deletedMessages: metadata.deletedMessages, freedBytes: metadata.freedBytes } : null,
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}

export async function updateChatStorageAdmin(actorUserId: number, input: { globalLimitBytes: number; perUserLimitBytes: number; revision: number }) {
  const mib = 1024 * 1024
  if (![input.globalLimitBytes, input.perUserLimitBytes, input.revision].every(Number.isSafeInteger) ||
    input.perUserLimitBytes < 1024 || input.globalLimitBytes < input.perUserLimitBytes || input.globalLimitBytes > 1024 * mib || input.revision < 1) {
    fail(422, 'CHAT_STORAGE_LIMIT_INVALID', '单人容量须至少为 1 KB，且不得超过全站容量；全站最大为 1024 MB')
  }
  await prisma.$transaction(async tx => {
    await lockChatStorage(tx)
    const current = await policy(tx)
    if (current.revision !== input.revision) fail(409, 'CHAT_STORAGE_POLICY_CHANGED', '容量设置已被其他管理员修改，请刷新后重试')
    const after = { globalLimitBytes: input.globalLimitBytes, perUserLimitBytes: input.perUserLimitBytes, revision: current.revision + 1 }
    await tx.chatStoragePolicy.upsert({ where: { id: 1 }, create: { id: 1, ...after }, update: after })
    await tx.platformAuditLog.create({ data: { actorUserId, action: 'chat_storage_policy_updated', targetType: 'ChatStoragePolicy', targetId: '1', metadata: { before: current, after } } })
    await enforceChatStorage(tx)
  }, { timeout: 60_000 })
  return getChatStorageAdmin()
}
