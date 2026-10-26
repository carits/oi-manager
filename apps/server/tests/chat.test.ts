import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { chatRouter, chatReportAdminRouter, chatStorageAdminRouter } from '../src/modules/chat/chat.routes'
import { chatStickerAdminRouter } from '../src/modules/chat/chat.routes'
import yazl from 'yazl'
import sharp from 'sharp'
import { chatRealtimeHub } from '../src/modules/chat/chat-realtime'
import { resolveEventCursor } from '../src/modules/chat/application/chat.service'
import { notifyChatUsers, eventBacklog } from '../src/modules/chat/application/chat-event.service'
import { runChatMaintenance } from '../src/modules/chat/application/chat-maintenance.service'
import { enforceChatStorage, lockChatStorage, runChatStorageMaintenance } from '../src/modules/chat/application/chat-storage.service'
import { prisma } from '../src/prisma'
import { generateTestToken } from './helpers/testToken'

const app = express()
app.use(express.json())
app.use('/api/chat', chatRouter)
app.use('/api/platform/chat-reports', chatReportAdminRouter)
app.use('/api/platform/chat-storage', chatStorageAdminRouter)
app.use('/api/platform', chatStickerAdminRouter)

const auth = (token: string) => ({ Cookie: `oi_session=${token}` })
let alice: any, bob: any, outsider: any, admin: any
let aliceToken = '', bobToken = '', outsiderToken = '', adminToken = ''
let nextTestUserId = 1_500_000_000

async function user(username: string, role = 'user') {
  const created = await prisma.user.create({ data: { id: nextTestUserId++, username: `${username}-${crypto.randomUUID()}`, passwordHash: 'test', role } })
  await prisma.personalProfile.create({ data: { userId: created.id } })
  return created
}

beforeEach(async () => {
  alice = await user('chat-alice'); bob = await user('chat-bob'); outsider = await user('chat-outsider'); admin = await user('chat-admin', 'platform_admin')
  aliceToken = generateTestToken({ userId: alice.id, username: alice.username, workspaceMode: 'personal', accountRole: 'user' })
  bobToken = generateTestToken({ userId: bob.id, username: bob.username, workspaceMode: 'personal', accountRole: 'user' })
  outsiderToken = generateTestToken({ userId: outsider.id, username: outsider.username, workspaceMode: 'personal', accountRole: 'user' })
  adminToken = generateTestToken({ userId: admin.id, username: admin.username, workspaceMode: 'work', accountRole: 'platform_admin' })
})

async function befriend() {
  await prisma.chatPrivacySetting.upsert({ where: { userId: bob.id }, create: { userId: bob.id, allowExactUsernameDiscovery: true }, update: { allowExactUsernameDiscovery: true } })
  const pending = await request(app).post('/api/chat/friend-requests').set(auth(aliceToken)).send({ addresseeId: bob.id, message: '你好' })
  expect(pending.status).toBe(201)
  expect((await request(app).post(`/api/chat/friend-requests/${pending.body.data.id}/accept`).set(auth(bobToken)).send({})).status).toBe(200)
}

async function stickerArchive() {
  const zip = new yazl.ZipFile()
  zip.addBuffer(Buffer.from(JSON.stringify({ schemaVersion: 1, pack: { key: `test-${crypto.randomUUID()}`, name: '测试表情', version: 1 }, stickers: [{ key: 'happy', label: '开心', file: 'stickers/happy.png', order: 1 }] })), 'manifest.json')
  zip.addBuffer(await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 72, g: 99, b: 235, alpha: 1 } } }).png().toBuffer(), 'stickers/happy.png')
  zip.end()
  const chunks: Buffer[] = []
  for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

describe('聊天双重容量上限', () => {
  async function limits(globalLimitBytes: number, perUserLimitBytes: number) {
    await prisma.chatStoragePolicy.upsert({ where: { id: 1 }, create: { id: 1, globalLimitBytes, perUserLimitBytes }, update: { globalLimitBytes, perUserLimitBytes, revision: 1 } })
  }
  async function conversation() {
    const [userLowId, userHighId] = [alice.id, bob.id].sort((a, b) => a - b)
    return prisma.directConversation.create({ data: { userLowId, userHighId, Members: { create: [{ id: crypto.randomUUID(), userId: alice.id }, { id: crypto.randomUUID(), userId: bob.id }] } } })
  }
  async function seed(conversationId: number, senders: number[], content: string) {
    const base = Date.now() - 100_000
    const messages = []
    for (const [index, senderUserId] of senders.entries()) {
      messages.push(await prisma.directMessage.create({ data: { conversationId, senderUserId, seq: index + 1, content, clientMessageId: crypto.randomUUID(), createdAt: new Date(base + index) } }))
    }
    await prisma.directConversation.update({ where: { id: conversationId }, data: { lastMessageSeq: senders.length, lastMessagePreview: content.slice(0, 120), lastMessageAt: new Date(base + senders.length) } })
    return messages
  }

  it('真实应用先挂载容量路由，平台管理员不会被表情超管中间件拒绝', () => {
    const source = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8')
    expect(source.indexOf("routeRegistry.mount(app, '/api/platform/chat-storage', chatStorageAdminRouter)")).toBeGreaterThan(-1)
    expect(source.indexOf("routeRegistry.mount(app, '/api/platform/chat-storage', chatStorageAdminRouter)")).toBeLessThan(source.indexOf("routeRegistry.mount(app, '/api/platform', chatStickerAdminRouter)"))
  })

  it('已清理消息重试返回410，不复活正文或删除较新消息', async () => {
    await limits(10240, 1024)
    await befriend()
    const conv = await conversation()
    const [old] = await seed(conv.id, [alice.id, alice.id], 'a'.repeat(800))
    await runChatStorageMaintenance()
    const before = await prisma.directMessage.findMany({ orderBy: { seq: 'asc' } })
    const retry = await request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(aliceToken)).send({ content: old.content, clientMessageId: old.clientMessageId })
    expect(retry.status).toBe(410)
    expect(retry.body.code).toBe('CHAT_MESSAGE_EXPIRED')
    expect(await prisma.directMessage.findMany({ orderBy: { seq: 'asc' } })).toEqual(before)
    expect(await prisma.chatMessageTombstone.count()).toBe(1)
    expect(await prisma.platformAuditLog.count({ where: { action: 'chat_storage_cleaned' } })).toBe(1)
  })

  it('单条消息超过个人配额时拒绝，不返回已被清理的发送成功', async () => {
    await limits(10240, 1024)
    await befriend()
    const conv = await conversation()
    const result = await request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(aliceToken)).send({ content: 'x'.repeat(1500), clientMessageId: crypto.randomUUID() })
    expect(result.status).toBe(422)
    expect(result.body.code).toBe('CHAT_MESSAGE_EXCEEDS_STORAGE')
    expect(await prisma.directMessage.count()).toBe(0)
    expect(await prisma.chatUserEvent.count({ where: { eventType: 'message_created' } })).toBe(0)
  })

  it('事件分配按提交串行，较大游标不能跳过尚未提交的清理事件', async () => {
    let signalFirst!: () => void, releaseFirst!: () => void, signalSecond!: () => void
    const firstAllocated = new Promise<void>(resolve => { signalFirst = resolve })
    const firstMayCommit = new Promise<void>(resolve => { releaseFirst = resolve })
    const secondStarted = new Promise<void>(resolve => { signalSecond = resolve })
    const first = prisma.$transaction(async tx => {
      await notifyChatUsers(tx, [alice.id], 'conversation_retained')
      signalFirst()
      await firstMayCommit
    })
    await firstAllocated
    let secondAllocated = false
    const second = prisma.$transaction(async tx => {
      signalSecond()
      await notifyChatUsers(tx, [alice.id], 'message_read')
      secondAllocated = true
    })
    try {
      await secondStarted
      await new Promise(resolve => setTimeout(resolve, 100))
      expect(secondAllocated).toBe(false)
      expect(await eventBacklog(alice.id, 0n)).toEqual([])
    } finally {
      releaseFirst()
      await Promise.all([first, second])
    }
    const events = await eventBacklog(alice.id, 0n)
    expect(events.map(event => event.eventType)).toEqual(['conversation_retained', 'message_read'])
    expect((await eventBacklog(alice.id, events[0].id)).map(event => event.eventType)).toEqual(['message_read'])
  })

  it('仅平台管理者可读写，校验双重额度和并发版本', async () => {
    expect((await request(app).get('/api/platform/chat-storage')).status).toBe(401)
    expect((await request(app).get('/api/platform/chat-storage').set(auth(aliceToken))).status).toBe(403)
    const initial = await request(app).get('/api/platform/chat-storage').set(auth(adminToken))
    expect(initial.status).toBe(200)
    expect(initial.body.data).toEqual({ policy: { globalLimitBytes: 104857600, perUserLimitBytes: 10485760, revision: 1 }, usageBytes: 0, lastCleanup: null })
    const body = { globalLimitBytes: 2097152, perUserLimitBytes: 1048576, revision: 1 }
    expect((await request(app).patch('/api/platform/chat-storage').set(auth(aliceToken)).send(body)).status).toBe(403)
    expect((await request(app).patch('/api/platform/chat-storage').set(auth(adminToken)).send({ ...body, perUserLimitBytes: 3145728 })).status).toBe(422)
    const results = await Promise.all([1, 2].map(() => request(app).patch('/api/platform/chat-storage').set(auth(adminToken)).send(body)))
    expect(results.map(result => result.status).sort()).toEqual([200, 409])
    expect(await prisma.platformAuditLog.count({ where: { action: 'chat_storage_policy_updated' } })).toBe(1)
  })

  it('发送超出个人容量时只删除本人的最早消息，保留其他发送者、会话和单调序号', async () => {
    await limits(10240, 1024)
    await befriend()
    const conv = await conversation()
    const messages = await seed(conv.id, [alice.id, alice.id, bob.id], 'x'.repeat(600))
    const id = crypto.randomUUID()
    const sent = await request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(aliceToken)).send({ content: 'y'.repeat(600), clientMessageId: id })
    expect(sent.status).toBe(201)
    expect(sent.body.data.seq).toBe(4)
    expect((await prisma.directMessage.findMany({ where: { conversationId: conv.id }, orderBy: { seq: 'asc' } })).map(row => row.seq)).toEqual([3, 4])
    expect(await prisma.directMessage.findUnique({ where: { id: messages[2].id } })).not.toBeNull()
    expect((await request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(aliceToken)).send({ content: 'y'.repeat(600), clientMessageId: id })).body.data.id).toBe(sent.body.data.id)
    expect(await prisma.directConversation.count()).toBe(1)
    expect(await prisma.friendship.count({ where: { status: 'active' } })).toBe(1)
    expect(await prisma.chatUserEvent.count({ where: { eventType: 'conversation_retained' } })).toBe(2)
  })

  it('先清个人，再按全站时间清到90%，不重复清理或重复记审计', async () => {
    await limits(3072, 2048)
    const conv = await conversation()
    await seed(conv.id, [alice.id, alice.id, alice.id, bob.id, bob.id], 'a'.repeat(900))
    expect(await runChatStorageMaintenance()).toEqual({ deletedMessages: 2, freedBytes: 1800 })
    expect((await prisma.directMessage.findMany({ orderBy: { seq: 'asc' } })).map(row => row.seq)).toEqual([3, 4, 5])
    expect(await runChatStorageMaintenance()).toEqual({ deletedMessages: 0, freedBytes: 0 })
    const audit = await prisma.platformAuditLog.findMany({ where: { action: 'chat_storage_cleaned' } })
    expect(audit).toHaveLength(1)
    expect(audit[0].metadata).toEqual({ deletedMessages: 2, freedBytes: 1800, remainingBytes: 2700, policyRevision: 1 })
    expect(JSON.stringify(audit)).not.toContain('a'.repeat(100))
  })

  it('全站超限按最早发送时间清理，个人未超限也会纳入', async () => {
    await limits(2048, 1024)
    const conv = await conversation()
    await seed(conv.id, [alice.id, bob.id, outsider.id], 'a'.repeat(900))
    expect(await runChatStorageMaintenance()).toEqual({ deletedMessages: 1, freedBytes: 900 })
    expect((await prisma.directMessage.findMany({ orderBy: { seq: 'asc' } })).map(row => row.seq)).toEqual([2, 3])
  })

  it('按UTF-8字节计量，清空后摘要未读归零而举报证据和序号保留', async () => {
    await limits(10240, 1024)
    const conv = await conversation()
    const messages = await seed(conv.id, [alice.id, alice.id], '题'.repeat(333))
    await prisma.directConversationMember.updateMany({ where: { conversationId: conv.id, userId: bob.id }, data: { unreadCount: 2 } })
    const evidence = [{ id: messages[0].id, content: messages[0].content }]
    const report = await prisma.chatReport.create({ data: { conversationId: conv.id, messageId: messages[0].id, reporterUserId: bob.id, targetUserId: alice.id, reason: '测试', evidenceSnapshot: evidence } })
    expect(await runChatStorageMaintenance()).toEqual({ deletedMessages: 2, freedBytes: 1998 })
    expect(await prisma.directConversation.findUnique({ where: { id: conv.id } })).toMatchObject({ lastMessageSeq: 2, lastMessageAt: null, lastMessagePreview: null })
    expect(await prisma.directConversationMember.findFirst({ where: { conversationId: conv.id, userId: bob.id } })).toMatchObject({ unreadCount: 0, lastReadSeq: 0 })
    expect(await prisma.chatReport.findUnique({ where: { id: report.id } })).toMatchObject({ messageId: null, evidenceSnapshot: evidence })
  })

  it('容量清理不能重置发送者的发送限流事实', async () => {
    await limits(10240, 1024)
    const conv = await conversation()
    await seed(conv.id, [alice.id, alice.id], 'a'.repeat(800))
    await runChatStorageMaintenance()
    await befriend()
    await prisma.chatUserEvent.createMany({ data: Array.from({ length: 20 }, (_, index) => ({ userId: alice.id, eventType: 'message_created', conversationId: String(conv.id), messageId: String(100000 + index), payload: { senderUserId: alice.id }, expiresAt: new Date(Date.now() + 86400000) })) })
    const response = await request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(aliceToken)).send({ content: 'test', clientMessageId: crypto.randomUUID() })
    expect(response.status).toBe(429)
    expect(response.body.code).toBe('CHAT_RATE_LIMITED')
  })

  it('事务失败不留下半清理、错误摘要、审计或通知', async () => {
    await limits(10240, 1024)
    const conv = await conversation()
    await seed(conv.id, [alice.id, alice.id], 'a'.repeat(800))
    await expect(prisma.$transaction(async tx => {
      await lockChatStorage(tx)
      await enforceChatStorage(tx)
      throw new Error('rollback')
    })).rejects.toThrow('rollback')
    expect(await prisma.directMessage.count()).toBe(2)
    expect(await prisma.chatMessageTombstone.count()).toBe(0)
    expect(await prisma.chatUserEvent.count()).toBe(0)
    expect(await prisma.platformAuditLog.count({ where: { action: 'chat_storage_cleaned' } })).toBe(0)
  })

  it('并发发送不能穿透容量，未读投影与剩余消息一致', async () => {
    await limits(3072, 2048)
    await befriend()
    const conv = await conversation()
    const responses = await Promise.all([aliceToken, bobToken, aliceToken, bobToken].map(token => request(app).post(`/api/chat/conversations/${conv.id}/messages`).set(auth(token)).send({ content: 'x'.repeat(1000), clientMessageId: crypto.randomUUID() })))
    expect(responses.map(response => response.status)).toEqual([201, 201, 201, 201])
    expect(await prisma.directMessage.count()).toBe(2)
    const members = await prisma.directConversationMember.findMany({ where: { conversationId: conv.id } })
    for (const member of members) expect(member.unreadCount).toBe(await prisma.directMessage.count({ where: { conversationId: conv.id, senderUserId: { not: member.userId } } }))
  })
})

describe('account direct chat', () => {
  it('imports, publishes, sends and retires an immutable platform sticker pack', async () => {
    const superAdmin = await user('sticker-super-admin', 'super_admin')
    const superToken = generateTestToken({ userId: superAdmin.id, username: superAdmin.username, workspaceMode: 'work', accountRole: 'super_admin' })
    const staged = await request(app).post('/api/platform/chat-sticker-imports').set(auth(superToken)).attach('archive', await stickerArchive(), 'stickers.zip')
    expect(staged.status).toBe(201)
    expect(staged.body.data.report.totals).toMatchObject({ count: 1 })
    const published = await request(app).post(`/api/platform/chat-sticker-imports/${staged.body.data.importId}/publish`).set(auth(superToken)).send({ reportHash: staged.body.data.reportHash })
    expect(published.status).toBe(200)
    const packs = await request(app).get('/api/chat/sticker-packs').set(auth(aliceToken))
    expect(packs.status).toBe(200)
    const importedPack = packs.body.data.find((pack: { id: number }) => pack.id === published.body.data.packId)
    expect(importedPack).toBeDefined()
    const sticker = importedPack.stickers[0]
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const clientMessageId = crypto.randomUUID()
    const sent = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ type: 'sticker', stickerId: sticker.id, clientMessageId })
    const retried = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ type: 'sticker', stickerId: sticker.id, clientMessageId })
    expect(sent.status).toBe(201)
    expect(sent.body.data).toMatchObject({ id: retried.body.data.id, type: 'sticker', content: '[表情：开心]', sticker: { id: sticker.id, animated: false } })
    expect((await request(app).get(`/api/chat/stickers/${sticker.id}/content`).set(auth(bobToken))).headers['content-type']).toContain('image/webp')
    await request(app).post(`/api/platform/chat-sticker-packs/${published.body.data.packId}/retire`).set(auth(superToken)).send({})
    expect((await request(app).get('/api/chat/sticker-packs').set(auth(aliceToken))).body.data).toEqual([])
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ type: 'sticker', stickerId: sticker.id, clientMessageId: crypto.randomUUID() })).status).toBe(422)
    expect((await request(app).get(`/api/chat/stickers/${sticker.id}/content`).set(auth(bobToken))).status).toBe(200)
  })

  it('requires friendship and restores the same conversation after re-adding', async () => {
    expect((await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })).status).toBe(403)
    await befriend()
    const first = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    expect(first.status).toBe(201)
    await request(app).delete(`/api/chat/friends/${bob.id}`).set(auth(aliceToken))
    expect((await request(app).post(`/api/chat/conversations/${first.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'blocked' })).status).toBe(403)
    await befriend()
    const restored = await request(app).post('/api/chat/conversations').set(auth(bobToken)).send({ userId: alice.id })
    expect(restored.body.data.id).toBe(first.body.data.id)
  })

  it('keeps message idempotency and unread state monotonic', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const clientMessageId = crypto.randomUUID()
    const first = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId, content: 'hello' })
    const duplicate = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId, content: 'hello' })
    expect(first.body.data.id).toBe(duplicate.body.data.id)
    expect((await request(app).get('/api/chat/unread').set(auth(bobToken))).body.data.messageUnread).toBe(1)
    const read = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/read`).set(auth(bobToken)).send({ throughSeq: 999 })
    expect(read.body.data.lastReadSeq).toBe(1)
    expect((await request(app).get('/api/chat/unread').set(auth(bobToken))).body.data.messageUnread).toBe(0)
  })

  it('commits the message, conversation projection, member counters and both user events atomically', async () => {
    await befriend()
    const conversationResponse = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const conversationId = conversationResponse.body.data.id
    const sent = await request(app).post(`/api/chat/conversations/${conversationId}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'atomic-state' })
    expect(sent.status).toBe(201)
    const [conversation, members, events] = await Promise.all([
      prisma.directConversation.findUniqueOrThrow({ where: { id: conversationId } }),
      prisma.directConversationMember.findMany({ where: { conversationId }, orderBy: { userId: 'asc' } }),
      prisma.chatUserEvent.findMany({ where: { conversationId: String(conversationId), messageId: String(sent.body.data.id) }, orderBy: { userId: 'asc' } }),
    ])
    expect(conversation).toMatchObject({ lastMessageSeq: 1, lastMessagePreview: 'atomic-state' })
    expect(conversation.lastMessageAt).not.toBeNull()
    expect(members.find(member => member.userId === alice.id)?.unreadCount).toBe(0)
    expect(members.find(member => member.userId === bob.id)?.unreadCount).toBe(1)
    expect(events).toHaveLength(2)
    expect(events.map(event => event.eventType)).toEqual(['message_created', 'message_created'])
  })

  it('delivers a newly committed message to an already connected SSE receiver', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const server = app.listen(0)
    await new Promise<void>(resolve => server.once('listening', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('test server did not bind')
    const controller = new AbortController()
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/chat/events`, { headers: auth(bobToken), signal: controller.signal })
      const reader = response.body!.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: ready')
      const sent = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'live-event' })
      expect(sent.status).toBe(201)
      await chatRealtimeHub.refreshAll()
      const event = new TextDecoder().decode((await reader.read()).value)
      expect(event).toContain('event: message_created')
      expect(event).toContain(String(sent.body.data.id))
    } finally {
      controller.abort()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })

  it('serializes bidirectional sends without duplicate sequence numbers', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => {
      const token = index % 2 ? bobToken : aliceToken
      return request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(token)).send({ clientMessageId: crypto.randomUUID(), content: `bidirectional-${index}` })
    }))
    expect(responses.every(response => response.status === 201)).toBe(true)
    const messages = await prisma.directMessage.findMany({ where: { conversationId: conversation.body.data.id }, orderBy: { seq: 'asc' } })
    expect(messages.map(message => message.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(new Set(messages.map(message => message.clientMessageId)).size).toBe(8)
  })

  it('leaves no partial writes when validation or relationship checks reject a message', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const conversationId = conversation.body.data.id
    expect((await request(app).post(`/api/chat/conversations/${conversationId}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: '😀'.repeat(3000) })).status).toBe(422)
    await request(app).delete(`/api/chat/friends/${bob.id}`).set(auth(aliceToken))
    expect((await request(app).post(`/api/chat/conversations/${conversationId}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'must-not-commit' })).status).toBe(403)
    expect(await prisma.directMessage.count({ where: { conversationId } })).toBe(0)
    expect(await prisma.chatUserEvent.count({ where: { conversationId: String(conversationId), eventType: 'message_created' } })).toBe(0)
    const current = await prisma.directConversation.findUniqueOrThrow({ where: { id: conversationId } })
    expect(current).toMatchObject({ lastMessageSeq: 0, lastMessagePreview: null, lastMessageAt: null })
    expect((await prisma.directConversationMember.findMany({ where: { conversationId } })).every(member => member.unreadCount === 0)).toBe(true)
  })

  it('serializes a read update with a concurrent incoming message', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'first' })
    const [read, sent] = await Promise.all([
      request(app).post(`/api/chat/conversations/${conversation.body.data.id}/read`).set(auth(bobToken)).send({ throughSeq: 1 }),
      request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'second' }),
    ])
    expect(read.status).toBe(200)
    expect(sent.status).toBe(201)
    const member = await prisma.directConversationMember.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: conversation.body.data.id, userId: bob.id } } })
    expect(member.lastReadSeq).toBe(1)
    expect(member.unreadCount).toBe(1)
  })

  it('serializes concurrent sends and enforces the hard conversation rate limit', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const responses = await Promise.all(Array.from({ length: 25 }, (_, index) => request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: `message-${index}` })))
    expect(responses.filter(response => response.status === 201)).toHaveLength(10)
    expect(responses.filter(response => response.status === 429)).toHaveLength(15)
    const rows = await prisma.directMessage.findMany({ where: { conversationId: conversation.body.data.id }, orderBy: { seq: 'asc' } })
    expect(rows.map(row => row.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect((await request(app).get('/api/chat/unread').set(auth(bobToken))).body.data.messageUnread).toBe(10)
  })

  it('returns the latest message page and supports before/after sequence pagination', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    await prisma.directMessage.createMany({ data: Array.from({ length: 150 }, (_, index) => ({ conversationId: conversation.body.data.id, senderUserId: alice.id, clientMessageId: crypto.randomUUID(), seq: index + 1, content: `message-${index + 1}` })) })
    await prisma.directConversation.update({ where: { id: conversation.body.data.id }, data: { lastMessageSeq: 150, lastMessagePreview: 'message-150', lastMessageAt: new Date(), lastActivityAt: new Date() } })

    const latest = await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2&pageSize=50`).set(auth(bobToken))
    expect(latest.body.data.items.map((item: any) => item.seq)).toEqual(Array.from({ length: 50 }, (_, index) => index + 101))
    expect(latest.body.data.page).toMatchObject({ hasMoreBefore: true, hasMoreAfter: false, oldestSeq: 101, newestSeq: 150 })
    const before = await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2&pageSize=50&beforeSeq=101`).set(auth(bobToken))
    expect(before.body.data.items.map((item: any) => item.seq)).toEqual(Array.from({ length: 50 }, (_, index) => index + 51))
    const after = await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2&pageSize=20&afterSeq=120`).set(auth(bobToken))
    expect(after.body.data.items.map((item: any) => item.seq)).toEqual(Array.from({ length: 20 }, (_, index) => index + 121))
    expect(after.body.data.page.hasMoreAfter).toBe(true)
    const legacy = await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(bobToken))
    expect(legacy.body.data[0].seq).toBe(51)
    expect(legacy.body.data.at(-1).seq).toBe(150)
    expect((await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2&beforeSeq=20&afterSeq=10`).set(auth(bobToken))).status).toBe(422)
  })

  it('resolves initial event cursors at the current tail and requests resync for expired cursors', async () => {
    const event = await prisma.chatUserEvent.create({ data: { userId: alice.id, eventType: 'test', expiresAt: new Date(Date.now() + 60_000) } })
    expect(await resolveEventCursor(alice.id)).toEqual({ cursor: event.id, resync: false })
    expect(await resolveEventCursor(alice.id, event.id.toString())).toEqual({ cursor: event.id, resync: false })
    await prisma.chatUserEvent.update({ where: { id: event.id }, data: { expiresAt: new Date(Date.now() - 1_000) } })
    expect(await resolveEventCursor(alice.id, event.id.toString())).toEqual({ cursor: 0n, resync: true })
  })

  it('starts a fresh SSE connection at the current tail without replaying old events', async () => {
    const event = await prisma.chatUserEvent.create({ data: { userId: alice.id, eventType: 'message_created', payload: { old: true }, expiresAt: new Date(Date.now() + 60_000) } })
    const server = app.listen(0)
    await new Promise<void>(resolve => server.once('listening', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('test server did not bind')
    const controller = new AbortController()
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/api/chat/events`, { headers: auth(aliceToken), signal: controller.signal })
      expect(response.status).toBe(200)
      const chunk = await response.body!.getReader().read()
      const text = new TextDecoder().decode(chunk.value)
      expect(text).toContain(`event: ready\ndata: {"cursor":"${event.id.toString()}"}`)
      expect(text).not.toContain('event: message_created')
    } finally {
      controller.abort()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })

  it('checks idempotency before rate limits and rejects disabled recipients', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const clientMessageId = crypto.randomUUID()
    const first = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId, content: 'retry-safe' })
    await prisma.directMessage.createMany({ data: Array.from({ length: 20 }, (_, index) => ({ conversationId: conversation.body.data.id, senderUserId: alice.id, clientMessageId: crypto.randomUUID(), seq: index + 2, content: `limit-${index}` })) })
    const duplicate = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId, content: 'retry-safe' })
    expect(duplicate.body.data.id).toBe(first.body.data.id)
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId, content: 'different' })).status).toBe(409)
    await prisma.user.update({ where: { id: alice.id }, data: { status: 'disabled' } })
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(bobToken)).send({ clientMessageId: crypto.randomUUID(), content: 'disabled target' })).status).toBe(409)
  })

  it('paginates active and archived conversations and clears history only for the actor', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'kept for peer' })
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/archive`).set(auth(aliceToken))).status).toBe(200)
    expect((await request(app).get('/api/chat/conversations?pagination=v2&scope=active').set(auth(aliceToken))).body.data.items).toHaveLength(0)
    expect((await request(app).get('/api/chat/conversations?pagination=v2&scope=archived').set(auth(aliceToken))).body.data.items).toHaveLength(1)
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/unarchive`).set(auth(aliceToken))).status).toBe(200)
    expect((await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/clear`).set(auth(aliceToken))).status).toBe(200)
    expect((await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2`).set(auth(aliceToken))).body.data.items).toHaveLength(0)
    expect((await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages?pagination=v2`).set(auth(bobToken))).body.data.items).toHaveLength(1)
  })

  it('advances maintenance beyond the first 500 members', async () => {
    const peers = Array.from({ length: 700 }, (_, index) => ({ id: 1_600_000_000 + index, username: `maintenance-${crypto.randomUUID()}`, passwordHash: 'test', role: 'user' }))
    await prisma.user.createMany({ data: peers })
    const conversations = peers.map((peer, index) => ({ id: 1_700_000_000 + index, userLowId: alice.id < peer.id ? alice.id : peer.id, userHighId: alice.id < peer.id ? peer.id : alice.id }))
    await prisma.directConversation.createMany({ data: conversations })
    await prisma.directConversationMember.createMany({ data: conversations.map((conversation, index) => ({ id: `maintenance-member-${String(index).padStart(4, '0')}`, conversationId: conversation.id, userId: alice.id, unreadCount: index === 650 ? 7 : 0 })) })
    await runChatMaintenance()
    expect((await prisma.directConversationMember.findUnique({ where: { id: 'maintenance-member-0650' } }))?.unreadCount).toBe(7)
    await runChatMaintenance()
    expect((await prisma.directConversationMember.findUnique({ where: { id: 'maintenance-member-0650' } }))?.unreadCount).toBe(0)
  })

  it('block removes friendship and closes pending requests', async () => {
    await befriend()
    expect((await request(app).post(`/api/chat/blocks/${bob.id}`).set(auth(aliceToken)).send({})).status).toBe(200)
    expect((await request(app).post('/api/chat/friend-requests').set(auth(bobToken)).send({ addresseeId: alice.id })).status).toBe(404)
    expect((await request(app).get('/api/chat/friends').set(auth(aliceToken))).body.data).toHaveLength(0)
  })

  it('keeps block authoritative when it races with accepting a contact request', async () => {
    await prisma.chatPrivacySetting.upsert({ where: { userId: bob.id }, create: { userId: bob.id, allowExactUsernameDiscovery: true }, update: { allowExactUsernameDiscovery: true } })
    const pending = await request(app).post('/api/chat/friend-requests').set(auth(aliceToken)).send({ addresseeId: bob.id })
    expect(pending.status).toBe(201)
    const [accepted, blocked] = await Promise.all([
      request(app).post(`/api/chat/friend-requests/${pending.body.data.id}/accept`).set(auth(bobToken)).send({}),
      request(app).post(`/api/chat/blocks/${bob.id}`).set(auth(aliceToken)).send({}),
    ])
    expect([200, 409]).toContain(accepted.status)
    expect(blocked.status).toBe(200)
    const [userLowId, userHighId] = [alice.id, bob.id].sort()
    expect((await prisma.friendship.findUnique({ where: { userLowId_userHighId: { userLowId, userHighId } } }))?.status).not.toBe('active')
    expect(await prisma.friendRequest.count({ where: { status: 'pending', OR: [{ requesterId: alice.id, addresseeId: bob.id }, { requesterId: bob.id, addresseeId: alice.id }] } })).toBe(0)
    expect(await prisma.userBlock.count({ where: { blockerId: alice.id, blockedId: bob.id } })).toBe(1)
  })

  it('requires explicit exact discovery and never returns partial global matches', async () => {
    expect((await request(app).get(`/api/chat/users/search?q=${encodeURIComponent(bob.username)}`).set(auth(aliceToken))).body.data).toHaveLength(0)
    await request(app).patch('/api/chat/privacy').set(auth(bobToken)).send({ allowExactUsernameDiscovery: true })
    expect((await request(app).get(`/api/chat/users/search?q=${encodeURIComponent(bob.username.slice(0, 8))}`).set(auth(aliceToken))).body.data).toHaveLength(0)
    expect((await request(app).get(`/api/chat/users/search?q=${encodeURIComponent(bob.username)}`).set(auth(aliceToken))).body.data[0].id).toBe(bob.id)
  })

  it('allows shared active schools to search but excludes legacy schools', async () => {
    const organization = await prisma.organization.create({ data: { id: 1_800_000_000, name: '聊天共享学校', type: 'school' } })
    const organizationId = organization.id
    await prisma.school.create({ data: { id: organizationId, name: `聊天共享学校-${crypto.randomUUID()}`, directoryStatus: 'verified' } })
    for (const [index, member] of [alice, bob].entries()) await prisma.organizationMembership.create({ data: { id: 1_900_000_000 + index, organizationId, userId: member.id, memberRole: 'student', relationType: 'enrolled', status: 'active' } })
    const partial = bob.username.slice(0, 8)
    expect((await request(app).get(`/api/chat/users/search?q=${encodeURIComponent(partial)}`).set(auth(aliceToken))).body.data[0].id).toBe(bob.id)
    await prisma.school.update({ where: { id: organizationId }, data: { directoryStatus: 'legacy' } })
    expect((await request(app).get(`/api/chat/users/search?q=${encodeURIComponent(partial)}`).set(auth(aliceToken))).body.data).toHaveLength(0)
  })

  it('restricts messages to members and audits report evidence access', async () => {
    await befriend()
    const conversation = await request(app).post('/api/chat/conversations').set(auth(aliceToken)).send({ userId: bob.id })
    const message = await request(app).post(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(aliceToken)).send({ clientMessageId: crypto.randomUUID(), content: 'bad message' })
    expect((await request(app).get(`/api/chat/conversations/${conversation.body.data.id}/messages`).set(auth(outsiderToken))).status).toBe(404)
    const report = await request(app).post('/api/chat/reports').set(auth(bobToken)).send({ messageId: message.body.data.id, reason: '骚扰' })
    expect(report.status).toBe(201)
    expect((await request(app).get('/api/platform/chat-reports?status=unknown').set(auth(adminToken))).status).toBe(422)
    const list = await request(app).get('/api/platform/chat-reports?status=pending&page=1&pageSize=20').set(auth(adminToken))
    expect(list.status).toBe(200)
    expect(list.body.data.items.some((item: { id: number }) => item.id === report.body.data.id)).toBe(true)
    expect(list.body.data.pagination).toMatchObject({ page: 1, pageSize: 20 })
    expect((await request(app).get(`/api/platform/chat-reports/${report.body.data.id}`).set(auth(adminToken))).status).toBe(422)
    expect((await request(app).get(`/api/platform/chat-reports/${report.body.data.id}?reason=审核`).set(auth(adminToken))).status).toBe(200)
    expect(await prisma.platformAuditLog.count({ where: { action: 'chat_report_evidence_viewed', targetId: String(report.body.data.id) } })).toBe(1)
    expect((await request(app).post(`/api/platform/chat-reports/${report.body.data.id}/resolve`).set(auth(adminToken)).send({ note: '' })).status).toBe(422)
    expect((await request(app).post(`/api/platform/chat-reports/${report.body.data.id}/resolve`).set(auth(adminToken)).send({ note: '处理完成' })).status).toBe(200)
    expect((await request(app).post(`/api/platform/chat-reports/${report.body.data.id}/resolve`).set(auth(adminToken)).send({ note: '重复请求' })).status).toBe(200)
    expect(await prisma.platformAuditLog.count({ where: { action: 'chat_report_resolved', targetId: String(report.body.data.id) } })).toBe(1)
    expect((await request(app).post('/api/platform/chat-reports/2147483647/resolve').set(auth(adminToken)).send({ note: '不存在' })).status).toBe(404)
    await prisma.chatReport.update({ where: { id: report.body.data.id }, data: { evidenceHoldUntil: new Date(Date.now() - 1_000) } })
    await runChatMaintenance()
    const released = await prisma.chatReport.findUnique({ where: { id: report.body.data.id } })
    expect(released?.messageId).toBeNull()
    expect(released?.evidenceReleasedAt).not.toBeNull()
    expect(released?.evidenceSnapshot).toMatchObject({ released: true })
  })
})
