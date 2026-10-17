import crypto from 'node:crypto'
import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { chatRouter, chatReportAdminRouter } from '../src/modules/chat/chat.routes'
import { chatStickerAdminRouter } from '../src/modules/chat/chat.routes'
import yazl from 'yazl'
import sharp from 'sharp'
import { chatRealtimeHub } from '../src/modules/chat/chat-realtime'
import { resolveEventCursor } from '../src/modules/chat/application/chat.service'
import { runChatMaintenance } from '../src/modules/chat/application/chat-maintenance.service'
import { prisma } from '../src/prisma'
import { generateTestToken } from './helpers/testToken'

const app = express()
app.use(express.json())
app.use('/api/chat', chatRouter)
app.use('/api/platform/chat-reports', chatReportAdminRouter)
app.use('/api/platform', chatStickerAdminRouter)

const auth = (token: string) => ({ Cookie: `oi_session=${token}` })
let alice: any, bob: any, outsider: any, admin: any
let aliceToken = '', bobToken = '', outsiderToken = '', adminToken = ''
let nextFixtureUserId = 100_000

async function user(username: string, role = 'user') {
  const created = await prisma.user.create({ data: { id: nextFixtureUserId++, username: `${username}-${crypto.randomUUID()}`, passwordHash: 'test', role } })
  await prisma.personalProfile.create({ data: { userId: created.id } })
  return created
}

beforeEach(async () => {
  nextFixtureUserId = 100_000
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
    const importedPack = packs.body.data.find((pack: { id: string }) => pack.id === published.body.data.packId)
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
      expect(event).toContain(sent.body.data.id)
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
    const peers = Array.from({ length: 700 }, () => ({ id: nextFixtureUserId++, username: `maintenance-${crypto.randomUUID()}`, passwordHash: 'test', role: 'user' }))
    await prisma.user.createMany({ data: peers })
    const conversations = peers.map(peer => {
      return { userLowId: Math.min(alice.id, peer.id), userHighId: Math.max(alice.id, peer.id) }
    })
    await prisma.directConversation.createMany({ data: conversations })
    const createdConversations = await prisma.directConversation.findMany({ where: { OR: [{ userLowId: alice.id }, { userHighId: alice.id }] }, select: { id: true, userLowId: true, userHighId: true } })
    const conversationIds = new Map(createdConversations.map(conversation => [`${conversation.userLowId}:${conversation.userHighId}`, conversation.id]))
    await prisma.directConversationMember.createMany({ data: conversations.map((conversation, index) => ({
      id: `maintenance-member-${String(index).padStart(4, '0')}`, conversationId: conversationIds.get(`${conversation.userLowId}:${conversation.userHighId}`)!, userId: alice.id, unreadCount: index === 650 ? 7 : 0,
    })) })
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
    const [userLowId, userHighId] = [alice.id, bob.id].sort((left, right) => left - right)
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
    const organization = await prisma.organization.create({ data: { id: 100_000, name: '聊天共享学校', type: 'school' } })
    const organizationId = organization.id
    await prisma.school.create({ data: { id: organizationId, name: `聊天共享学校-${crypto.randomUUID()}`, directoryStatus: 'verified' } })
    for (const [index, member] of [alice, bob].entries()) await prisma.organizationMembership.create({ data: { id: 100_000 + index, organizationId, userId: member.id, memberRole: 'student', relationType: 'enrolled', status: 'active' } })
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
    expect(list.body.data.items.some((item: { id: string }) => item.id === report.body.data.id)).toBe(true)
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
