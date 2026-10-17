import bcrypt from 'bcryptjs'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'

const prisma = new PrismaClient()
const apply = process.argv.includes('--apply')
const sender = {
  username: process.env.CHAT_PROBE_SENDER_USERNAME || '__chat_probe_sender__',
  password: process.env.CHAT_PROBE_SENDER_PASSWORD || '',
}
const receiver = {
  username: process.env.CHAT_PROBE_RECEIVER_USERNAME || '__chat_probe_receiver__',
  password: process.env.CHAT_PROBE_RECEIVER_PASSWORD || '',
}

async function main() {
  if (!sender.password || !receiver.password) throw new Error('CHAT_PROBE sender and receiver passwords are required')
  if (!apply) {
    console.log(JSON.stringify({ apply: false, users: [sender.username, receiver.username] }))
    return
  }
  const senderHash = await bcrypt.hash(sender.password, 12)
  const receiverHash = await bcrypt.hash(receiver.password, 12)
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('chat-production-probes', 0))`
    for (const probe of [sender, receiver]) {
      const existing = await tx.user.findUnique({ where: { username: probe.username }, select: { bio: true } })
      if (existing && existing.bio !== '平台聊天发布探针账号') throw new Error(`Reserved probe username already belongs to another account: ${probe.username}`)
    }
    const senderUser = await tx.user.upsert({
      where: { username: sender.username },
      create: { username: sender.username, passwordHash: senderHash, role: 'user', status: 'active', bio: '平台聊天发布探针账号' },
      update: { passwordHash: senderHash, role: 'user', status: 'active', sessionVersion: { increment: 1 } },
    })
    const receiverUser = await tx.user.upsert({
      where: { username: receiver.username },
      create: { username: receiver.username, passwordHash: receiverHash, role: 'user', status: 'active', bio: '平台聊天发布探针账号' },
      update: { passwordHash: receiverHash, role: 'user', status: 'active', sessionVersion: { increment: 1 } },
    })
    for (const probe of [senderUser, receiverUser]) {
      await tx.personalProfile.upsert({ where: { userId: probe.id }, create: { userId: probe.id }, update: {} })
      await tx.chatPrivacySetting.upsert({
        where: { userId: probe.id },
        create: { userId: probe.id, allowExactUsernameDiscovery: false },
        update: { allowExactUsernameDiscovery: false },
      })
    }
    const businessLinks = await Promise.all([
      tx.organizationMembership.count({ where: { userId: { in: [senderUser.id, receiverUser.id] } } }),
      tx.teamMember.count({ where: { userId: { in: [senderUser.id, receiverUser.id] } } }),
    ])
    if (businessLinks.some(Boolean)) throw new Error('Probe accounts must not have organization or team relationships')
    const [userLowId, userHighId] = [senderUser.id, receiverUser.id].sort((a, b) => a - b)
    await tx.friendship.upsert({
      where: { userLowId_userHighId: { userLowId, userHighId } },
      create: { id: randomUUID(), userLowId, userHighId, status: 'active' },
      update: { status: 'active', removedAt: null, removedById: null, acceptedAt: new Date() },
    })
    const conversation = await tx.directConversation.upsert({
      where: { userLowId_userHighId: { userLowId, userHighId } },
      create: { userLowId, userHighId },
      update: {},
    })
    for (const probe of [senderUser, receiverUser]) {
      await tx.directConversationMember.upsert({
        where: { conversationId_userId: { conversationId: conversation.id, userId: probe.id } },
        create: { id: randomUUID(), conversationId: conversation.id, userId: probe.id },
        update: { archivedAt: null },
      })
    }
    return { conversationId: conversation.id, userIds: [senderUser.id, receiverUser.id] }
  })
  console.log(JSON.stringify({ apply: true, ...result }))
}

main().finally(() => prisma.$disconnect()).catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
