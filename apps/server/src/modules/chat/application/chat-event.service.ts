import type { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { fail } from './chat-errors'

export async function notifyChatUsers(tx: Prisma.TransactionClient, userIds: number[], eventType: string, conversationId?: number, messageId?: number, payload?: Prisma.InputJsonValue) {
  // 分配 ID 前串行提交，避免较大事件先提交而让 SSE 游标永久越过较小事件。
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('chat-event-commit-order', 0))`
  for (const userId of [...new Set(userIds)].sort((a, b) => a - b)) {
    const event = await tx.chatUserEvent.create({ data: {
      userId, eventType, conversationId: conversationId == null ? null : String(conversationId),
      messageId: messageId == null ? null : String(messageId), payload,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    } })
    await tx.$executeRaw`SELECT pg_notify('chat_user_events', ${JSON.stringify({ userId, eventId: event.id.toString() })})`
  }
}

export async function eventBacklog(userId: number, afterId: bigint, take = 200) {
  return prisma.chatUserEvent.findMany({ where: { userId, id: { gt: afterId }, expiresAt: { gt: new Date() } }, orderBy: { id: 'asc' }, take })
}

export async function isEventCursorExpired(userId: number, cursor: bigint) {
  if (cursor <= 0n) return false
  return !await prisma.chatUserEvent.findFirst({ where: { userId, id: cursor, expiresAt: { gt: new Date() } }, select: { id: true } })
}

export async function latestEventCursor(userId: number) {
  return (await prisma.chatUserEvent.findFirst({ where: { userId, expiresAt: { gt: new Date() } }, orderBy: { id: 'desc' }, select: { id: true } }))?.id || 0n
}

export async function resolveEventCursor(userId: number, rawCursor?: string) {
  let cursor = 0n
  try { cursor = rawCursor === undefined ? await latestEventCursor(userId) : BigInt(rawCursor) }
  catch { fail(422, 'INVALID_EVENT_CURSOR', '实时事件游标无效') }
  if (cursor < 0n) fail(422, 'INVALID_EVENT_CURSOR', '实时事件游标无效')
  const resync = rawCursor !== undefined && await isEventCursorExpired(userId, cursor)
  return { cursor: resync ? await latestEventCursor(userId) : cursor, resync }
}
