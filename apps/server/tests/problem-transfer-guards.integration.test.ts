import crypto from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { ingestTestdataObject } from '../src/modules/testdata/application/testdata-domain.service'
import { getTestdataBlobStore, problemBlobKey } from '../src/modules/storage/blob-store'
import { cleanupTestdataFixtures, prepareFixtureDirectory } from './helpers/testdataFixture'
import { createTestUser } from './helpers/testUser'
import { assertTransferCommitSafe, lockTransferProblems } from '../src/modules/problem/problem-transfer-guards'
import { finishProblemTransfer } from '../src/modules/problem/problem-transfer-cleanup'

async function fixture() {
  const a = await createTestUser(),
    b = await createTestUser()
  const seed = (owner: number) => ({
    title: '隔离事务',
    platform: 'luogu',
    problemId: 'P1002',
    libraryScope: 'personal',
    ownerType: 'user',
    ownerId: owner,
    personalOwnerUserId: owner,
    libraryKey: 'personal:' + owner,
    visibility: 'private',
    status: 'draft',
  })
  const src = await prisma.problem.create({ data: seed(a.user.id) })
  const id = crypto.randomUUID()
  await prisma.problemTransfer.create({
    data: {
      id,
      actorUserId: a.user.id,
      clientRequestId: id,
      requestFingerprint: 'guard',
      sourceProblemId: src.id,
      sourceTitle: src.title,
      sourceScope: 'personal',
      sourceKey: src.libraryKey,
      sourceAssetRevision: 1,
      sourcePermissionRevision: 1,
      targetScope: 'personal',
      targetKey: 'personal:' + b.user.id,
      targetUserId: b.user.id,
      mode: 'MOVE',
      profile: 'AUTHORING_FULL',
      status: 'AWAITING_COMMIT',
      stage: 'VERIFY',
      manifestHash: 'a'.repeat(64),
      manifest: {},
    },
  })
  const target = await prisma.problem.create({
    data: { ...seed(b.user.id), targetPendingTransferId: id, transferReservedBytes: 5000 },
  })
  await prisma.problemTransfer.update({ where: { id }, data: { targetProblemId: target.id } })
  const list = await prisma.problemList.create({
    data: { title: '我的题单', ownerId: String(a.user.id), scope: 'personal' },
  })
  const section = await prisma.problemListSection.create({ data: { problemListId: list.id, title: '题目' } })
  const entry = { id: crypto.randomUUID(), sectionId: section.id, problemId: src.id }
  return { id, src, target, entry }
}
describe('迁移的最终事务与资源释放', () => {
  afterEach(cleanupTestdataFixtures)
  it('已提交的新题单引用阻止迁移，回滚后仍可读取源题', async () => {
    const { id, src, target, entry } = await fixture()
    await prisma.problemListEntry.create({ data: entry })
    await expect(
      prisma.$transaction(async (tx) => {
        await lockTransferProblems(tx, [src.id, target.id])
        await tx.problem.update({ where: { id: src.id }, data: { transferWriteFence: id } })
        await assertTransferCommitSafe(tx, src.id, target.id, id)
      }),
    ).rejects.toMatchObject({ code: 'TRANSFER_SOURCE_IN_USE' })
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: src.id } })).toMatchObject({
      transferWriteFence: null,
      migratedToProblemId: null,
    })
  })
  it('与最终迁移并发的题单写入等待后被拒绝，历史源 ID 保留', async () => {
    const { id, src, target, entry } = await fixture()
    let ready!: () => void, proceed!: () => void
    const locked = new Promise<void>((r) => {
        ready = r
      }),
      next = new Promise<void>((r) => {
        proceed = r
      })
    const move = prisma.$transaction(async (tx) => {
      await lockTransferProblems(tx, [src.id, target.id])
      await assertTransferCommitSafe(tx, src.id, target.id, id)
      ready()
      await next
      await tx.problem.update({ where: { id: src.id }, data: { status: 'archived', migratedToProblemId: target.id } })
    })
    await Promise.race([locked, move])
    const add = prisma.problemListEntry.create({ data: entry }).then(
      () => null,
      (e: unknown) => String(e),
    )
    proceed()
    await move
    await expect(prisma.problem.update({ where: { id: src.id }, data: { description: '迟到的编辑' } })).rejects.toThrow(
      'PROBLEM_TRANSFER_FENCED',
    )
    await expect(prisma.problem.update({ where: { id: src.id }, data: { createdByUserId: src.ownerId } })).rejects.toThrow(
      'PROBLEM_CREATOR_IMMUTABLE',
    )
    expect(await add).toContain('PROBLEM_TRANSFER_FENCED')
    expect(await prisma.problemListEntry.count({ where: { id: entry.id } })).toBe(0)
  })
  it('取消后回收目标题的独立对象且清理可重试，源题、目标之外的额度和资产均受保护', async () => {
    const { id, src, target } = await fixture()
    await prepareFixtureDirectory(src.id)
    await prepareFixtureDirectory(target.id)
    const sourceObj = await ingestTestdataObject(src.id, Buffer.from('同一段内容'))
    const targetObj = await ingestTestdataObject(target.id, Buffer.from('同一段内容'))
    const usage = () => prisma.personalLibraryUsage.findUniqueOrThrow({ where: { userId: target.ownerId } })
    expect((await usage()).reservedBytes).toBeGreaterThan(0n)
    await prisma.problem.update({ where: { id: target.id }, data: { status: 'archived', transferReservedBytes: 0 } })
    await prisma.problemTransfer.update({ where: { id }, data: { status: 'CANCELLED', stage: 'CLEANUP' } })
    await finishProblemTransfer(id)
    await finishProblemTransfer(id)
    expect(await prisma.problemTransfer.findUniqueOrThrow({ where: { id } })).toMatchObject({
      stage: 'FINISHED',
      targetProblemId: null,
    })
    expect(await getTestdataBlobStore().exists(problemBlobKey(String(src.id), sourceObj.storageKey))).toBe(true)
    expect(await getTestdataBlobStore().exists(problemBlobKey(String(target.id), targetObj.storageKey))).toBe(false)
    expect(await usage()).toMatchObject({ usedBytes: 0n, reservedBytes: 0n })
    expect(await prisma.problem.findUnique({ where: { id: src.id } })).not.toBeNull()
  })
})
