import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { createTestdataFixture, cleanupTestdataFixtures, registerPracticeFixtureJudge } from './helpers/testdataFixture'
import { reconcileEvaluationCreditReservations } from '../src/modules/problem/problem.evaluation-budget.service'

const app = createTestApp()
async function actor(role: 'user' | 'super_admin' = 'user') {
  const { user } = await createTestUser({ accountRole: role })
  const token = generateTestToken({ userId: user.id, username: user.username, accountRole: role, workspaceMode: 'personal' })
  return { user, client: createAuthenticatedRequest(app, token) }
}
async function privateProblem(userId: number) {
  return prisma.problem.create({
    data: {
      title: '私人试评',
      platform: 'luogu',
      problemId: 'P1001',
      ownerType: 'user',
      ownerId: userId,
      personalOwnerUserId: userId,
      libraryScope: 'personal',
      libraryKey: 'personal:' + userId,
      visibility: 'private',
      status: 'active',
    },
  })
}
afterEach(async () => {
  vi.unstubAllEnvs()
  await cleanupTestdataFixtures()
})

describe('私题试评和存储事务', () => {
  it('首次写入个人资产后，旧版服务的部署检查拒绝回滚', async () => {
    const { assertLibraryRuntime } = await import('../../../scripts/check-library-runtime.cjs')
    await expect(assertLibraryRuntime(prisma, false)).resolves.toBeUndefined()
    const owner = await actor()
    await privateProblem(owner.user.id)
    await expect(assertLibraryRuntime(prisma, false)).rejects.toThrow('LIBRARY_RUNTIME_TOO_OLD')
    await expect(assertLibraryRuntime(prisma, true)).resolves.toBeUndefined()
  })

  it('按内部 ID 授权，重复提交只预占一次，私人成绩仅本人可见', async () => {
    vi.stubEnv('OI_PERSONAL_LIBRARY_ENABLED', '1')
    const owner = await actor(),
      peer = await actor(),
      admin = await actor('super_admin')
    const p = await privateProblem(owner.user.id)
    await privateProblem(peer.user.id)
    await registerPracticeFixtureJudge()
    await createTestdataFixture(p.id, owner.user.id)
    const body = { problemInternalId: String(p.id), language: 'cpp', code: 'int main(){}', submitMethod: 'local' }
    expect((await peer.client.post('/api/submit').send(body)).status).toBe(404)
    const submit = () => owner.client.post('/api/submit').set('Idempotency-Key', 'private-trial-retry').send(body)
    const result = await submit()
    expect(result.status, JSON.stringify(result.body)).toBe(200)
    const { submissionId } = result.body.data
    expect((await submit()).body.data.submissionId).toBe(submissionId)
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: submissionId } })).toMatchObject({
      isGlobalVisible: false,
      problemInternalId: String(p.id),
    })
    const key = { taskType: 'private_practice', taskId: submissionId + '/1' }
    expect(await prisma.evaluationCreditReservation.count({ where: key })).toBe(1)
    expect(await prisma.evaluationCreditReservation.findFirstOrThrow({ where: key })).toMatchObject({
      status: 'reserved',
      paidReserved: 0,
      walletId: null,
    })
    for (const viewer of [peer, admin]) {
      expect((await viewer.client.get('/api/submissions/' + submissionId)).status).toBe(404)
      const list = await viewer.client.get('/api/submissions')
      expect(list.status).toBe(200)
      expect(list.body.data.submissions.map((s: { id: number }) => s.id)).not.toContain(submissionId)
    }
    expect((await owner.client.get('/api/submissions/' + submissionId)).status).toBe(200)
    await prisma.judgeRun.updateMany({ where: { submissionId }, data: { status: 'CANCELLED', finalizedAt: new Date() } })
    await reconcileEvaluationCreditReservations()
    expect(await prisma.evaluationCreditReservation.findFirstOrThrow({ where: key })).toMatchObject({ actualCredits: 0 })
    expect(await prisma.evaluationCreditWalletEntry.count()).toBe(0)
  })
  it('并行写入不同题库文件时仍共享同一账号的 256 MiB 额度', async () => {
    const owner = await actor()
    const p = await privateProblem(owner.user.id)
    const create = (name: string) =>
      prisma.file.create({
        data: {
          ownerType: 'problem',
          ownerId: String(p.id),
          category: 'attachment',
          relativePath: 'fixture',
          fileName: name,
          originalName: name,
          mimeType: 'application/octet-stream',
          fileSize: 150 * 1024 * 1024,
        },
      })
    const writes = await Promise.allSettled([create('a'), create('b')])
    expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(
      writes
        .filter((r) => r.status === 'rejected')
        .map((r) => String(r.status === 'rejected' && r.reason))
        .join(),
    ).toContain('PERSONAL_STORAGE_LIMIT')
    expect(await prisma.file.count({ where: { ownerType: 'problem', ownerId: String(p.id) } })).toBe(1)
    expect(
      (await prisma.personalLibraryUsage.findUniqueOrThrow({ where: { userId: owner.user.id } })).usedBytes,
    ).toBeGreaterThan(BigInt(150 * 1024 * 1024))
  })
})
