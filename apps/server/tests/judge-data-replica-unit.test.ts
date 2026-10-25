import { createJudgeDatasetManifest, JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({
  judgeNode: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  problemTestSetReplica: { count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(), $executeRaw: vi.fn(), $executeRawUnsafe: vi.fn(),
}))
vi.mock('../src/prisma', () => ({ prisma: db }))
import { acceptReplicaStatus, judgeCanReadDataset, replicatedJudgeData, replicaFreshAfter, planDatasetReplicas, registerReplicaNode, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'
const identity = { problemId: '101', slot: 'STABLE' as const }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('JUDGE_DATA_MODE', 'replicated')
  vi.stubEnv('JUDGE_HOME_MODE', 'observe')
  vi.stubEnv('JUDGE_REPLICA_STATUS_STALE_SECONDS', '180')
  db.$transaction.mockImplementation((callback: (tx: typeof db) => unknown) => callback(db))
  db.$executeRaw.mockResolvedValue([])
  db.$executeRawUnsafe.mockResolvedValue(0)
  db.judgeNode.findUnique.mockResolvedValue(null)
  db.judgeNode.create.mockResolvedValue({})
  db.judgeNode.updateMany.mockResolvedValue({ count: 1 })
  db.judgeNode.findFirst.mockResolvedValue({ judgeId: 'node-a' })
  db.problemTestSetReplica.findFirst.mockResolvedValue({ id: 'replica-a', ...identity, problemId: 101, homeEpoch: null, status: 'SYNCING', expectedObjectCount: 2, expectedBytes: 20n })
  db.problemTestSetReplica.update.mockImplementation((query: unknown) => query)
})
afterEach(() => vi.unstubAllEnvs())
describe('副本控制面权限与任务门槛', () => {
  it('未知数据模式不能静默落入本地路径', () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'mistyped')
    expect(() => replicatedJudgeData()).toThrow('JUDGE_DATA_MODE_INVALID')
  })
  it('过小或无效状态有效期不能绕过节点心跳', () => {
    vi.stubEnv('JUDGE_REPLICA_STATUS_STALE_SECONDS', '0')
    expect(() => replicaFreshAfter()).toThrow()
  })
  it('replicated 新任务缺少 manifest 不可领取且不创建尝试', async () => {
    expect(await judgeCanReadDataset(db as never, 'node-a', 101, 'STABLE', null)).toBe(false)
    expect(db.problemTestSetReplica.count).not.toHaveBeenCalled()
  })
  it('READY 查询包含节点、完整数据身份、启用、排空和心跳条件', async () => {
    db.problemTestSetReplica.count.mockResolvedValue(1)
    expect(await judgeCanReadDataset(db as never, 'node-a', 101, 'STABLE', 'a'.repeat(64))).toBe(true)
    const where = db.problemTestSetReplica.count.mock.calls[0][0].where
    expect(where).toMatchObject({ judgeId: 'node-a', problemId: 101, slot: 'STABLE', manifestHash: 'a'.repeat(64), status: 'READY', JudgeNode: { enabled: true, connected: true, draining: false, allowStable: true } })
    expect(where.heartbeatAt.gte).toBeInstanceOf(Date)
  })
  it('不接受其他节点副本的状态', async () => {
    db.problemTestSetReplica.findFirst.mockResolvedValue(null)
    await expect(acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-b', manifestHash: 'a'.repeat(64), status: 'ready', verifiedObjectCount: 2 })).rejects.toThrow('REPLICA_NOT_OWNED')
    expect(db.problemTestSetReplica.update).not.toHaveBeenCalled()
  })
  it('旧连接不能覆盖重连后的状态', async () => {
    db.judgeNode.findFirst.mockResolvedValue(null)
    await expect(acceptReplicaStatus('node-a', 'old-connection', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'ready', verifiedObjectCount: 2 })).rejects.toThrow('REPLICA_SESSION_STALE')
  })
  it('未完整校验禁止 READY', async () => {
    await expect(acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'ready', verifiedObjectCount: 1 })).rejects.toThrow('REPLICA_READY_INCOMPLETE')
  })
  it('去重缓存命中允许零传输字节但须完整验证', async () => {
    await acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'ready', verifiedObjectCount: 2, transferredBytes: 0 })
    expect(db.problemTestSetReplica.update.mock.calls[0][0].data).toMatchObject({ status: 'READY', transferredBytes: 0n, verifiedObjectCount: 2 })
  })
  it('迟到 READY 不能恢复 fence 冲突的 STALE 副本', async () => {
    db.problemTestSetReplica.findFirst.mockResolvedValue({ id: 'replica-a', ...identity, problemId: 101, homeEpoch: null, status: 'STALE', expectedObjectCount: 2, expectedBytes: 20n })
    await acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'ready', verifiedObjectCount: 2 })
    expect(db.problemTestSetReplica.update.mock.calls[0][0].data.status).toBe('STALE')
  })
  it('拒绝负数和超出 manifest 的计数', async () => {
    await expect(acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'syncing', transferredBytes: -1 })).rejects.toThrow('REPLICA_COUNTER_INVALID')
    await expect(acceptReplicaStatus('node-a', 'connection-a', { ...identity, replicaId: 'replica-a', manifestHash: 'a'.repeat(64), status: 'syncing', transferredBytes: 21 })).rejects.toThrow('REPLICA_COUNTER_INVALID')
  })
})

describe('节点注册兼容与策略保留', () => {
  it('v1 基础能力可在 legacy_local 注册，无需复制可选能力', async () => {
    vi.stubEnv('JUDGE_DATA_MODE', 'legacy_local')
    const payload = {
      judgeId: 'legacy-node', judgeVersion: '1.0.0', protocolVersion: 1,
      capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp'],
    }
    const connectionId = await registerReplicaNode(payload, vi.fn())
    try {
      expect(connectionId).toMatch(/^[0-9a-f-]{36}$/)
      expect(db.judgeNode.create).toHaveBeenCalledWith({ data: expect.objectContaining({
        judgeId: payload.judgeId, protocolVersion: 1, capabilities: [...JUDGE_CAPABILITIES], connected: true,
      }) })
      expect(await judgeCanReadDataset(db as never, payload.judgeId, 101, 'STABLE', null)).toBe(true)
      expect(db.problemTestSetReplica.count).not.toHaveBeenCalled()
    } finally {
      await disconnectReplicaNode(payload.judgeId, connectionId)
    }
  })
  it('重新注册只刷新运行信息，保留管理员配置的全部 policy flags', async () => {
    const policies = { enabled: false, allowStable: false, allowEvolving: true, contestEligible: true, draining: true }
    let node = { judgeId: 'policy-node', ...policies, connected: false, protocolVersion: 1 }
    db.judgeNode.findUnique.mockImplementation(async () => ({ ...node, connectionId: 'previous', lastSeenAt: new Date(0) }))
    db.judgeNode.updateMany.mockImplementation(async ({ data }) => {
      node = { ...node, ...data }
      return { count: 1 }
    })
    const payload = {
      judgeId: node.judgeId, judgeVersion: '2.0.0', protocolVersion: 2,
      capabilities: [...JUDGE_CAPABILITIES, 'dataset_replication_v1'], languages: ['cpp'],
    }
    const connectionId = await registerReplicaNode(payload, vi.fn())
    try {
      expect(node).toMatchObject({ ...policies, connected: true, protocolVersion: 2 })
      const { where, data } = db.judgeNode.updateMany.mock.calls[0][0]
      expect(where).toEqual({ judgeId: payload.judgeId, connectionId: 'previous' })
      for (const flag of Object.keys(policies)) expect(data).not.toHaveProperty(flag)
    } finally {
      await disconnectReplicaNode(payload.judgeId, connectionId)
    }
  })
})

describe('按需放置不扩散', () => {
  async function manifest() {
    return createJudgeDatasetManifest({ schemaVersion: 1, problemId: '101', slot: 'STABLE', graphHash: 'a'.repeat(64), judgeConfigHash: 'b'.repeat(64), files: [{ logicalName: '1.in', objectSha256: 'c'.repeat(64), size: 10, role: 'input' }] })
  }
  it('首次只选择一个有效节点', async () => {
    db.problemTestSetReplica.findMany.mockResolvedValue([])
    db.judgeNode.findFirst.mockResolvedValue({ judgeId: 'node-a' })
    await planDatasetReplicas(await manifest())
    expect(db.problemTestSetReplica.create).toHaveBeenCalledTimes(1)
    expect(db.problemTestSetReplica.create.mock.calls[0][0].data.judgeId).toBe('node-a')
  })
  it('已有放置不随重连或其他节点加入扩散', async () => {
    db.problemTestSetReplica.findMany.mockResolvedValue([{ id: 'replica-a' }])
    await planDatasetReplicas(await manifest())
    expect(db.judgeNode.findFirst).not.toHaveBeenCalled()
    expect(db.problemTestSetReplica.create).not.toHaveBeenCalled()
  })
  it.each(['STALE', 'CANCELLED'])('%s 同 manifest 新 Writer 重规划使用新身份并拒绝旧 READY', async status => {
    const dataset = await manifest()
    let replica = {
      id: 'replica-old', judgeId: 'node-a', problemId: Number(dataset.problemId), slot: dataset.slot, homeEpoch: null,
      manifestHash: dataset.manifestHash, graphHash: dataset.graphHash, writerId: 'writer-old', status,
      expectedObjectCount: dataset.objectCount, expectedBytes: BigInt(dataset.totalBytes),
      verifiedObjectCount: dataset.objectCount, transferredBytes: BigInt(dataset.totalBytes),
      heartbeatAt: new Date(), readyAt: new Date(), errorCode: 'OLD_ERROR',
    }
    db.problemTestSetReplica.findMany.mockImplementation(async () => [{ ...replica }])
    db.problemTestSetReplica.updateMany.mockImplementation(async ({ where, data }) => {
      const matches = where.id === replica.id && where.writerId === replica.writerId && where.status.in.includes(replica.status)
      if (!matches) return { count: 0 }
      replica = { ...replica, ...data }
      return { count: 1 }
    })
    db.problemTestSetReplica.findFirst.mockImplementation(async ({ where }) =>
      where.id === replica.id && where.judgeId === replica.judgeId && where.manifestHash === replica.manifestHash ? { ...replica } : null)
    db.problemTestSetReplica.update.mockImplementation(async ({ where, data }) => {
      if (where.id !== replica.id) throw new Error('REPLICA_NOT_OWNED')
      replica = { ...replica, ...data }
      return replica
    })

    await planDatasetReplicas(dataset, 'writer-new')
    const newId = replica.id
    expect(newId).not.toBe('replica-old')
    expect(newId).toMatch(/^[0-9a-f-]{36}$/)
    expect(replica).toMatchObject({
      judgeId: 'node-a', problemId: Number(dataset.problemId), slot: dataset.slot, manifestHash: dataset.manifestHash,
      writerId: 'writer-new', status: 'PLANNED', verifiedObjectCount: 0, transferredBytes: 0n,
      heartbeatAt: null, readyAt: null, errorCode: null,
    })
    expect(db.problemTestSetReplica.updateMany.mock.calls[0][0].where).toEqual({
      id: 'replica-old', writerId: 'writer-old', status: { in: ['STALE', 'CANCELLED'] },
    })
    expect(db.judgeNode.findFirst).not.toHaveBeenCalled()
    expect(db.problemTestSetReplica.create).not.toHaveBeenCalled()

    await expect(acceptReplicaStatus('node-a', 'connection-a', {
      ...identity, replicaId: 'replica-old', manifestHash: dataset.manifestHash, status: 'ready',
      verifiedObjectCount: dataset.objectCount,
    })).rejects.toThrow('REPLICA_NOT_OWNED')
    expect(replica.status).toBe('PLANNED')

    await planDatasetReplicas(dataset, 'writer-new')
    expect(replica.id).toBe(newId)
    await acceptReplicaStatus('node-a', 'connection-a', {
      ...identity, replicaId: newId, manifestHash: dataset.manifestHash, status: 'ready',
      verifiedObjectCount: dataset.objectCount,
    })
    expect(replica).toMatchObject({ id: newId, writerId: 'writer-new', status: 'READY' })
  })
  it.each(['STALE', 'CANCELLED'])('%s 不由后台扫描或同一旧 Writer 解除 fence', async status => {
    db.problemTestSetReplica.findMany.mockResolvedValue([{ id: 'replica-old', status, writerId: 'writer-old' }])
    await planDatasetReplicas(await manifest())
    expect(db.problemTestSetReplica.updateMany).not.toHaveBeenCalled()
    await planDatasetReplicas(await manifest(), 'writer-old')
    expect(db.problemTestSetReplica.updateMany.mock.calls).toEqual([[
      { where: { id: { in: ['replica-old'] }, writerId: null, status: { notIn: ['STALE', 'CANCELLED'] } }, data: { writerId: 'writer-old' } },
    ]])
    expect(db.problemTestSetReplica.create).not.toHaveBeenCalled()
    expect(db.judgeNode.findFirst).not.toHaveBeenCalled()
  })
  it('已有 READY 放置不因新 Writer 被重置或增添目标', async () => {
    db.problemTestSetReplica.findMany.mockResolvedValue([{ id: 'replica-ready', status: 'READY', writerId: 'writer-old' }])
    await planDatasetReplicas(await manifest(), 'writer-new')
    expect(db.problemTestSetReplica.updateMany).toHaveBeenCalledTimes(1)
    expect(db.problemTestSetReplica.updateMany.mock.calls[0][0].data).toEqual({ writerId: 'writer-new' })
    expect(db.problemTestSetReplica.create).not.toHaveBeenCalled()
    expect(db.judgeNode.findFirst).not.toHaveBeenCalled()
  })
  it('没有可用节点保持等待，不伪造放置', async () => {
    db.problemTestSetReplica.findMany.mockResolvedValue([])
    db.judgeNode.findFirst.mockResolvedValue(null)
    await planDatasetReplicas(await manifest())
    expect(db.problemTestSetReplica.create).not.toHaveBeenCalled()
  })
})
