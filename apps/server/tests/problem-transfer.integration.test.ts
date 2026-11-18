import crypto from 'node:crypto'
import { fileService } from '../src/lib/storage'
import { getTestdataBlobStore } from '../src/modules/storage/blob-store'
import { expireUnlicensedTransfers, finishProblemTransfer } from '../src/modules/problem/problem-transfer-cleanup'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestUser } from './helpers/testUser'
import { prisma } from '../src/prisma'
import {
  previewTransfer,
  createTransfer,
  transferDetail,
  actOnTransfer,
} from '../src/modules/problem/problem-transfer.service'
import { runProblemTransfer } from '../src/modules/problem/problem-transfer-worker'
import { canManageTransferAssets } from '../src/modules/problem/problem-transfer-candidate'
import {
  reviewPlatformAdmission,
  qualifyPlatformAdmission,
  approvePlatformAdmission,
} from '../src/modules/problem/platform-problem-admission.service'
import { requestExportGrant, decideExportGrant } from '../src/modules/problem/problem-transfer-grants'

async function session(accountRole: 'user' | 'super_admin' = 'user') {
  const { user } = await createTestUser({ accountRole })
  return { userId: user.id, username: user.username, accountRole }
}
async function setup(mode: 'COPY' | 'MOVE' = 'COPY') {
  const owner = await session(),
    recipient = await session(),
    reviewer = await session('super_admin')
  const source = await prisma.problem.create({
    data: {
      title: '冻结题面',
      description: '创建时的正文',
      platform: 'carits',
      problemId: crypto.randomUUID(),
      libraryScope: 'personal',
      libraryKey: 'personal:' + owner.userId,
      ownerId: owner.userId,
      personalOwnerUserId: owner.userId,
    },
  })
  const intent = {
    sourceProblemId: source.id,
    targetUserId: recipient.userId,
    targetScope: 'personal' as const,
    profile: mode === 'COPY' ? ('CONTENT_ONLY' as const) : ('AUTHORING_FULL' as const),
    mode,
  }
  const grantInput = {
    actorUserId: owner.userId,
    ...intent,
    expectedAssetRevision: source.assetRevision,
    rightsBasis: 'original' as const,
    rightsEvidence: '学校授权台账 TR-2026-11 中已登记本题创作和转移范围。',
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }
  return { owner, recipient, reviewer, source, intent, grantInput }
}

describe('跨库转移与资产授权', () => {
  beforeEach(() => {
    for (const key of ['OI_PERSONAL_LIBRARY_ENABLED', 'OI_PROBLEM_TRANSFERS_ENABLED', 'OI_PROBLEM_MOVES_ENABLED'])
      vi.stubEnv(key, '1')
  })
  afterEach(() => vi.unstubAllEnvs())
  it.each(['COPY', 'MOVE'] as const)('完整资产初始许可 %s 只覆盖已核准用途', async (mode) => {
    const { owner, reviewer, source, intent, grantInput } = await setup('MOVE')
    const grant = await requestExportGrant(owner, source.id, { ...grantInput, mode })
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    expect((await previewTransfer(owner, { ...intent, mode, exportGrantId: grant.id })).allowed).toBe(true)
    expect(
      (await previewTransfer(owner, { ...intent, mode: mode === 'COPY' ? 'MOVE' : 'COPY', exportGrantId: grant.id }))
        .allowed,
    ).toBe(false)
    await expect(
      requestExportGrant(owner, source.id, { ...grantInput, mode: 'MOVE', profile: 'EVALUATABLE' }),
    ).rejects.toMatchObject({ code: 'EXPORT_GRANT_MODE_INVALID' })
  })
  it('内容型平台预申请允许补齐资产，缺少目标真实资格或原授权已撤销时不能公开', async () => {
    const { owner, recipient, reviewer, source, grantInput } = await setup()
    const intent = {
      sourceProblemId: source.id,
      targetScope: 'platform' as const,
      mode: 'COPY' as const,
      profile: 'CONTENT_ONLY' as const,
    }
    const grant = await requestExportGrant(owner, source.id, { ...grantInput, ...intent, targetUserId: undefined })
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    const { manifestHash } = await previewTransfer(owner, intent)
    const task = await createTransfer(owner, { ...intent, manifestHash, clientRequestId: crypto.randomUUID() })
    await runProblemTransfer(task.id)
    await actOnTransfer(reviewer, task.id, 'accept', (await transferDetail(reviewer, task.id)).revision)
    await runProblemTransfer(task.id)
    const delivered = await transferDetail(reviewer, task.id)
    expect(delivered.status, delivered.issue || '').toBe('WAITING_TARGET_ACTION')
    expect(delivered.allowedActions).not.toContain('commit')
    const target = await prisma.problem.findUniqueOrThrow({ where: { id: delivered.targetProblemId! } })
    expect(await canManageTransferAssets(reviewer, target)).toBe(true)
    expect(await canManageTransferAssets(recipient, target)).toBe(false)
    const admission = await prisma.platformProblemAdmission.findUniqueOrThrow({
      where: { id: delivered.platformAdmissionId! },
    })
    const advanced = await reviewPlatformAdmission(reviewer, admission.id, {
      decision: 'advance',
      expectedRevision: admission.revision,
    })
    const checked = await qualifyPlatformAdmission(reviewer, admission.id, advanced.revision)
    await expect(approvePlatformAdmission(reviewer, admission.id, checked.revision)).rejects.toMatchObject({
      code: 'PLATFORM_ADMISSION_NOT_QUALIFIED',
    })
    await decideExportGrant(owner, source.id, grant.id, 'revoke')
    expect(await canManageTransferAssets(reviewer, target)).toBe(false)
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
      targetPendingTransferId: task.id,
      status: 'draft',
      visibility: 'private',
    })
  }, 60000)
  it('显式许可审核、按请求号恢复、接收、冻结副本和最终事务构成同一条链路', async () => {
    const { owner, recipient, reviewer, source, intent, grantInput } = await setup()
    expect((await previewTransfer(owner, intent)).allowed).toBe(false)
    const g = await requestExportGrant(owner, source.id, grantInput)
    expect((await previewTransfer(owner, intent)).allowed).toBe(false)
    await decideExportGrant(reviewer, source.id, g.id, 'review')
    const preview = await previewTransfer(owner, intent)
    expect(preview).toMatchObject({ allowed: true, blockers: [] })
    const input = { ...intent, clientRequestId: crypto.randomUUID(), manifestHash: preview.manifestHash }
    const [first, replay] = await Promise.all([createTransfer(owner, input), createTransfer(owner, input)])
    expect(first.id).toBe(replay.id)
    const reservation = await prisma.problemTransfer.findUniqueOrThrow({
      where: { id: first.id },
      select: { stagingBytes: true },
    })
    expect(reservation.stagingBytes).toBe(BigInt(preview.space!.stagingBytes))
    expect((await transferDetail(owner, input.clientRequestId, true)).id).toBe(first.id)
    await expect(transferDetail(reviewer, input.clientRequestId, true)).rejects.toMatchObject({ statusCode: 404 })
    await runProblemTransfer(first.id)
    const incoming = await transferDetail(recipient, first.id)
    expect(incoming.allowedActions).toContain('accept')
    await actOnTransfer(recipient, first.id, 'accept', incoming.revision)
    await prisma.problem.update({ where: { id: source.id }, data: { description: '后续修改' } })
    await runProblemTransfer(first.id)
    const delivered = await transferDetail(recipient, first.id)
    expect(delivered.status, delivered.issue || '').toBe('AWAITING_COMMIT')
    const pending = await prisma.problem.findFirstOrThrow({ where: { targetPendingTransferId: first.id } })
    expect(pending.description).toBe('创建时的正文')
    const done = await actOnTransfer(recipient, first.id, 'commit', delivered.revision)
    expect(done.status).toBe('COMPLETED')
    const target = await prisma.problem.findUniqueOrThrow({ where: { id: done.targetProblemId! } })
    expect(target).toMatchObject({
      description: '创建时的正文',
      status: 'draft',
      personalOwnerUserId: recipient.userId,
      targetPendingTransferId: null,
    })
    expect((await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })).description).toBe('后续修改')
  }, 60000)
  it('冻结对象字节损坏时隔离目标，恢复原摘要后用原任务和原目标题继续', async () => {
    const { owner, recipient, reviewer, source, intent, grantInput } = await setup()
    const bytes = Buffer.from(crypto.randomUUID())
    const attachment = await fileService.upload(bytes, {
      category: 'attachment',
      ownerType: 'problem',
      ownerId: String(source.id),
      originalName: 'readme.txt',
      mimeType: 'text/plain',
    })
    await prisma.problemAttachment.create({
      data: {
        problemId: source.id,
        fileName: 'readme.txt',
        fileSize: bytes.length,
        fileUrl: `/api/files/${attachment.id}/download`,
      },
    })
    const { assetRevision } = await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })
    const grant = await requestExportGrant(owner, source.id, { ...grantInput, expectedAssetRevision: assetRevision })
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    const preview = await previewTransfer(owner, intent)
    const task = await createTransfer(owner, {
      ...intent,
      clientRequestId: crypto.randomUUID(),
      manifestHash: preview.manifestHash,
    })
    await runProblemTransfer(task.id)
    const get = () => prisma.problemTransfer.findUniqueOrThrow({ where: { id: task.id } })
    await actOnTransfer(recipient, task.id, 'accept', (await get()).revision)
    const pin = await prisma.blobReference.findFirstOrThrow({
      where: { ownerType: 'problem_transfer', ownerId: task.id },
      include: { Blob: true },
    })
    const store = getTestdataBlobStore()
    try {
      await store.put(pin.Blob.storageKey, Buffer.alloc(bytes.length))
      await runProblemTransfer(task.id)
      const interrupted = await get()
      expect(interrupted.status).toBe('RETRYABLE_FAILED')
      expect(interrupted.targetProblemId).not.toBeNull()
      expect(await prisma.problem.findUniqueOrThrow({ where: { id: interrupted.targetProblemId! } })).toMatchObject({
        targetPendingTransferId: task.id,
      })
      expect(await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
        migratedToProblemId: null,
      })
      await store.put(pin.Blob.storageKey, bytes)
      await actOnTransfer(owner, task.id, 'retry', interrupted.revision)
      await runProblemTransfer(task.id)
      const ready = await get()
      expect(ready).toMatchObject({ status: 'AWAITING_COMMIT', targetProblemId: interrupted.targetProblemId })
      const done = await actOnTransfer(recipient, task.id, 'commit', ready.revision)
      expect((await actOnTransfer(recipient, task.id, 'commit', ready.revision)).id).toBe(done.id)
      const copy = await prisma.file.findFirstOrThrow({
        where: { ownerType: 'problem', ownerId: String(ready.targetProblemId) },
      })
      expect((await fileService.download(copy.id)).buffer).toEqual(bytes)
      await finishProblemTransfer(task.id)
      await fileService.hardDelete(copy.id)
    } finally {
      await store.delete(pin.Blob.storageKey)
      await fileService.hardDelete(attachment.id)
    }
  }, 60_000)

  it('已冻结任务的许可到期，先记录取消再释放暂存，保留源题', async () => {
    const { owner, reviewer, source, intent, grantInput } = await setup()
    const grant = await requestExportGrant(owner, source.id, grantInput)
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    const preview = await previewTransfer(owner, intent)
    const task = await createTransfer(owner, {
      ...intent,
      clientRequestId: crypto.randomUUID(),
      manifestHash: preview.manifestHash,
    })
    await runProblemTransfer(task.id)
    const get = () => prisma.problemTransfer.findUniqueOrThrow({ where: { id: task.id } })
    await expireUnlicensedTransfers()
    expect((await get()).status).toBe('AWAITING_APPROVAL')
    await prisma.problemAssetExportGrant.update({
      where: { id: grant.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    })
    await expireUnlicensedTransfers()
    expect(await get()).toMatchObject({ status: 'CANCELLED', stage: 'CLEANUP' })
    await finishProblemTransfer(task.id)
    expect(await get()).toMatchObject({ stage: 'FINISHED', stagingBytes: 0n })
    expect(await prisma.problem.count({ where: { id: source.id, transferWriteFence: null } })).toBe(1)
  })

  it('入队时预占暂存，取消后无需接收方确认即可释放', async () => {
    const { owner, reviewer, source, intent, grantInput } = await setup()
    const grant = await requestExportGrant(owner, source.id, grantInput)
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    const preview = await previewTransfer(owner, intent)
    vi.stubEnv('OI_TRANSFER_ACCOUNT_STAGING_MIB', '1')
    const floor = await createTransfer(owner, {
      ...intent,
      clientRequestId: crypto.randomUUID(),
      manifestHash: preview.manifestHash,
    })
    await prisma.problemTransfer.update({ where: { id: floor.id }, data: { stagingBytes: 1048576n } })
    await expect(
      createTransfer(owner, { ...intent, clientRequestId: crypto.randomUUID(), manifestHash: preview.manifestHash }),
    ).rejects.toMatchObject({ code: 'TRANSFER_STAGING_QUOTA' })
    await actOnTransfer(owner, floor.id, 'cancel', floor.revision)
    await finishProblemTransfer(floor.id)
    expect(await prisma.problemTransfer.findUniqueOrThrow({ where: { id: floor.id } })).toMatchObject({
      stage: 'FINISHED',
      stagingBytes: 0n,
      targetProblemId: null,
    })
  })
  it('本人题库内复制分配新 Carits 题号，迁移到同库在预检时被拒绝', async () => {
    const { owner, reviewer, source, intent, grantInput } = await setup()
    const local = { ...intent, targetUserId: owner.userId }
    const grant = await requestExportGrant(owner, source.id, { ...grantInput, targetUserId: owner.userId })
    await decideExportGrant(reviewer, source.id, grant.id, 'review')
    const preview = await previewTransfer(owner, local)
    expect(preview.blockers).toEqual([])
    const task = await createTransfer(owner, {
      ...local,
      manifestHash: preview.manifestHash,
      clientRequestId: crypto.randomUUID(),
    })
    await runProblemTransfer(task.id)
    await runProblemTransfer(task.id)
    const prepared = await transferDetail(owner, task.id)
    const done = await actOnTransfer(owner, task.id, 'commit', prepared.revision)
    const own = await prisma.problem.findUniqueOrThrow({ where: { id: done.targetProblemId! } })
    expect(own).toMatchObject({
      sourceProblemId: source.id,
      libraryKey: source.libraryKey,
      platform: 'carits',
      personalOwnerUserId: owner.userId,
    })
    expect(own.problemId).toMatch(/^\d+$/)
    expect((await previewTransfer(owner, { ...local, mode: 'MOVE', profile: 'AUTHORING_FULL' })).blockers).toContain(
      '请选择与来源不同的题库',
    )
  }, 60000)
  it('撤销许可后租约不能继续交付或归档源题', async () => {
    const { owner, recipient, reviewer, source, intent, grantInput } = await setup('MOVE')
    const g = await requestExportGrant(owner, source.id, grantInput)
    await decideExportGrant(reviewer, source.id, g.id, 'review')
    const preview = await previewTransfer(owner, intent)
    const t = await createTransfer(owner, {
      ...intent,
      clientRequestId: crypto.randomUUID(),
      manifestHash: preview.manifestHash,
    })
    await runProblemTransfer(t.id)
    const incoming = await transferDetail(recipient, t.id)
    await actOnTransfer(recipient, t.id, 'accept', incoming.revision)
    await decideExportGrant(owner, source.id, g.id, 'revoke')
    await runProblemTransfer(t.id)
    expect((await transferDetail(owner, t.id)).status).toBe('RETRYABLE_FAILED')
    expect(await prisma.problem.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({
      status: 'draft',
      migratedToProblemId: null,
      transferWriteFence: null,
    })
  }, 60000)
})
