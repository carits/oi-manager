import assert from 'node:assert/strict'
import test from 'node:test'
import path from 'node:path'
import { createRequire } from 'node:module'
import { snapshot, clearChat } from './clear-boe-chat.mjs'

test('BOE聊天清理：过期预览、举报保全、删除范围和重跑', async t => {
  const url = new URL(process.env.CHAT_CLEANUP_TEST_URL || '')
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname))
  assert.match(url.pathname, /^\/e2e_chat_cleanup_[a-z0-9_]+$/)
  const require = createRequire(path.join(process.env.CHAT_RUNTIME_ROOT, 'apps/server/package.json'))
  const { PrismaClient } = require('@prisma/client')
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  try {
    const [identity] = await db.$queryRaw`SELECT current_database() AS database`
    assert.equal(identity.database, url.pathname.slice(1))
    const actor = await db.user.findFirst({ where: { role: { in: ['platform_admin', 'super_admin'] }, status: 'active' } })
    assert.ok(actor)
    const original = await snapshot(db)
    assert.ok(original.counts.directMessage > 0)
    assert.ok(original.counts.chatSticker > 0)
    assert.equal(original.counts.reports, 0)
    const conversations = await db.directConversation.findMany({ orderBy: { id: 'asc' } })
    const members = await db.directConversationMember.findMany({ orderBy: { id: 'asc' } })
    const friendships = await db.friendship.findMany({ orderBy: { id: 'asc' } })
    const blobs = await db.blobObject.count()
    await t.test('预览变化拒绝且没有部分删除', async () => {
      await assert.rejects(clearChat(db, { ...original, counts: { ...original.counts, directMessage: -1 } }, actor.id, {}), /预览已过期/)
      assert.deepEqual(await snapshot(db), original)
    })
    await t.test('举报证据存在时拒绝，不删除举报或消息', async () => {
      const message = await db.directMessage.findFirst({ include: { Conversation: true } })
      const report = await db.chatReport.create({ data: { conversationId: message.conversationId, messageId: message.id,
        reporterUserId: message.Conversation.userLowId, targetUserId: message.Conversation.userHighId,
        reason: '隔离清理保全测试', evidenceSnapshot: [] } })
      try {
        await assert.rejects(clearChat(db, await snapshot(db), actor.id, {}), /举报保全/)
        assert.equal(await db.directMessage.count(), original.counts.directMessage)
        assert.equal(await db.chatReport.count(), 1)
      } finally { await db.chatReport.delete({ where: { id: report.id } }) }
    })
    await t.test('仅清理授权范围，摘要未读归零、序列及关系保留，重跑不增加业务数据', async () => {
      const result = await clearChat(db, await snapshot(db), actor.id, { test: true })
      assert.ok(Object.values(result.after).every(value => value === 0))
      assert.deepEqual(result.preserved, original.preserved)
      assert.deepEqual(await db.friendship.findMany({ orderBy: { id: 'asc' } }), friendships)
      assert.equal(await db.blobObject.count(), blobs)
      const after = await db.directConversation.findMany({ orderBy: { id: 'asc' } })
      assert.deepEqual(after.map(item => [item.id, item.lastMessageSeq]), conversations.map(item => [item.id, item.lastMessageSeq]))
      assert.ok(after.every(item => item.lastMessageAt === null && item.lastMessagePreview === null))
      const afterMembers = await db.directConversationMember.findMany({ orderBy: { id: 'asc' } })
      assert.deepEqual(afterMembers.map(item => [item.id, item.userId, item.archivedAt, item.mutedUntil]),
        members.map(item => [item.id, item.userId, item.archivedAt, item.mutedUntil]))
      for (const member of afterMembers) {
        const seq = after.find(item => item.id === member.conversationId).lastMessageSeq
        assert.equal(member.lastReadSeq, seq)
        assert.equal(member.clearedThroughSeq, seq)
        assert.equal(member.unreadCount, 0)
      }
      assert.equal(await db.platformAuditLog.count({ where: { action: 'boe-all-chat-clear-20261026' } }), 1)
      const repeated = await clearChat(db, await snapshot(db), actor.id, { test: true })
      assert.ok(Object.values(repeated.after).every(value => value === 0))
      assert.deepEqual(repeated.preserved, original.preserved)
    })
  } finally { await db.$disconnect() }
})
