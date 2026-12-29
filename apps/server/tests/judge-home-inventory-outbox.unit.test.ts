import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  judgeNode: { findUnique: vi.fn() },
  problemJudgeHome: { findUnique: vi.fn() },
  testdataOperation: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock('../src/prisma', () => ({ prisma: db }))

import { dispatchPendingHomeInventoryRequests, requestHomeInventory } from '../src/modules/judge/application/judge-data-replica.service'

describe('固定 Home 库存请求 outbox', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.$transaction.mockImplementation(async (callback: (tx: typeof db & { $executeRaw: ReturnType<typeof vi.fn> }) => unknown) => callback({ ...db, $executeRaw: vi.fn() }))
    db.judgeNode.findUnique.mockResolvedValue({ connected: true, connectionId: 'owned-by-another-api', capabilities: ['single_home_inventory_v1'] })
    db.problemJudgeHome.findUnique.mockResolvedValue({ problemId: 79, homeEpoch: 3n, judgeId: 'judge-a' })
    db.testdataOperation.findMany.mockResolvedValue([])
    db.testdataOperation.create.mockResolvedValue({ id: 'reconcile-1' })
  })

  it('没有本实例 WebSocket 时仍持久化 REQUESTED 请求，交给拥有连接的实例派发', async () => {
    const result = await requestHomeInventory('judge-a', 79)

    expect(result).toMatchObject({ status: 'control_plane_unreachable', operationId: 'reconcile-1' })
    expect(db.testdataOperation.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ state: 'REQUESTED', kind: 'RECONCILE', homeEpoch: 3n }),
    }))
    expect(db.testdataOperation.create.mock.calls[0][0].data.metadata).toMatchObject({
      judgeId: 'judge-a', homeEpoch: '3', phase: 'queued',
    })
  })

  it('只结束过期的核验请求，保留上传等其他操作', async () => {
    db.testdataOperation.updateMany.mockResolvedValue({ count: 2256 })
    expect(await dispatchPendingHomeInventoryRequests()).toMatchObject({ expired: 2256, submitted: 0 })
    expect(db.testdataOperation.updateMany).toHaveBeenCalledWith({
      where: { kind: 'RECONCILE', source: 'judge-home-inventory', state: 'VERIFYING', updatedAt: { lt: expect.any(Date) } },
      data: { state: 'FAILED', errorCode: 'HOME_INVENTORY_RESPONSE_TIMEOUT' },
    })
  })
})
