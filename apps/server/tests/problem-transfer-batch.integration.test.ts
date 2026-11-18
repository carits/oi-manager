import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { batchDetail, createBatch, updateBatch } from '../src/modules/problem/problem-transfer-batch.service'
import { runTransferBatchTick } from '../src/modules/problem/problem-transfer-batch.worker'
import { requestExportGrant, decideExportGrant } from '../src/modules/problem/problem-transfer-grants'

async function actor(accountRole: 'super_admin' | 'user' = 'user') {
  const { user } = await createTestUser({ accountRole })
  return { userId: user.id, username: user.username, accountRole }
}
async function personal(ownerId: number) {
  return prisma.problem.create({
    data: {
      title: '冻结集合题目',
      description: '题面',
      platform: 'carits',
      problemId: randomUUID(),
      libraryScope: 'personal',
      libraryKey: 'personal:' + ownerId,
      personalOwnerUserId: ownerId,
      ownerId,
    },
  })
}
const intent = {
  sourceScope: 'personal' as const,
  targetScope: 'platform' as const,
  mode: 'COPY' as const,
  profile: 'CONTENT_ONLY' as const,
  selection: { kind: 'library' as const },
}

describe('持久化批量转移', () => {
  beforeEach(() => {
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
    vi.stubEnv('OI_PROBLEM_TRANSFERS_ENABLED', '1')
  })
  afterEach(() => vi.unstubAllEnvs())
  it('冻结集合、确认前预检、单项无权阻断、响应丢失幂等恢复及权限隔离', async () => {
    const owner = await actor(),
      reviewer = await actor('super_admin'),
      stranger = await actor()
    const first = await personal(owner.userId),
      second = await personal(owner.userId)
    const grant = await requestExportGrant(owner, first.id, {
      mode: 'COPY',
      actorUserId: owner.userId,
      targetScope: 'platform',
      profile: 'CONTENT_ONLY',
      expectedAssetRevision: first.assetRevision,
      rightsBasis: 'original',
      rightsEvidence: '该资产由出题人独立编写，已授权平台收录本题面。',
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    })
    await decideExportGrant(reviewer, first.id, grant.id, 'review')
    const request = { ...intent, clientRequestId: randomUUID() }
    const [batch, replay] = await Promise.all([createBatch(owner, request), createBatch(owner, request)])
    expect(replay.id).toBe(batch.id)
    expect(batch.total).toBe(2)
    await personal(owner.userId)
    await expect(batchDetail(stranger, batch.id, 1, 20)).rejects.toMatchObject({ statusCode: 404 })
    await expect(updateBatch(owner, batch.id, 'confirm', batch.revision)).rejects.toMatchObject({
      code: 'BATCH_NOT_READY',
    })
    await runTransferBatchTick()
    const preview = await batchDetail(owner, batch.id, 1, 20)
    expect(preview).toMatchObject({ total: 2, canConfirm: true, counts: { READY: 1, BLOCKED: 1 } })
    expect(preview.items.map((i) => i.sourceProblemId)).toEqual([first.id, second.id])
    await updateBatch(owner, batch.id, 'confirm', preview.revision)
    await expect(updateBatch(owner, batch.id, 'confirm', preview.revision)).rejects.toMatchObject({
      code: 'BATCH_CHANGED',
    })
    await runTransferBatchTick()
    const linked = await prisma.problemTransferBatchItem.findFirstOrThrow({
      where: { batchId: batch.id, status: 'LINKED' },
    })
    // Simulate loss of the parent link immediately after the independently committed child request.
    await prisma.problemTransferBatchItem.update({
      where: { id: linked.id },
      data: { status: 'QUEUED', transferId: null },
    })
    await runTransferBatchTick()
    expect(await prisma.problemTransferBatchItem.findUnique({ where: { id: linked.id } })).toMatchObject({
      transferId: linked.transferId,
      status: 'LINKED',
    })
    expect(await prisma.problemTransfer.count({ where: { actorUserId: owner.userId, clientRequestId: linked.id } })).toBe(1)
  })
  it('所选题包含其他人的私题时，整批拒绝且不记录内部 ID', async () => {
    const owner = await actor(),
      other = await actor()
    const hidden = await personal(other.userId)
    await expect(
      createBatch(owner, {
        ...intent,
        selection: { kind: 'selected', sourceIds: [hidden.id] },
        clientRequestId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'BATCH_SOURCE_CHANGED' })
    expect(await prisma.problemTransferBatch.count({ where: { actorUserId: owner.userId } })).toBe(0)
  })
})
