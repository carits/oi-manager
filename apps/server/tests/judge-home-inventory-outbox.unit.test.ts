import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  judgeNode: { findUnique: vi.fn() },
  problemJudgeHome: { findUnique: vi.fn() },
  testdataOperation: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock('../src/prisma', () => ({ prisma: db }))

import { dispatchPendingHomeInventoryRequests, requestHomeInventory, registrationInventoryFilter } from '../src/modules/judge/application/judge-data-replica.service'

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

describe('固定节点重连时的库存范围', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('断连回调未执行时重查旧连接或缺失凭证的 READY，排除空题和已隔离夹具', () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'single_home_local')
    vi.stubEnv('JUDGE_SINGLE_HOME_ID', 'judge-a')
    const filter = registrationInventoryFilter('judge-a', 'new-connection')
    expect(filter.judgeId).toBe('judge-a')
    expect(filter.OR).toContainEqual({
      Problem: { libraryKey: { not: 'legacy:training-fixture' }, TestdataFile: { some: {} } },
      OR: [
        { dataState: 'PENDING' },
        { dataState: 'READY', OR: [
          { verifiedConnectionId: null },
          { verifiedConnectionId: { not: 'new-connection' } },
        ] },
      ],
    })
  })

  it.each([['single_home_local', 'judge-b'], ['replicated', 'judge-a']])(
    '%s 模式下节点 %s 不匹配单节点配置时保留原恢复范围', (mode, judgeId) => {
      vi.stubEnv('JUDGE_DATA_MODE', mode)
      vi.stubEnv('JUDGE_SINGLE_HOME_ID', 'judge-a')
      expect(registrationInventoryFilter(judgeId, 'new-connection')).toEqual({
        judgeId,
        OR: [
          { dataErrorCode: 'JUDGE_HOME_INVENTORY_CAPABILITY_MISSING' },
          { dataState: 'STALE', OR: [
            { currentInventorySnapshotId: { not: null } },
            { dataErrorCode: 'JUDGE_OFFLINE' },
          ] },
        ],
      })
    },
  )
})
