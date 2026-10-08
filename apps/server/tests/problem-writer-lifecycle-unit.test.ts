import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Writer = {
  id: string; problemId: string; slot: 'STABLE' | 'EVOLVING'; status: string; requestedAt: Date
  startedAt: Date | null; phaseStartedAt: Date | null; nextCheckAt: Date
  applyOperationId: string | null; applyLeaseExpiresAt: Date | null; finishedAt: Date | null
  stagingPath: string | null; datasetManifestHash: string; errorCode?: string; errorMessage?: string | null
}
type Slot = { problemId: string; slot: string; fencingToken: number; writerGateClosed: boolean; activeReaderCount: number
  graphHash: string; datasetManifestHash: string; materializedPath: string }
type Query = { where?: Record<string, unknown>; data?: Record<string, unknown>; orderBy?: Record<string, string>[]; take?: number }
const state = vi.hoisted(() => ({
  writers: [] as Writer[], slots: [] as Slot[], replicated: true, available: false,
  transaction: vi.fn(), writerFindMany: vi.fn(), writerFindFirst: vi.fn(), writerFindUnique: vi.fn(),
  writerUpdate: vi.fn(), writerUpdateMany: vi.fn(), slotFindUnique: vi.fn(), slotUpsert: vi.fn(),
  raw: vi.fn(), problemUpdate: vi.fn(), empty: vi.fn(), rows: vi.fn(),
  plan: vi.fn(), ready: vi.fn(), activate: vi.fn(), stale: vi.fn(),
  commitLost: false, commitRejected: false, databaseUnavailable: false,
}))
vi.mock('../src/prisma', () => ({ prisma: {
  $transaction: state.transaction, $queryRaw: state.empty, $executeRaw: state.raw,
  problemTestSetWriter: { findMany: state.writerFindMany, findFirst: state.writerFindFirst, findUnique: state.writerFindUnique,
    update: state.writerUpdate, updateMany: state.writerUpdateMany },
  problemTestSetSlot: { findUnique: state.slotFindUnique, upsert: state.slotUpsert },
  problemTestSetSlotSubtask: { findMany: state.rows, deleteMany: state.empty },
  problemTestSetSlotDependency: { deleteMany: state.empty }, problemTestSetSlotGroupCase: { deleteMany: state.empty },
  problemTestSetSlotGroup: { deleteMany: state.empty }, problemTestSetSlotCase: { deleteMany: state.empty, create: state.empty },
  problem: { update: state.problemUpdate },
} }))
vi.mock('../src/modules/judge/application/judge-data-replica.service', () => ({
  replicatedJudgeData: () => state.replicated, planDatasetReplicas: state.plan, persistDatasetManifest: state.empty,
  datasetHasReadyReplica: state.ready, activateDatasetReplicas: state.activate, markWriterReplicasStale: state.stale,
}))
let service: typeof import('../src/modules/problem/problem.testset-slot.service')
let database: typeof import('../src/prisma')
let root: string
const oldRoot = process.env.TESTDATA_DIR
function matches(row: object, where: Record<string, unknown> = {}): boolean {
  const record = row as Record<string, unknown>
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Record<string, unknown>[]).some(part => matches(row, part))
    const value = record[key]
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      const operator = condition as Record<string, unknown>
      if ('in' in operator && !(operator.in as unknown[]).includes(value)) return false
      if ('not' in operator && value === operator.not) return false
      if ('lte' in operator && (value == null || (value as Date) > (operator.lte as Date))) return false
      if ('gt' in operator && (value == null || (value as Date) <= (operator.gt as Date))) return false
      return true
    }
    return condition instanceof Date ? value instanceof Date && value.getTime() === condition.getTime() : value === condition
  })
}
const clone = <T>(value: T): T => structuredClone(value)
function sortWriters(rows: Writer[], query: Query) {
  for (const order of [...(query.orderBy || [])].reverse()) {
    const [key, direction] = Object.entries(order)[0]
    rows.sort((a, b) => {
      const left = a[key as keyof Writer], right = b[key as keyof Writer]
      return (left! < right! ? -1 : left! > right! ? 1 : 0) * (direction === 'desc' ? -1 : 1)
    })
  }
  return rows.slice(0, query.take ?? rows.length)
}
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-writer-v3-unit-'))
  process.env.TESTDATA_DIR = root
  service = await import('../src/modules/problem/problem.testset-slot.service')
  database = await import('../src/prisma')
})
beforeEach(() => {
  vi.clearAllMocks()
  state.writers = []; state.slots = []; state.replicated = true; state.available = false
  state.commitLost = false; state.commitRejected = false; state.databaseUnavailable = false
  state.empty.mockResolvedValue(undefined); state.rows.mockResolvedValue([])
  state.plan.mockResolvedValue(undefined); state.activate.mockResolvedValue(undefined); state.stale.mockResolvedValue(undefined)
  state.ready.mockImplementation(async () => state.available)
  state.writerFindMany.mockImplementation(async (query: Query) => clone(sortWriters(state.writers.filter(row => matches(row, query.where)), query)))
  state.writerFindFirst.mockImplementation(async (query: Query) => clone(sortWriters(state.writers.filter(row => matches(row, query.where)), query)[0] ?? null))
  state.writerFindUnique.mockImplementation(async (query: Query) => {
    if (state.databaseUnavailable) throw new Error('数据库暂时不可用')
    return clone(state.writers.find(row => matches(row, query.where)) ?? null)
  })
  state.writerUpdate.mockImplementation(async (query: Query) => {
    const writer = state.writers.find(row => matches(row, query.where))!
    if (state.commitRejected && query.data?.status === 'SUCCEEDED') throw new Error('模拟事务提交前失败')
    Object.assign(writer, query.data); return clone(writer)
  })
  state.writerUpdateMany.mockImplementation(async (query: Query) => {
    if (state.databaseUnavailable) throw new Error('数据库暂时不可用')
    const rows = state.writers.filter(row => matches(row, query.where))
    for (const row of rows) Object.assign(row, query.data)
    return { count: rows.length }
  })
  state.slotFindUnique.mockImplementation(async (query: { where: { problemId_slot: { problemId: string; slot: string } } }) =>
    clone(state.slots.find(slot => matches(slot, query.where.problemId_slot)) ?? null))
  state.slotUpsert.mockImplementation(async (query: { where: { problemId_slot: object }; update: object; create: Slot }) => {
    let slot = state.slots.find(row => matches(row, query.where.problemId_slot))
    if (slot) Object.assign(slot, query.update)
    else { slot = clone(query.create); state.slots.push(slot) }
    return clone(slot)
  })
  state.raw.mockImplementation(async (_sql: TemplateStringsArray, closed: boolean, problemId: string, slot: string) => {
    const target = state.slots.find(row => row.problemId === problemId && row.slot === slot)
    if (target) target.writerGateClosed = closed
    return target ? 1 : 0
  })
  state.problemUpdate.mockResolvedValue({})
  state.transaction.mockImplementation(async (action: (tx: typeof database.prisma) => Promise<unknown>) => {
    const writers = clone(state.writers), slots = clone(state.slots)
    let result: unknown
    try { result = await action(database.prisma) }
    catch (error) { state.writers = writers; state.slots = slots; throw error }
    if (state.commitLost && state.writers.some((row, i) => row.status === 'SUCCEEDED' && writers[i]?.status !== 'SUCCEEDED')) {
      state.commitLost = false
      throw new Error('模拟提交成功后连接断开')
    }
    return result
  })
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(async () => {
  if (oldRoot === undefined) delete process.env.TESTDATA_DIR
  else process.env.TESTDATA_DIR = oldRoot
  await fs.rm(root, { recursive: true, force: true })
})
async function fixture(status = 'QUEUED', problemId = crypto.randomUUID(), requestedAt = new Date()) {
  const id = crypto.randomUUID(), stagingPath = '.slot-writers/' + id
  const writer: Writer = { id, problemId, slot: 'STABLE', status, requestedAt, startedAt: null,
    phaseStartedAt: requestedAt, nextCheckAt: new Date(0), applyOperationId: null, applyLeaseExpiresAt: null,
    finishedAt: null, stagingPath, datasetManifestHash: crypto.createHash('sha256').update(id).digest('hex') }
  state.writers.push(writer)
  if (!state.slots.some(slot => slot.problemId === problemId)) state.slots.push({ problemId, slot: 'STABLE',
    fencingToken: 1, writerGateClosed: status === 'DRAINING' || status === 'APPLYING', activeReaderCount: 1,
    graphHash: 'old-graph', datasetManifestHash: 'old-hash', materializedPath: 'slots/stable' })
  const staging = path.join(root, problemId, stagingPath), final = path.join(root, problemId, 'slots/stable')
  await fs.mkdir(staging, { recursive: true }); await fs.mkdir(final, { recursive: true })
  const manifest = { problemId, slot: 'STABLE', source: 'admin_edit', spec: { mode: 'acm', cases: [] },
    judgeConfig: 'mode: acm', judgeConfigHash: 'new-config', graphHash: writer.id, expectedFencingToken: 1,
    dataset: { manifestHash: writer.datasetManifestHash, objectCount: 0, totalBytes: 0 } }
  await fs.writeFile(path.join(staging, '.slot-manifest.json'), JSON.stringify(manifest))
  await fs.writeFile(path.join(staging, 'data'), 'new')
  await fs.writeFile(path.join(final, 'data'), 'old', { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error })
  return { id, problemId, staging, final, manifest,
    writer: () => state.writers.find(row => row.id === id)!,
    slot: () => state.slots.find(row => row.problemId === problemId)! }
}
async function interrupted(point: 'before-marker' | 'before-rename' | 'after-backup' | 'after-install') {
  const f = await fixture('APPLYING')
  const operationId = crypto.randomUUID()
  Object.assign(f.writer(), { startedAt: new Date(Date.now() - 8 * 3600_000), phaseStartedAt: new Date(Date.now() - 300_000),
    applyOperationId: operationId, applyLeaseExpiresAt: new Date(Date.now() - 1_000) })
  const backup = f.final + '.backup-' + f.id + '.' + operationId
  if (point !== 'before-marker') await fs.writeFile(path.join(f.staging, '.slot-apply.json'), JSON.stringify({
    writerId: f.id, operationId, problemId: f.problemId, slot: 'STABLE', baseFencingToken: 1, hadFinal: true,
  }))
  if (point === 'after-backup' || point === 'after-install') await fs.rename(f.final, backup)
  if (point === 'after-install') await fs.rename(f.staging, f.final)
  return { ...f, backup }
}

describe('Writer 生命周期（DB mock + 真实隔离文件/内核锁，不是 PG 崩溃验收）', () => {
  it.each(['DRAINING', 'APPLYING'])('后队 Writer 不能打开 %s 队首的 gate', async status => {
    const head = await fixture(status, undefined, new Date(1))
    const tail = await fixture('REPLICATING', head.problemId, new Date(2))
    state.ready.mockImplementation(async (...args: unknown[]) => args[3] === head.writer().datasetManifestHash)
    await service.processTestSetWriters({ problemId: head.problemId })
    expect(head.slot().writerGateClosed).toBe(true)
    expect(head.writer().status).toBe(status)
    expect(tail.writer().status).toBe('REPLICATING')
  })
  it('后队 staging 坏文件失败也不能打开 APPLYING 队首 gate', async () => {
    const head = await fixture('APPLYING', undefined, new Date(1))
    const tail = await fixture('QUEUED', head.problemId, new Date(2))
    await fs.writeFile(path.join(tail.staging, '.slot-manifest.json'), 'broken')
    await service.processTestSetWriters({ problemId: head.problemId })
    expect(tail.writer().status).toBe('FAILED')
    expect(head.slot().writerGateClosed).toBe(true)
  })
  it('复制数小时后进入 APPLYING 使用新阶段时间，有效 lease 不被恢复器接管', async () => {
    const f = await fixture('REPLICATING')
    f.writer().startedAt = new Date(Date.now() - 8 * 3600_000)
    f.slot().activeReaderCount = 0; state.available = true
    state.problemUpdate.mockImplementation(async () => {
      const writer = f.writer()
      expect(writer.status).toBe('APPLYING')
      expect(writer.phaseStartedAt!.getTime()).toBeGreaterThan(Date.now() - 10_000)
      expect(writer.startedAt!.getTime()).toBeLessThan(Date.now() - 7 * 3600_000)
      expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 0, recovered: 0, failed: 0 })
    })
    await service.processTestSetWriters()
    expect(f.writer().status).toBe('SUCCEEDED')
  })
  it('同阶段轮询不刷新 phaseStartedAt；20 个阻塞 Writer 不饿死其他题目', async () => {
    for (let i = 0; i < 20; i++) await fixture('REPLICATING', undefined, new Date(i + 1))
    const last = await fixture('QUEUED', undefined, new Date(21))
    const before = state.writers[0].phaseStartedAt
    await service.processTestSetWriters()
    expect(state.writers[0].phaseStartedAt).toEqual(before)
    expect(state.plan).toHaveBeenCalledTimes(20)
    await service.processTestSetWriters()
    expect(state.plan).toHaveBeenCalledTimes(21)
    expect(last.writer().status).toBe('REPLICATING')
  })
  it('同槽内核锁忙也让出前页，且过期 lease 不能接管仍持锁的执行器', async () => {
    const f = await fixture(); f.slot().activeReaderCount = 0; state.available = true
    let enter!: () => void, resume!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const paused = new Promise<void>(resolve => { resume = resolve })
    state.problemUpdate.mockImplementation(async () => { enter(); await paused })
    const executing = service.processTestSetWriters({ problemId: f.problemId })
    try {
      await entered
      f.writer().applyLeaseExpiresAt = new Date(0)
      expect((await service.recoverInterruptedTestSetWriters()).recovered).toBe(0)
      expect(f.writer().status).toBe('APPLYING')
      f.writer().applyLeaseExpiresAt = new Date(Date.now() + 60_000)
      for (let i = 0; i < 20; i++) await fixture('QUEUED', f.problemId, new Date(i + 1))
      const unrelated = await fixture('QUEUED', undefined, new Date(100))
      await service.processTestSetWriters()
      state.available = false
      await service.processTestSetWriters()
      expect(unrelated.writer().status).toBe('REPLICATING')
      expect(f.slot().writerGateClosed).toBe(true)
    } finally { resume(); await executing }
    expect(f.writer().status).toBe('SUCCEEDED')
  })
  it('每题规划故障局部延后，不中断其他题', async () => {
    const first = await fixture(), second = await fixture()
    state.plan.mockRejectedValueOnce(new Error('模拟节点离线'))
    await service.processTestSetWriters()
    expect(first.writer().errorCode).toBe('WRITER_CHECK_DEFERRED')
    expect(second.writer().status).toBe('REPLICATING')
  })
  it.each(['before-marker', 'before-rename', 'after-backup', 'after-install'] as const)('崩溃点 %s 恢复唯一旧槽，并保留新 staging', async point => {
    const f = await interrupted(point)
    expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 1, recovered: 1, failed: 0 })
    expect(f.writer().status).toBe('QUEUED')
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('old')
    expect(await fs.readFile(path.join(f.staging, 'data'), 'utf8')).toBe('new')
    expect(f.writer().applyOperationId).toBeNull()
  })
  it('操作身份错/备份缺失时保留 APPLYING、关闭 gate，不猜测恢复', async () => {
    const f = await interrupted('after-install')
    await fs.rm(f.backup, { recursive: true })
    expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 1, recovered: 0, failed: 1 })
    expect(f.writer().status).toBe('APPLYING'); expect(f.slot().writerGateClosed).toBe(true)
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('new')
  })
  it('有效 APPLYING lease 不接管，延迟候选必须重查当前 opID', async () => {
    const f = await interrupted('before-rename')
    f.writer().applyLeaseExpiresAt = new Date(Date.now() + 60_000)
    expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 0, recovered: 0, failed: 0 })
    f.writer().applyLeaseExpiresAt = new Date(0)
    const findMany = state.writerFindMany.getMockImplementation()!
    state.writerFindMany.mockImplementationOnce(async (...args: unknown[]) => {
      const rows = await findMany(...args); f.writer().applyOperationId = crypto.randomUUID(); return rows
    })
    expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 1, recovered: 0, failed: 0 })
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('old')
  })
  it('DB 提交失败补偿回旧槽；提交成功后连接断开不回滚新槽', async () => {
    const failed = await fixture()
    failed.slot().activeReaderCount = 0; state.available = true; state.commitRejected = true
    await service.processTestSetWriters({ problemId: failed.problemId })
    expect(failed.writer().status).toBe('FAILED')
    expect(await fs.readFile(path.join(failed.final, 'data'), 'utf8')).toBe('old')
    expect(await fs.readFile(path.join(failed.staging, 'data'), 'utf8')).toBe('new')
    state.commitRejected = false; state.commitLost = true
    const committed = await fixture(); committed.slot().activeReaderCount = 0
    await service.processTestSetWriters({ problemId: committed.problemId })
    expect(committed.writer().status).toBe('SUCCEEDED')
    expect(committed.slot().fencingToken).toBe(2)
    expect(await fs.readFile(path.join(committed.final, 'data'), 'utf8')).toBe('new')
  })
  it('提交后通知失败保留 SUCCEEDED，下次恢复只重试通知/清理', async () => {
    const f = await fixture(); f.slot().activeReaderCount = 0; state.available = true
    state.activate.mockRejectedValue(new Error('模拟通知丢失'))
    await service.processTestSetWriters({ problemId: f.problemId })
    expect(f.writer().status).toBe('SUCCEEDED'); expect(f.slot().fencingToken).toBe(2)
    expect(f.writer().applyLeaseExpiresAt).not.toBeNull()
    state.activate.mockResolvedValue(undefined)
    await service.recoverInterruptedTestSetWriters()
    expect(f.writer().status).toBe('SUCCEEDED'); expect(f.slot().fencingToken).toBe(2)
    expect(f.writer().applyLeaseExpiresAt).toBeNull()
  })
  it('切换前 READY 丢失恢复旧槽，回到 REPLICATING，不把旧题标失败', async () => {
    const f = await fixture(); f.slot().activeReaderCount = 0
    state.ready.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await service.processTestSetWriters({ problemId: f.problemId })
    expect(f.writer().status).toBe('REPLICATING'); expect(f.slot().fencingToken).toBe(1)
    expect(f.slot().writerGateClosed).toBe(false)
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('old')
  })
  it('DB 结果未知时保留 rename 现场，恢复后再补偿，不猜提交结果', async () => {
    const f = await fixture(); f.slot().activeReaderCount = 0; state.available = true
    state.problemUpdate.mockImplementation(async () => { state.databaseUnavailable = true; throw new Error('模拟 DB 断开') })
    await service.processTestSetWriters({ problemId: f.problemId })
    expect(f.writer().status).toBe('APPLYING'); expect(f.slot().fencingToken).toBe(1)
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('new')
    state.databaseUnavailable = false; f.writer().applyLeaseExpiresAt = new Date(0)
    expect((await service.recoverInterruptedTestSetWriters()).recovered).toBe(1)
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('old')
  })
  it('历史 APPLYING 的默认 phase 时间不能伪造 opID/停止证据，保留 gate 和现场', async () => {
    const f = await fixture('APPLYING')
    f.writer().startedAt = new Date(Date.now() - 8 * 3600_000)
    expect(await service.recoverInterruptedTestSetWriters()).toEqual({ scanned: 1, recovered: 0, failed: 1 })
    expect(f.writer().status).toBe('APPLYING')
    expect(f.writer().applyOperationId).toBeNull()
    expect(f.writer().applyLeaseExpiresAt).toBeNull()
    expect(f.slot().writerGateClosed).toBe(true)
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('old')
    expect(await fs.readFile(path.join(f.staging, 'data'), 'utf8')).toBe('new')
  })
  it('legacy_local 不要求副本 READY，照常提交本地旧 TESTDATA_DIR', async () => {
    const f = await fixture(); f.slot().activeReaderCount = 0; state.replicated = false
    await service.processTestSetWriters({ problemId: f.problemId })
    expect(f.writer().status).toBe('SUCCEEDED')
    expect(state.plan).not.toHaveBeenCalled(); expect(state.ready).not.toHaveBeenCalled()
    expect(await fs.readFile(path.join(f.final, 'data'), 'utf8')).toBe('new')
  })
})
