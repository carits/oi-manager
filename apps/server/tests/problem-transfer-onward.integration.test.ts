import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestUser } from './helpers/testUser'
import { prisma } from '../src/prisma'
import { requestExportGrant, decideExportGrant, listExportGrants } from '../src/modules/problem/problem-transfer-grants'
import {
  previewTransfer,
  createTransfer,
  actOnTransfer,
  transferDetail,
} from '../src/modules/problem/problem-transfer.service'
import { createJudgeProgram } from '../src/modules/problem/problem.judge-program.service'
import { runProblemTransfer } from '../src/modules/problem/problem-transfer-worker'
import type { ProblemTransferIntent } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'

async function person(admin = false): Promise<JwtPayload> {
  const { user } = await createTestUser(admin ? { accountRole: 'platform_admin' } : {})
  return { userId: user.id, username: user.username, accountRole: user.accountRole }
}
const later = (days: number) => new Date(Date.now() + days * 86400000).toISOString()
async function prepare(actor: JwtPayload, receiver: JwtPayload, intent: ProblemTransferIntent) {
  const preview = await previewTransfer(actor, intent)
  expect(preview.blockers).toEqual([])
  const task = await createTransfer(actor, {
    ...intent,
    clientRequestId: crypto.randomUUID(),
    manifestHash: preview.manifestHash,
  })
  await runProblemTransfer(task.id)
  const incoming = await transferDetail(receiver, task.id)
  await actOnTransfer(receiver, task.id, 'accept', incoming.revision)
  await runProblemTransfer(task.id)
  return transferDetail(receiver, task.id)
}
describe('单次下游许可', () => {
  beforeEach(() => {
    for (const key of ['OI_PERSONAL_LIBRARY_ENABLED', 'OI_PROBLEM_TRANSFERS_ENABLED', 'OI_PROBLEM_MOVES_ENABLED'])
      vi.stubEnv(key, '1')
  })
  afterEach(() => vi.unstubAllEnvs())
  it.each(['absent', 'permitted', 'revoked', 'edited', 'supplemented'] as const)(
    '原始授权 %s',
    async (condition) => {
      const owner = await person(),
        receiver = await person(),
        reviewer = await person(true),
        downstream = await person()
      const root = await prisma.problem.create({
        data: {
          title: '测试样题',
          platform: 'luogu',
          problemId: crypto.randomUUID(),
          libraryScope: 'personal',
          libraryKey: 'personal:' + owner.userId,
          ownerId: owner.userId,
          personalOwnerUserId: owner.userId,
        },
      })
      const scope = { targetScope: 'personal' as const, profile: 'CONTENT_ONLY' as const }
      const firstIntent = { ...scope, mode: 'COPY' as const, targetUserId: receiver.userId, sourceProblemId: root.id }
      const onward = {
        ...scope,
        mode: 'COPY' as const,
        actorUserId: receiver.userId,
        targetUserId: downstream.userId,
        expiresAt: later(2),
      }
      const rights = { mode: 'COPY' as const, rightsBasis: 'original' as const, rightsEvidence: '原创材料及该题授权范围已由独立审核人核实。' }
      if (condition === 'supplemented') {
        const toPlatform = { targetScope:'platform' as const, profile:'CONTENT_ONLY' as const }
        const grant = await requestExportGrant(owner,root.id,{...toPlatform,...rights,actorUserId:owner.userId,
          expectedAssetRevision:root.assetRevision,expiresAt:later(3),onward:{...onward,actorUserId:reviewer.userId}})
        await decideExportGrant(reviewer,root.id,grant.id,'review')
        const delivery = await prepare(owner,reviewer,{...toPlatform,exportGrantId:grant.id,mode:'COPY',sourceProblemId:root.id})
        expect(delivery.status).toBe('WAITING_TARGET_ACTION')
        expect(delivery.targetProblemId).not.toBeNull()
        const receipt = await prisma.problemTransfer.findUniqueOrThrow({where:{id:delivery.id}})
        await createJudgeProgram({user:reviewer,problemId:String(delivery.targetProblemId),kind:'standard',language:'cpp17',name:'候选题补充的标准程序',source:'int main(){return 0;}'})
        const candidate = await prisma.problem.findUniqueOrThrow({where:{id:delivery.targetProblemId!}})
        expect(receipt.deliveredAssetRevision).not.toBeNull()
        expect(candidate.assetRevision).toBeGreaterThan(receipt.deliveredAssetRevision!)
        expect((await prisma.problemTransfer.findUniqueOrThrow({where:{id:delivery.id}})).deliveredAssetRevision).toBe(receipt.deliveredAssetRevision)
        await actOnTransfer(owner,delivery.id,'cancel',delivery.revision)
        return
      }
      const grant = await requestExportGrant(owner, root.id, {
        ...scope,
        ...rights,
        actorUserId: owner.userId,
        targetUserId: receiver.userId,
        expectedAssetRevision: root.assetRevision,
        expiresAt: later(3),
        ...(condition === 'absent' ? {} : { onward }),
      })
      await decideExportGrant(reviewer, root.id, grant.id, 'review')
      const delivered = await prepare(owner, receiver, { ...firstIntent, exportGrantId: grant.id })
      const committed = await actOnTransfer(receiver, delivered.id, 'commit', delivered.revision)
      expect(committed.exportGrantId).toBe(grant.id)
      const copy = await prisma.problem.findUniqueOrThrow({ where: { id: committed.targetProblemId! } })
      const childInput = {
        ...scope,
        ...rights,
        actorUserId: receiver.userId,
        targetUserId: downstream.userId,
        expiresAt: later(1),
        expectedAssetRevision: copy.assetRevision,
      }
      if (condition === 'absent') {
        await expect(requestExportGrant(receiver, copy.id, childInput)).rejects.toMatchObject({
          code: 'REEXPORT_NOT_GRANTED',
        })
        return
      }
      if (condition === 'edited') {
        const changed = await prisma.problem.update({
          where: { id: copy.id },
          data: { description: '接收后加入的第三方材料' },
        })
        await expect(
          requestExportGrant(receiver, copy.id, { ...childInput, expectedAssetRevision: changed.assetRevision }),
        ).rejects.toMatchObject({ code: 'REEXPORT_NOT_GRANTED' })
        return
      }
      for (const invalid of [
        { targetUserId: owner.userId },
        { actorUserId: downstream.userId },
        { expiresAt: later(5) },
        { profile: 'AUTHORING_FULL' as const },
        { onward },
      ]) {
        await expect(requestExportGrant(receiver, copy.id, { ...childInput, ...invalid })).rejects.toMatchObject({
          code: 'REEXPORT_NOT_GRANTED',
        })
      }
      const child = await requestExportGrant(receiver, copy.id, childInput)
      expect((await listExportGrants(receiver, copy.id)).items.find((r) => r.id === child.id)).toMatchObject({
        parentGrantId: grant.id,
        onward: null,
      })
      await decideExportGrant(reviewer, copy.id, child.id, 'review')
      const childIntent = {
        ...scope,
        mode: 'COPY' as const,
        targetUserId: downstream.userId,
        sourceProblemId: copy.id,
        exportGrantId: child.id,
      }
      const pending = await prepare(receiver, downstream, childIntent)
      if (condition === 'revoked') {
        const substitute = await requestExportGrant(owner, root.id, {
          ...scope,
          ...rights,
          actorUserId: owner.userId,
          targetUserId: receiver.userId,
          expectedAssetRevision: root.assetRevision,
          expiresAt: later(3),
          onward,
        })
        await decideExportGrant(reviewer, root.id, substitute.id, 'review')
        await decideExportGrant(owner, root.id, grant.id, 'revoke')
        await expect(actOnTransfer(downstream, pending.id, 'commit', pending.revision)).rejects.toMatchObject({
          code: 'TRANSFER_PERMISSION_CHANGED',
        })
        return
      }
      const result = await actOnTransfer(downstream, pending.id, 'commit', pending.revision)
      expect(result.exportGrantId).toBe(child.id)
      const terminal = await prisma.problem.findUniqueOrThrow({ where: { id: result.targetProblemId! } })
      await expect(
        requestExportGrant(downstream, terminal.id, {
          ...childInput,
          actorUserId: downstream.userId,
          targetUserId: owner.userId,
          expectedAssetRevision: terminal.assetRevision,
        }),
      ).rejects.toMatchObject({ code: 'REEXPORT_NOT_GRANTED' })
    },
    60000,
  )
})
