import crypto from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { PrismaClient } from '@prisma/client'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { registerReplicaNode, disconnectReplicaNode, reconcileReplicaInventory,
  bootstrapCurrentProblemHome, persistDatasetManifest, acceptReplicaStatus, dispatchHomeDataset } from '../src/modules/judge/application/judge-data-replica.service'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { JUDGE_CAPABILITIES, createJudgeDatasetManifest, type JudgeCapacityQuote, type JudgeCapacityReport } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import { GIB, wholeProblemPeak } from '../src/modules/judge/application/judge-home-capacity.policy'
import {
  acceptHomeCapacityReport, planSingleHomeDataset, settleHomeCapacityReservation, approveHomeCapacityPolicy,
  reservationResumeCapacity, scheduleReservationReconcile, planSingleHomeBatch, increaseHomeCapacityReservation,
} from '../src/modules/judge/application/judge-home-capacity.service'
const migrationNames = ['20261009120000_judge_single_home_capacity', '20261009120500_judge_capacity_report_identity', '20261009121000_writer_apply_identity']
let tables = ''
async function assertIsolation() {
  const [scope] = await prisma.$queryRaw<Array<{ database: string; schema: string }>>`SELECT current_database() AS database, current_schema() AS schema`
  if (scope.database !== 'oi_manager_single_home_v3_test_20261008' || scope.schema !== 'e2e') throw new Error('禁止写入非隔离数据库')
}
beforeAll(async () => {
  await assertIsolation()
  for (const migrationName of migrationNames) {
  const [row] = await prisma.$queryRaw<Array<{ checksum: string; finished_at: Date | null }>>`SELECT checksum, finished_at FROM "_prisma_migrations" WHERE migration_name = ${migrationName}`
  const sql = await fs.readFile(path.resolve(__dirname, '../prisma/migrations', migrationName, 'migration.sql'), 'utf8')
  expect(row?.finished_at).toBeInstanceOf(Date)
  expect(row?.checksum).toBe(crypto.createHash('sha256').update(sql).digest('hex'))
  }
  const names = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations'`
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
  if (!tables) throw new Error('禁止用空 schema 冒充迁移演练')

})
beforeEach(async () => {
  await assertIsolation()
  await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
})
afterAll(() => prisma.$disconnect())
async function problem() {
  const id = crypto.randomUUID()
  await prisma.user.create({ data: { id, username: 'home-' + id, passwordHash: 'test-only', role: 'user' } })
  await prisma.problem.create({ data: { id, platform: 'carits', problemId: id, title: '单归属隔离夹具', ownerId: id } })
  return id
}
async function manifest(problemId: string, slot: 'STABLE' | 'EVOLVING' = 'STABLE', size = 1) {
  return createJudgeDatasetManifest({ schemaVersion: 1, problemId, slot, graphHash: 'a'.repeat(64),
    judgeConfigHash: 'b'.repeat(64), files: [{ logicalName: '1.in', objectSha256: 'c'.repeat(64), size, role: 'input' }] })
}
function report(judgeId: string, seq: number, changes: Partial<JudgeCapacityReport> = {}): JudgeCapacityReport {
  return {
    connectionId: 'session-' + judgeId, processBootId: 'boot-' + judgeId, dataVolumeId: 'volume-' + judgeId,
    dataMount: '/data', reportSeq: String(seq), totalBytes: String(100n * GIB), availableBytes: String(90n * GIB),
    datasetUsedBytes: '0', availableInodes: '100000', writable: true, healthy: true, unsettledReservations: [], ...changes,
  }
}
async function node(judgeId = 'a', budget = 70n * GIB) {
  await prisma.user.upsert({ where: { id: 'test-admin' }, create: { id: 'test-admin', username: 'capacity-admin', passwordHash: 'test-only', role: 'platform_admin', status: 'active' }, update: {} })
  await prisma.judgeNode.create({ data: {
    judgeId, connected: true, connectionId: 'session-' + judgeId, processBootId: 'boot-' + judgeId,
    protocolVersion: 3, capabilities: ['single_home_capacity_v1', 'dataset_replication_v1'],
  } })
  await approveHomeCapacityPolicy({ judgeId, expectedDataVolumeId: 'volume-' + judgeId, expectedDataMount: '/data',
    datasetBudgetBytes: budget, physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB,
    effectiveJudgeSlots: 1, acceptNewProblems: true, approvedBy: 'test-admin' })
  await acceptHomeCapacityReport(judgeId, 'session-' + judgeId, report(judgeId, 1))
}
async function first(problemId: string, slot: 'STABLE' | 'EVOLVING' = 'STABLE', size = 1) {
  const dataset = await manifest(problemId, slot, size)
  const planned = await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'test-allocator' })
  if (planned.kind !== 'planned') throw new Error(planned.reason)
  return { ...planned, dataset }
}
describe('真实 PostgreSQL 单归属与容量预留', () => {
  it('R-01 重复请求只保留一个 Home/放置/token', async () => {
    await node()
    const p = await problem(), f = await first(p)
    const repeated = await first(p)
    expect(repeated.replica.reservationToken).toBe(f.replica.reservationToken)
    expect(repeated.reused).toBe(true)
    expect(await prisma.problemJudgeHome.count()).toBe(1)
    expect(await prisma.problemTestSetReplica.count()).toBe(1)
  })
  it('H-04 两个独立 Prisma 连接池并发提交一题两个槽，归属不能分裂', async () => {
    // 服务内部事务从数据库锁竞争，不使用内存 mutex。
    await node('a'); await node('b')
    const p = await problem(), stable = await manifest(p), evolving = await manifest(p, 'EVOLVING')
    const apiA = new PrismaClient(), apiB = new PrismaClient()
    let results
    try {
      results = await Promise.all([
        planSingleHomeDataset({ manifests: [stable, evolving], targetManifestHash: stable.manifestHash, assignedBy: 'api-a' }, new Date(), apiA),
        planSingleHomeDataset({ manifests: [stable, evolving], targetManifestHash: evolving.manifestHash, assignedBy: 'api-b' }, new Date(), apiB),
      ])
    } finally { await apiA.$disconnect(); await apiB.$disconnect() }
    expect(await prisma.problemJudgeHome.count({ where: { problemId: p } })).toBe(1)
    const home = await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: p } })
    const planned = results.filter(result => result.kind === 'planned')
    expect(planned.length).toBe(1)
    // 第二槽先取得原 Home 的 quote，不能直接选择第二台；随后保存仍使用相同归属。
    const next = planned[0].kind === 'planned' && planned[0].replica.slot === 'STABLE' ? evolving : stable
    const quote: JudgeCapacityQuote = {
      quoteId: 'quote-second', problemId: p, manifestHash: next.manifestHash, homeEpoch: '1',
      connectionId: 'session-' + home.judgeId, processBootId: 'boot-' + home.judgeId, dataVolumeId: 'volume-' + home.judgeId,
      reportSeq: '1', expiresAt: Date.now() + 30_000, missingBytes: '0', largestMissingObjectBytes: '0', metadataBytes: '67117056', peakBytes: '67117056',
    }
    const second = await planSingleHomeDataset({ manifests: [stable, evolving], targetManifestHash: next.manifestHash, quote, assignedBy: 'api-b' })
    expect(second.kind).toBe('planned')
    expect(new Set((await prisma.problemTestSetReplica.findMany()).map(row => row.judgeId))).toEqual(new Set([home.judgeId]))
  })
  it('H-05 非 Home 节点和绕过 nullable epoch 都被数据库拒绝', async () => {
    await node('a'); await node('b')
    const f = await first(await problem()), other = f.home.judgeId === 'a' ? 'b' : 'a'
    const data = { judgeId: other, problemId: f.home.problemId, slot: 'EVOLVING' as const,
      manifestHash: 'd'.repeat(64), graphHash: 'a'.repeat(64), expectedObjectCount: 1, expectedBytes: 1n }
    await expect(prisma.problemTestSetReplica.create({ data: { ...data, homeEpoch: 1n } })).rejects.toThrow()
    await expect(prisma.problemTestSetReplica.create({ data })).rejects.toThrow()
    await expect(prisma.problemJudgeHome.update({ where: { problemId: f.home.problemId }, data: { judgeId: other } })).rejects.toThrow()
    expect(await prisma.problemTestSetReplica.count()).toBe(1)
  })
  it('H-06/H-07 原 Home 离线及新增大节点不导致重分配', async () => {
    await node('a')
    const f = await first(await problem())
    await prisma.judgeNode.update({ where: { judgeId: 'a' }, data: { connected: false } })
    await node('b')
    const dataset = await manifest(f.home.problemId, 'EVOLVING')
    expect(await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'api' }))
      .toEqual({ kind: 'blocked', reason: 'HOME_OFFLINE' })
    expect((await prisma.problemJudgeHome.findUniqueOrThrow({ where: { problemId: f.home.problemId } })).judgeId).toBe('a')
    expect(await prisma.problemTestSetReplica.count({ where: { judgeId: 'b' } })).toBe(0)
  })
  it('H-10 同一物理卷不能被两个 Judge ID 重复统计', async () => {
    await node('a'); await node('b')
    await expect(approveHomeCapacityPolicy({ judgeId: 'b', expectedDataVolumeId: 'volume-a', expectedDataMount: '/data',
      datasetBudgetBytes: 70n * GIB, physicalReserveBytes: GIB, runtimeScratchReserveBytes: GIB,
      effectiveJudgeSlots: 1, acceptNewProblems: true, approvedBy: 'test-admin' })).rejects.toThrow()
  })
  it('C-08 20 个题目并发预留不超过真实事务内预算', async () => {
    await node('a', 2n * GIB)
    const ids = await Promise.all(Array.from({ length: 20 }, () => problem()))
    const results = await Promise.all(ids.map(p => first(p, 'STABLE', 200 * 1024 ** 2).catch(error => { if (error.message !== 'NO_PLACEMENT_CAPACITY') throw error; return error })))
    const accepted = results.filter(result => !(result instanceof Error))
    expect(accepted.length).toBeGreaterThan(0)
    expect(accepted.length).toBeLessThan(20)
    const sum = await prisma.problemTestSetReplica.aggregate({ _sum: { reservedBytes: true } })
    expect(sum._sum.reservedBytes!).toBeLessThanOrEqual(2n * GIB * 85n / 100n)
    expect(await prisma.problemJudgeHome.count()).toBe(accepted.length)
  })
  it('R-04/R-05 回执同步新 U/F 与释放预留，重复不能重复结算或倒退容量', async () => {
    await node()
    const f = await first(await problem())
    const receipt = {
      reservationToken: f.replica.reservationToken, operationId: 'sync-complete-1', disposition: 'completed',
      writesStopped: true, temporaryFilesAccounted: true, report: report('a', 2, { datasetUsedBytes: '100', availableBytes: String(90n * GIB - 100n) }),
    }
    expect(await settleHomeCapacityReservation('a', 'session-a', receipt)).toMatchObject({ accepted: true, reused: false })
    const after = await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: 'a' } })
    expect(after.reportedDatasetUsedBytes).toBe(100n)
    expect((await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: f.replica.id } })).reservationState).toBe('RELEASED')
    expect(await settleHomeCapacityReservation('a', 'session-a', receipt)).toMatchObject({ accepted: true, reused: true })
    expect((await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: 'a' } })).capacityReportSeq).toBe(2n)
    await expect(acceptHomeCapacityReport('a', 'session-a', report('a', 1))).rejects.toThrow('CAPACITY_REPORT_STALE')
    await expect(settleHomeCapacityReservation('a', 'session-a', { ...receipt, operationId: 'other' })).rejects.toThrow('CAPACITY_RECEIPT_CONFLICT')
    await expect(settleHomeCapacityReservation('a', 'session-a', { ...receipt, disposition: 'cancelled' })).rejects.toThrow('CAPACITY_RECEIPT_CONFLICT')
    await expect(settleHomeCapacityReservation('a', 'session-a', { ...receipt, report: { ...receipt.report, dataVolumeId: 'wrong-volume' } })).rejects.toThrow('CAPACITY_RECEIPT_CONFLICT')
  })
  it('R-06 旧会话的回执不影响新会话', async () => {
    await node()
    const f = await first(await problem())
    await prisma.judgeNode.update({ where: { judgeId: 'a' }, data: { connectionId: 'new-session', processBootId: 'new-boot' } })
    await expect(settleHomeCapacityReservation('a', 'session-a', {
      reservationToken: f.replica.reservationToken, operationId: 'old-operation', disposition: 'completed',
      writesStopped: true, temporaryFilesAccounted: true, report: report('a', 2),
    })).rejects.toThrow('CAPACITY_SESSION_STALE')
    expect((await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: f.replica.id } })).reservationState).toBe('HELD')
  })
  it('R-07/R-08 TTL 或取消未确认不释放；数据库禁止删除未结算预留', async () => {
    await node()
    const f = await first(await problem())
    await scheduleReservationReconcile(new Date(Date.now() + 86_400_000))
    expect((await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: f.replica.id } })).reservationState).toBe('HELD')
    await expect(settleHomeCapacityReservation('a', 'session-a', {
      reservationToken: f.replica.reservationToken, operationId: 'cancel', disposition: 'cancelled',
      writesStopped: false, temporaryFilesAccounted: true, report: report('a', 2),
    })).rejects.toThrow('CAPACITY_RECEIPT_INVALID')
    await expect(prisma.problemTestSetReplica.delete({ where: { id: f.replica.id } })).rejects.toThrow()
  })
  it('R-09 续传排除自己的 full-peak 预留，其他计划仍计入占用', async () => {
    await node()
    const f = await first(await problem()), other = await first(await problem())
    const available = await reservationResumeCapacity(f.replica.reservationToken!)
    expect(available).toBe(70n * GIB - other.replica.reservedBytes)
  })
  it('卷身份不符时拒绝报告并持久隔离，不把错误卷容量作为可用', async () => {
    await node()
    await expect(acceptHomeCapacityReport('a', 'session-a', report('a', 2, { dataVolumeId: 'wrong' }))).rejects.toThrow('VOLUME_MISMATCH')
    expect(await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: 'a' } })).toMatchObject({ capacityHealthy: false, capacityWritable: false, capacityReportSeq: 1n })
    const dataset = await manifest(await problem())
    expect(await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'api' })).toMatchObject({ kind: 'blocked' })
  })
  it('初次归属不能猜测导入旧放置，更不能删除库存掩盖冲突', async () => {
    await node('a'); await node('b')
    const p = await problem(), dataset = await manifest(p)
    for (const judgeId of ['a', 'b']) await prisma.problemTestSetReplica.create({ data: {
      problemId: p, judgeId, slot: 'STABLE', manifestHash: dataset.manifestHash, graphHash: dataset.graphHash,
      expectedBytes: 1n, expectedObjectCount: 1,
    } })
    expect(await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'api' }))
      .toEqual({ kind: 'blocked', reason: 'HOME_INVENTORY_IMPORT_REQUIRED' })
    expect(await prisma.problemJudgeHome.count()).toBe(0)
    expect(await prisma.problemTestSetReplica.count()).toBe(2)
  })
  it('G-09 普通账号不能批准预算，节点报告不能改管理员预算', async () => {
    await node()
    const actor = await problem()
    await expect(approveHomeCapacityPolicy({ judgeId: 'a', expectedDataVolumeId: 'volume-a', expectedDataMount: '/data',
      datasetBudgetBytes: 99n * GIB, physicalReserveBytes: GIB, runtimeScratchReserveBytes: GIB,
      effectiveJudgeSlots: 20, acceptNewProblems: true, approvedBy: actor })).rejects.toThrow('CAPACITY_POLICY_FORBIDDEN')
    await acceptHomeCapacityReport('a', 'session-a', { ...report('a', 2), datasetBudgetBytes: String(99n * GIB) })
    expect((await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: 'a' } })).datasetBudgetBytes).toBe(70n * GIB)
    expect(await prisma.platformAuditLog.count({ where: { action: 'JUDGE_CAPACITY_POLICY_APPROVED' } })).toBe(1)
  })
  it('C-08 批量先处理大题；每题事务重新核算预留', async () => {
    await node('a', 2n * GIB)
    const small = await manifest(await problem(), 'STABLE', 1)
    const big = await manifest(await problem(), 'STABLE', 700 * 1024 ** 2)
    const result = await planSingleHomeBatch([small, big].map(dataset => ({
      manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'batch-test',
    })))
    expect(result.map(item => item.problemId)).toEqual([big.problemId, small.problemId])
    expect(result[0].result.kind).toBe('planned')
    expect(result[1].result.kind).toBe('planned')
    const sum = await prisma.problemTestSetReplica.aggregate({ _sum: { reservedBytes: true } })
    expect(sum._sum.reservedBytes!).toBeLessThanOrEqual(2n * GIB * 85n / 100n)
  })
  it('R-11 陈旧 quote 拒绝，增加峰值预算保持原 token 且不能减少预留', async () => {
    await node()
    const f = await first(await problem())
    const quote: JudgeCapacityQuote = {
      quoteId: 'increase-quote', problemId: f.home.problemId, manifestHash: f.dataset.manifestHash, homeEpoch: '1',
      connectionId: 'session-a', processBootId: 'boot-a', dataVolumeId: 'volume-a', reportSeq: '1',
      expiresAt: Date.now() + 30_000, missingBytes: '0', largestMissingObjectBytes: '0',
      metadataBytes: '67117056', peakBytes: String(f.replica.reservedBytes + 100n),
    }
    await expect(increaseHomeCapacityReservation(f.replica.reservationToken!, { ...quote, reportSeq: '2' })).rejects.toThrow('CAPACITY_QUOTE_STALE')
    const grown = await increaseHomeCapacityReservation(f.replica.reservationToken!, quote)
    expect(grown.reservationToken).toBe(f.replica.reservationToken)
    expect(grown.reservedBytes).toBe(f.replica.reservedBytes + 100n)
    expect((await increaseHomeCapacityReservation(f.replica.reservationToken!, { ...quote, peakBytes: '67117056' })).reservedBytes).toBe(grown.reservedBytes)
  })
  it('数据库拒绝缺失报告、缺失预留序号和没有真实绑定的 READY', async () => {
    await node()
    const f = await first(await problem())
    await expect(prisma.judgeNode.update({ where: { judgeId: 'a' }, data: { reportedTotalBytes: null } })).rejects.toThrow()
    await expect(prisma.problemTestSetReplica.update({ where: { id: f.replica.id }, data: { reservationReportSeq: null } })).rejects.toThrow()
    await expect(prisma.problemTestSetReplica.update({ where: { id: f.replica.id }, data: { status: 'READY' } })).rejects.toThrow()
    expect((await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: f.replica.id } })).reservationState).toBe('HELD')
  })
  it('新会话建立后，旧会话的近期容量报告也不能继续分配', async () => {
    await node()
    await prisma.judgeNode.update({ where: { judgeId: 'a' }, data: { connectionId: 'new-session', processBootId: 'new-boot' } })
    const dataset = await manifest(await problem())
    expect(await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'api' }))
      .toMatchObject({ kind: 'blocked', reason: 'NO_PLACEMENT_CAPACITY' })
    await acceptHomeCapacityReport('a', 'new-session', report('a', 2, { connectionId: 'new-session', processBootId: 'new-boot' }))
    expect((await planSingleHomeDataset({ manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'api' })).kind).toBe('planned')
  })
  it('H-04 两个独立 API 服务进程争抢同一 Judge 身份，仅一个注册成功', async () => {
    const judgeId = 'cas-' + crypto.randomUUID(), children: ChildProcess[] = []
    const start = () => new Promise<{ port: number; pid: number }>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', path.resolve(__dirname, 'fixtures/single-home-registration-server.ts'), judgeId],
        { cwd: path.resolve(__dirname, '..'), env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] })
      children.push(child)
      let output = '', errors = ''
      const timeout = setTimeout(() => { child.kill(); reject(new Error('注册测试服务启动超时：' + errors)) }, 15_000)
      child.stdout!.on('data', chunk => {
        output += chunk.toString()
        const line = output.split('\n').find(item => item.startsWith('{"port":'))
        if (line) { clearTimeout(timeout); resolve(JSON.parse(line)) }
      })
      child.stderr!.on('data', chunk => { errors = (errors + chunk.toString()).slice(-4000) })
      child.once('error', error => { clearTimeout(timeout); reject(error) })
      child.once('exit', code => { clearTimeout(timeout); if (!output.includes('{"port":')) reject(new Error('注册测试服务退出：' + code + ':' + errors)) })
    })
    try {
      const [a, b] = await Promise.all([start(), start()])
      expect(a.pid).not.toBe(b.pid)
      const responses = await Promise.all([a, b].map(item => fetch('http://127.0.0.1:' + item.port + '/register', { method: 'POST' })))
      expect(responses.map(response => response.status).sort()).toEqual([200, 409])
      expect(await prisma.judgeNode.count({ where: { judgeId, connected: true } })).toBe(1)
      const winner = await responses.find(response => response.status === 200)!.json() as { connectionId: string; processBootId: string }
      expect(await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId } })).toMatchObject(winner)
    } finally {
      await Promise.all(children.map(child => new Promise<void>(resolve => {
        if (child.exitCode !== null) { resolve(); return }
        child.once('exit', () => resolve())
        child.kill('SIGTERM')
      })))
    }
  })
})

describe('受控逐题导入（真实隔离PG）', () => {
  async function preparation() {
    await node('import-a')
    const p = await problem(), dataset = await manifest(p)
    await prisma.problemTestSetSlot.create({ data: { problemId: p, slot: dataset.slot, mode: 'acm', source: 'test',
      judgeConfig: '{}', judgeConfigHash: dataset.judgeConfigHash, graphHash: dataset.graphHash,
      datasetManifestHash: dataset.manifestHash, materializedPath: 'isolated-not-read' } })
    return { p, dataset, input: { manifests: [dataset], targetManifestHash: dataset.manifestHash,
      assignedBy: 'test-admin', importApproval: { judgeId: 'import-a', reason: '隔离逐题导入',
        connectionId: 'session-import-a', processBootId: 'boot-import-a', dataVolumeId: 'volume-import-a',
        verifiedAt: Date.now(), manifestHashes: [dataset.manifestHash] } } }
  }
  it('固定已核验节点、审计和幂等复用，拒绝普通actor', async () => {
    const { p, input } = await preparation()
    await expect(planSingleHomeDataset({ ...input, assignedBy: p })).rejects.toThrow('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
    await node('other-node')
    const planned = await planSingleHomeDataset(input)
    expect(planned.kind).toBe('planned')
    expect(planned.kind === 'planned' && planned.home.judgeId).toBe('import-a')
    expect(await planSingleHomeDataset(input)).toMatchObject({ reused: true })
    expect(await prisma.platformAuditLog.count({ where: { action: 'JUDGE_HOME_BOOTSTRAP' } })).toBe(1)
  })
  it('旧会话、过期库存、缺失或变化槽身份不得导入', async () => {
    const { p, input } = await preparation()
    await expect(planSingleHomeDataset({ ...input, importApproval: { ...input.importApproval,
      connectionId: 'stale' } })).rejects.toThrow('HOME_IMPORT_INVENTORY_REQUIRED')
    await expect(planSingleHomeDataset({ ...input, importApproval: { ...input.importApproval,
      verifiedAt: Date.now() - 31_000 } })).rejects.toThrow('HOME_IMPORT_INVENTORY_REQUIRED')
    await expect(planSingleHomeDataset({ ...input, importApproval: { ...input.importApproval,
      manifestHashes: ['f'.repeat(64)] } })).rejects.toThrow('HOME_IMPORT_SOURCE_CHANGED')
    await prisma.problemTestSetSlot.update({ where: { problemId_slot: { problemId: p, slot: 'STABLE' } },
      data: { graphHash: 'e'.repeat(64) } })
    await expect(planSingleHomeDataset(input)).rejects.toThrow('HOME_IMPORT_SOURCE_CHANGED')
    expect(await prisma.problemJudgeHome.count()).toBe(0)
  })
  it('上一题HELD未结算阻止下一题；本题幂等重试不再预留', async () => {
    await node('import-a')
    const previous = await first(await problem())
    const p = await problem(), dataset = await manifest(p)
    await prisma.problemTestSetSlot.create({ data: { problemId: p, slot: 'STABLE', mode: 'acm', source: 'test',
      judgeConfig: '{}', judgeConfigHash: dataset.judgeConfigHash, graphHash: dataset.graphHash,
      datasetManifestHash: dataset.manifestHash, materializedPath: 'isolated-not-read' } })
    const input = { manifests: [dataset], targetManifestHash: dataset.manifestHash, assignedBy: 'test-admin',
      importApproval: { judgeId: 'import-a', reason: '逐题串行', connectionId: 'session-import-a',
        processBootId: 'boot-import-a', dataVolumeId: 'volume-import-a', verifiedAt: Date.now(),
        manifestHashes: [dataset.manifestHash] } }
    await expect(planSingleHomeDataset(input)).rejects.toThrow('HOME_IMPORT_PREVIOUS_SYNC_PENDING')
    expect(await prisma.problemJudgeHome.count({ where: { problemId: p } })).toBe(0)
    await settleHomeCapacityReservation('import-a', 'session-import-a', {
      reservationToken: previous.replica.reservationToken, operationId: 'sync:' + previous.replica.reservationToken,
      disposition: 'completed', writesStopped: true, temporaryFilesAccounted: true, report: report('import-a', 2),
    })
    expect((await planSingleHomeDataset(input)).kind).toBe('planned')
  })
})

describe('当前认证库存导入门禁（真实隔离PG）', () => {
  it('完整空库存可以显式认领一题；不完整新库存立即撤回许可，不接受客户端伪造证明', async () => {
    await node('inventory-import')
    await prisma.judgeNode.update({ where: { judgeId: 'inventory-import' }, data: { connected: false } })
    const connectionId = await registerReplicaNode({ judgeId: 'inventory-import', processBootId: 'boot-inventory-import',
      judgeVersion: '1.2.0', protocolVersion: 3, languages: ['cpp17'],
      capabilities: [...JUDGE_CAPABILITIES, 'dataset_replication_v1', 'single_home_capacity_v1', 'dataset_references_v1'] }, () => {})
    const p = await problem(), dataset = await manifest(p)
    await prisma.problemTestSetSlot.create({ data: { problemId: p, slot: 'STABLE', mode: 'acm', source: 'test',
      judgeConfig: '{}', judgeConfigHash: dataset.judgeConfigHash, graphHash: dataset.graphHash,
      datasetManifestHash: dataset.manifestHash, materializedPath: 'isolated-not-read' } })
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'home-import-test-'))
    const previous = process.env.TESTDATA_DIR
    process.env.TESTDATA_DIR = root
    try {
      await persistDatasetManifest(dataset)
      await acceptHomeCapacityReport('inventory-import', connectionId, report('inventory-import', 1, { connectionId }))
      const input = { judgeId: 'inventory-import', problemId: p, actorUserId: 'test-admin',
        reason: '完整认证库存核验后导入', manifestHashes: [dataset.manifestHash],
        confirmation: { confirmed: true as const, judgeId: 'inventory-import', problemId: p,
          action: 'BOOTSTRAP_CURRENT_HOME' as const } }
      await expect(bootstrapCurrentProblemHome(input)).rejects.toThrow('HOME_IMPORT_INVENTORY_REQUIRED')
      await reconcileReplicaInventory('inventory-import', connectionId, {
        complete: true, replicas: [], references: { connectionId, processBootId: 'boot-inventory-import',
          dataVolumeId: 'volume-inventory-import', taskPins: [] },
      })
      expect(await bootstrapCurrentProblemHome(input)).toMatchObject({
        kind: 'planned', judgeId: 'inventory-import', completed: false,
      })
      const replica = await prisma.problemTestSetReplica.findFirstOrThrow({ where: { problemId: p } })
      await settleHomeCapacityReservation('inventory-import', connectionId, {
        reservationToken: replica.reservationToken, operationId: 'sync:' + replica.reservationToken,
        disposition: 'completed', writesStopped: true, temporaryFilesAccounted: true,
        report: report('inventory-import', 2, { connectionId }),
      })
      const ready = { replicaId: replica.id, problemId: p, slot: dataset.slot, manifestHash: dataset.manifestHash,
        status: 'ready' as const, verifiedObjectCount: dataset.objectCount, transferredBytes: dataset.totalBytes }
      await acceptReplicaStatus('inventory-import', connectionId, { ...ready, home: {
        homeJudgeId: 'inventory-import', homeEpoch: '1', connectionId,
        processBootId: 'boot-inventory-import', dataVolumeId: 'volume-inventory-import',
      } })
      // observe 中的 Home 缓存也必须按原会话刷新，库存条目不能补造 Home 身份。
      await reconcileReplicaInventory('inventory-import', connectionId, {
        complete: true, replicas: [ready], references: { connectionId, processBootId: 'boot-inventory-import',
          dataVolumeId: 'volume-inventory-import', taskPins: [] },
      })
      expect(await bootstrapCurrentProblemHome(input)).toMatchObject({ reused: true })
      await expect(reconcileReplicaInventory('inventory-import', connectionId, { complete: false, replicas: [] }))
        .rejects.toThrow('REPLICA_INVENTORY_INVALID')
      await expect(bootstrapCurrentProblemHome(input)).rejects.toThrow('HOME_IMPORT_INVENTORY_REQUIRED')
      expect(await prisma.problemJudgeHome.count()).toBe(1)
      expect(await prisma.platformAuditLog.count({ where: { action: 'JUDGE_HOME_BOOTSTRAP' } })).toBe(1)
    } finally {
      await disconnectReplicaNode('inventory-import', connectionId)
      if (previous === undefined) delete process.env.TESTDATA_DIR
      else process.env.TESTDATA_DIR = previous
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})


describe('已完成副本的重连重证（隔离 PG）', () => {
  it('保留原 token 与 Home，显式计划后才绑定新会话 READY', async () => {
    const previousMode = process.env.JUDGE_HOME_MODE
    process.env.JUDGE_HOME_MODE = 'strict'
    let currentConnection: string | null = null
    const judgeId = 'reverify-home'
    const processBootId = crypto.randomUUID()
    const volumeId = 'volume-reverify-home'
    const capabilities = [...JUDGE_CAPABILITIES, 'dataset_replication_v1', 'single_home_capacity_v1',
      'dataset_references_v1', 'task_progress_v1']
    const register = (send: (message: unknown) => void) => registerReplicaNode({
      judgeId, processBootId, judgeVersion: '1.2.0', protocolVersion: 3, languages: ['cpp17'], capabilities,
    }, send)
    try {
      await node(judgeId)
      await prisma.judgeNode.update({ where: { judgeId }, data: { connected: false } })
      currentConnection = await register(() => {})
      await acceptHomeCapacityReport(judgeId, currentConnection, report(judgeId, 2, { connectionId: currentConnection, processBootId }))
      const p = await problem(), planned = await first(p)
      await settleHomeCapacityReservation(judgeId, currentConnection, {
        reservationToken: planned.replica.reservationToken, operationId: 'sync:' + planned.replica.reservationToken,
        disposition: 'completed', writesStopped: true, temporaryFilesAccounted: true,
        report: report(judgeId, 3, { connectionId: currentConnection, processBootId }),
      })
      const ready = { replicaId: planned.replica.id, problemId: p, slot: 'STABLE' as const,
        manifestHash: planned.dataset.manifestHash, status: 'ready' as const,
        verifiedObjectCount: planned.dataset.objectCount, transferredBytes: planned.dataset.totalBytes }
      await acceptReplicaStatus(judgeId, currentConnection, { ...ready, home: {
        homeJudgeId: judgeId, homeEpoch: '1', connectionId: currentConnection, processBootId, dataVolumeId: volumeId,
      } })
      const oldConnection = currentConnection
      await disconnectReplicaNode(judgeId, oldConnection)
      const sent: unknown[] = []
      currentConnection = await register(message => sent.push(message))
      await acceptHomeCapacityReport(judgeId, currentConnection, report(judgeId, 4, { connectionId: currentConnection, processBootId }))
      const stale = await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: planned.replica.id } })
      expect(stale.readyConnectionId).toBe(oldConnection)
      await dispatchHomeDataset(planned.dataset)
      expect(sent).toContainEqual(expect.objectContaining({ type: 'dataset_sync_plan', payload: expect.objectContaining({
        replicaId: planned.replica.id, reservationToken: planned.replica.reservationToken,
        home: expect.objectContaining({ connectionId: currentConnection, homeEpoch: '1', dataVolumeId: volumeId }),
      }) }))
      await acceptReplicaStatus(judgeId, currentConnection, { ...ready, home: {
        homeJudgeId: judgeId, homeEpoch: '1', connectionId: currentConnection, processBootId, dataVolumeId: volumeId,
      } })
      const rebound = await prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id: planned.replica.id } })
      expect(rebound.readyConnectionId).toBe(currentConnection)
      expect(rebound.reservationToken).toBe(planned.replica.reservationToken)
      expect(rebound.reservationState).toBe('RELEASED')
    } finally {
      if (currentConnection) await disconnectReplicaNode(judgeId, currentConnection)
      if (previousMode === undefined) delete process.env.JUDGE_HOME_MODE
      else process.env.JUDGE_HOME_MODE = previousMode
    }
  })
})
