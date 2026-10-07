import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, beforeEach, afterEach, afterAll, describe, expect, it } from 'vitest'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import {
  acquireTestSetReader, releaseTestSetReader, ingestTestdataObject, replaceTestSetSlot,
  processTestSetWriters, TestSetSlotBusyError, type TestSetSlotSpec,
} from '../src/modules/problem/problem.testset-slot.service'
import {
  registerReplicaNode, disconnectReplicaNode, acceptReplicaStatus,
  reconcileReplicaInventory, heartbeatReplicaNode,
} from '../src/modules/judge/application/judge-data-replica.service'
import { createQueuedSubmissionWithRun, claimNextQueuedSubmission } from '../src/modules/judge/application/judge-run.service'

const databaseName = 'oi_replica_v2_tests_20261008'
const migrationName = '20261008183000_judge_dataset_replicas'
const rehearsalHistorySha256 = '3bbdf1b6f14e5f7f3444f02f30ef26978c21134ea094360ad78199b8e6d2b37e'
const testdataRoot = process.env.REPLICA_WRITER_TEST_ROOT || ''
const url = new URL(process.env.DATABASE_URL || 'postgresql://invalid')
if (url.pathname !== '/' + databaseName || url.searchParams.get('schema') !== 'e2e' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    path.dirname(testdataRoot) !== os.tmpdir() || !path.basename(testdataRoot).startsWith('oi-replica-v2-writer-') ||
    process.env.TESTDATA_DIR !== testdataRoot) {
  throw new Error('必须使用独立 vitest.replica-writer.integration.config.ts 和显式隔离测试库')
}
let tables = ''
let migrationsVerified = false
const sessions: Array<{ judgeId: string; connectionId: string }> = []

async function assertIsolation() {
  const [scope] = await prisma.$queryRawUnsafe<Array<{ database: string; schema: string }>>(
    'SELECT current_database() AS database, current_schema() AS schema')
  if (scope.database !== databaseName || scope.schema !== 'e2e') throw new Error('数据库作用域错误，禁止清理或写入')
}
beforeAll(async () => {
  await assertIsolation()
  const migrations = await prisma.$queryRawUnsafe<Array<{ migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null }>>(
    'SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations"')
  const failed = migrations.filter(row => !row.finished_at && !row.rolled_back_at)
  if (failed.length || !migrations.some(row => row.migration_name === migrationName && row.finished_at)) {
    throw new Error('官方 baseline bootstrap + 追加迁移尚未完成；失败迁移：' + failed.map(row => row.migration_name).join(','))
  }
  const prismaRoot = path.resolve(__dirname, '../prisma')
  const pointer = JSON.parse(await fs.readFile(path.join(prismaRoot, 'baselines/current.json'), 'utf8'))
  const manifest = JSON.parse(await fs.readFile(path.join(prismaRoot, 'baselines', pointer.epoch, 'manifest.json'), 'utf8')) as {
    migrationCount: number; migrations: Array<{ name: string; checksum: string }>; snapshotSha256: string;
  }
  const sha256 = (source: string) => crypto.createHash('sha256').update(source.replace(/\r\n?/g, '\n')).digest('hex')
  const snapshot = await fs.readFile(path.join(prismaRoot, 'baselines', pointer.epoch, 'schema.sql'), 'utf8')
  expect(sha256(snapshot)).toBe(manifest.snapshotSha256)
  expect(manifest.migrations).toHaveLength(manifest.migrationCount)
  const applied = new Map(migrations.filter(row => row.finished_at && !row.rolled_back_at).map(row => [row.migration_name, row]))
  // 可信演练快照保留生产既有 checksum，不重写为当前仓库历史文件的 checksum。
  const history = migrations.map(row => [row.migration_name, row.checksum, !!row.finished_at, !!row.rolled_back_at])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  expect(sha256(JSON.stringify(history))).toBe(rehearsalHistorySha256)
  expect(migrations.filter(row => row.finished_at && !row.rolled_back_at)).toHaveLength(applied.size)
  for (const baseline of manifest.migrations) expect(applied.has(baseline.name)).toBe(true)
  const directories = await fs.readdir(path.join(prismaRoot, 'migrations'), { withFileTypes: true })
  let repositoryMigrationCount = 0
  for (const directory of directories.filter(entry => entry.isDirectory())) {
    const sql = await fs.readFile(path.join(prismaRoot, 'migrations', directory.name, 'migration.sql'), 'utf8')
    expect(applied.has(directory.name)).toBe(true)
    expect(applied.get(directory.name)?.checksum).toMatch(/^[a-f0-9]{64}$/)
    if (directory.name === migrationName) expect(applied.get(directory.name)?.checksum).toBe(sha256(sql))
    repositoryMigrationCount += 1
  }
  expect(applied.size).toBe(repositoryMigrationCount)
  const names = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations' ORDER BY tablename")
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
  if (!tables) throw new Error('测试 schema 为空，禁止把未执行迁移视为测试通过')
  migrationsVerified = true
})
beforeEach(async () => {
  if (!migrationsVerified) throw new Error('测试迁移未验证')
  await assertIsolation()
  await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
  process.env.JUDGE_DATA_MODE = 'replicated'
})
afterEach(async () => {
  if (!migrationsVerified) return
  for (const session of sessions.splice(0)) await disconnectReplicaNode(session.judgeId, session.connectionId)
})
afterAll(async () => {
  await prisma.$disconnect()
  // 只删除本套件新建的临时数据，不删除数据库或演练备份。
  await fs.rm(testdataRoot, { recursive: true, force: true })
})

async function register(judgeId = 'writer-node-' + crypto.randomUUID()) {
  const messages: unknown[] = []
  const connectionId = await registerReplicaNode({
    judgeId, judgeVersion: '2.0.0', protocolVersion: 2,
    capabilities: [...JUDGE_CAPABILITIES, 'dataset_replication_v1'], languages: ['cpp17'],
  }, message => messages.push(message))
  if (!connectionId) throw new Error('副本节点未注册')
  sessions.push({ judgeId, connectionId })
  return { judgeId, connectionId, messages }
}
async function fixture() {
  const userId = crypto.randomUUID(), problemId = crypto.randomUUID()
  await prisma.user.create({ data: { id: userId, username: 'replica-' + userId, passwordHash: 'fixture', role: 'user', status: 'active' } })
  const config = 'mode: acm\nchecker_type: default\n'
  await prisma.problem.create({ data: {
    id: problemId, platform: 'carits', problemId, title: '副本 Writer 隔离夹具',
    ownerId: userId, ownerType: 'user', visibility: 'private', status: 'published', judgeConfig: config,
  } })
  const input = await ingestTestdataObject(problemId, Buffer.from('1 2\n'))
  const output = await ingestTestdataObject(problemId, Buffer.from('3\n'))
  const initialSpec: TestSetSlotSpec = { mode: 'acm', cases: [{
    inputName: '1.in', outputName: '1.out', inputObjectId: input.id, outputObjectId: output.id, source: 'official', time: '1s',
  }] }
  // 仅初始化这个测试进程的旧槽，不修改正式环境配置。
  process.env.JUDGE_DATA_MODE = 'legacy_local'
  try {
    expect((await replaceTestSetSlot({ problemId, slot: 'STABLE', source: 'initial', baseConfigText: config, spec: initialSpec })).status).toBe('SUCCEEDED')
  } finally { process.env.JUDGE_DATA_MODE = 'replicated' }
  const oldSlot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })
  const replacement = await ingestTestdataObject(problemId, Buffer.from('4\n'))
  const nextSpec: TestSetSlotSpec = { mode: 'acm', cases: [{ ...initialSpec.cases![0], outputObjectId: replacement.id, time: '2s' }] }
  const node = await register()
  const slot = () => prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })
  const reader = () => acquireTestSetReader({ problemId, slot: 'STABLE', ownerType: 'JUDGE_RUN', ownerId: crypto.randomUUID() })
  const start = () => replaceTestSetSlot({
    problemId, slot: 'STABLE', source: 'admin_edit', sourceId: crypto.randomUUID(),
    baseConfigText: oldSlot.judgeConfig, spec: nextSpec, expectedFencingToken: oldSlot.fencingToken,
  })
  return { userId, problemId, node, oldSlot, slot, reader, start, directory: path.join(testdataRoot, problemId, oldSlot.materializedPath) }
}
async function planned(writerId: string, judgeId: string) {
  return prisma.problemTestSetReplica.findFirstOrThrow({ where: { writerId, judgeId } })
}
async function reportReady(node: Awaited<ReturnType<typeof register>>, replica: Awaited<ReturnType<typeof planned>>) {
  return acceptReplicaStatus(node.judgeId, node.connectionId, {
    replicaId: replica.id, problemId: replica.problemId, slot: replica.slot, manifestHash: replica.manifestHash,
    status: 'ready', transferredBytes: 0, verifiedObjectCount: replica.expectedObjectCount,
  })
}
const writerState = (id: string) => prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id } })
const replicaState = (id: string) => prisma.problemTestSetReplica.findUniqueOrThrow({ where: { id } })

describe('真实隔离 PostgreSQL 的副本 Writer 与任务领取', () => {
  it('REPLICATING 时旧 Reader 继续获得原槽；READY 前不会改槽或本地内容', async () => {
    const f = await fixture(), first = await f.reader(), writer = await f.start()
    expect(writer.status).toBe('REPLICATING')
    const replica = await planned(writer.id, f.node.judgeId)
    expect(replica.status).toBe('PLANNED')
    for (const status of ['SYNCING', 'VERIFYING', 'FAILED'] as const) {
      await prisma.problemTestSetReplica.update({ where: { id: replica.id }, data: { status, heartbeatAt: new Date() } })
      await processTestSetWriters({ problemId: f.problemId, slot: 'STABLE' })
      const during = await f.reader()
      expect(during.slot).toMatchObject({ fencingToken: f.oldSlot.fencingToken, datasetManifestHash: f.oldSlot.datasetManifestHash })
      expect(await f.slot()).toMatchObject({ writerGateClosed: false, graphHash: f.oldSlot.graphHash })
      expect(await fs.readFile(path.join(f.directory, '1.out'), 'utf8')).toBe('3\n')
      await releaseTestSetReader(during.reader.id)
    }
    expect((await writerState(writer.id)).status).toBe('REPLICATING')
    await releaseTestSetReader(first.reader.id)
    expect((await f.slot()).fencingToken).toBe(f.oldSlot.fencingToken)
  })
  it('READY 只关闭 gate；两个旧 Reader 全部释放之后才 apply', async () => {
    const f = await fixture(), first = await f.reader(), writer = await f.start(), second = await f.reader()
    await reportReady(f.node, await planned(writer.id, f.node.judgeId))
    await processTestSetWriters({ problemId: f.problemId, slot: 'STABLE' })
    expect((await writerState(writer.id)).status).toBe('DRAINING')
    expect(await f.slot()).toMatchObject({ writerGateClosed: true, activeReaderCount: 2, fencingToken: f.oldSlot.fencingToken })
    await expect(f.reader()).rejects.toBeInstanceOf(TestSetSlotBusyError)
    await releaseTestSetReader(first.reader.id)
    expect((await f.slot()).activeReaderCount).toBe(1)
    expect((await writerState(writer.id)).status).toBe('DRAINING')
    expect(await fs.readFile(path.join(f.directory, '1.out'), 'utf8')).toBe('3\n')
    await releaseTestSetReader(second.reader.id)
    const final = await f.slot()
    expect(final).toMatchObject({ writerGateClosed: false, activeReaderCount: 0, fencingToken: f.oldSlot.fencingToken + 1, datasetManifestHash: writer.datasetManifestHash })
    expect((await writerState(writer.id)).status).toBe('SUCCEEDED')
    expect(await fs.readFile(path.join(testdataRoot, f.problemId, final.materializedPath, '1.out'), 'utf8')).toBe('4\n')
    const current = await f.reader()
    expect(current.slot.datasetManifestHash).toBe(writer.datasetManifestHash)
    await releaseTestSetReader(current.reader.id)
  })
  it('复制期间 fence 冲突将 Writer FAILED、Replica STALE，迟到 READY 不得覆盖槽', async () => {
    const f = await fixture(), writer = await f.start(), replica = await planned(writer.id, f.node.judgeId)
    const fenced = await prisma.problemTestSetSlot.update({
      where: { problemId_slot: { problemId: f.problemId, slot: 'STABLE' } },
      data: { fencingToken: { increment: 1 }, graphHash: 'concurrent-fence-owner' },
    })
    await reportReady(f.node, replica)
    await processTestSetWriters({ problemId: f.problemId, slot: 'STABLE' })
    expect(await writerState(writer.id)).toMatchObject({ status: 'FAILED', errorCode: 'TEST_SET_SLOT_FENCE_CONFLICT' })
    expect((await replicaState(replica.id)).status).toBe('STALE')
    await reportReady(f.node, replica)
    expect((await replicaState(replica.id)).status).toBe('STALE')
    expect(await f.slot()).toMatchObject({ fencingToken: fenced.fencingToken, graphHash: fenced.graphHash, datasetManifestHash: f.oldSlot.datasetManifestHash, writerGateClosed: false })
    expect(await fs.readFile(path.join(f.directory, '1.out'), 'utf8')).toBe('3\n')
  })
  it('非 READY、过期心跳和错误节点不 claim；READY claim 复用原 attempt', async () => {
    const f = await fixture()
    const submission = await createQueuedSubmissionWithRun({
      userId: f.userId, oj: 'carits', problemId: f.problemId, problemInternalId: f.problemId,
      language: 'cpp17', code: 'int main(){}', codeLength: 12, submitMethod: 'local', submitScope: 'problem',
    })
    const run = await prisma.judgeRun.findUniqueOrThrow({ where: { id: submission.currentJudgeRunId! } })
    const replica = await prisma.problemTestSetReplica.create({ data: {
      judgeId: f.node.judgeId, problemId: f.problemId, slot: 'STABLE', manifestHash: f.oldSlot.datasetManifestHash!,
      graphHash: f.oldSlot.graphHash, expectedObjectCount: f.oldSlot.datasetObjectCount!, expectedBytes: f.oldSlot.datasetTotalBytes!,
    } })
    const attempts = await prisma.judgeAttempt.findMany({ where: { judgeRunId: run.id } })
    expect(attempts).toHaveLength(1)
    for (const status of ['PLANNED', 'SYNCING', 'VERIFYING', 'FAILED', 'CORRUPTED', 'STALE', 'CANCELLED'] as const) {
      await prisma.problemTestSetReplica.update({ where: { id: replica.id }, data: { status, heartbeatAt: new Date() } })
      expect(await claimNextQueuedSubmission(f.node.judgeId)).toBeNull()
      expect(await prisma.judgeAttempt.count({ where: { judgeRunId: run.id } })).toBe(1)
      expect((await prisma.judgeAttempt.findUniqueOrThrow({ where: { id: attempts[0].id } })).state).toBe('QUEUED')
    }
    await prisma.problemTestSetReplica.update({ where: { id: replica.id }, data: { status: 'READY', heartbeatAt: new Date(0) } })
    expect(await claimNextQueuedSubmission(f.node.judgeId)).toBeNull()
    await prisma.problemTestSetReplica.update({ where: { id: replica.id }, data: { heartbeatAt: new Date() } })
    await prisma.judgeNode.update({ where: { judgeId: f.node.judgeId }, data: { lastSeenAt: new Date(0) } })
    expect(await claimNextQueuedSubmission(f.node.judgeId)).toBeNull()
    await heartbeatReplicaNode(f.node.judgeId, f.node.connectionId)
    const other = await register()
    expect(await claimNextQueuedSubmission(other.judgeId)).toBeNull()
    const claimed = await claimNextQueuedSubmission(f.node.judgeId)
    expect(claimed).toMatchObject({ submissionId: submission.id, judgeRunId: run.id, judgeAttemptId: attempts[0].id, testSetManifestHash: f.oldSlot.datasetManifestHash })
    expect(await prisma.judgeAttempt.count({ where: { judgeRunId: run.id } })).toBe(1)
    expect(await prisma.judgeAttempt.findUniqueOrThrow({ where: { id: attempts[0].id } })).toMatchObject({ state: 'RUNNING', judgeId: f.node.judgeId })
    expect(await claimNextQueuedSubmission(f.node.judgeId)).toBeNull()
    expect(await prisma.judgeAttempt.count({ where: { judgeRunId: run.id } })).toBe(1)
  })
  it('注册会话限制状态所有权，并拒绝重复活动 judgeId', async () => {
    const f = await fixture(), writer = await f.start(), replica = await planned(writer.id, f.node.judgeId), other = await register()
    await expect(register(f.node.judgeId)).rejects.toThrow('JUDGE_ID_ALREADY_CONNECTED')
    await expect(acceptReplicaStatus(other.judgeId, other.connectionId, {
      replicaId: replica.id, manifestHash: replica.manifestHash, status: 'ready', verifiedObjectCount: replica.expectedObjectCount,
    })).rejects.toThrow('REPLICA_NOT_OWNED')
    await expect(acceptReplicaStatus(f.node.judgeId, 'wrong-session', {
      replicaId: replica.id, manifestHash: replica.manifestHash, status: 'ready', verifiedObjectCount: replica.expectedObjectCount,
    })).rejects.toThrow('REPLICA_SESSION_STALE')
    await expect(acceptReplicaStatus(f.node.judgeId, f.node.connectionId, {
      replicaId: replica.id, manifestHash: replica.manifestHash, status: 'ready', verifiedObjectCount: replica.expectedObjectCount - 1,
    })).rejects.toThrow('REPLICA_READY_INCOMPLETE')
    expect((await replicaState(replica.id)).status).toBe('PLANNED')
  })
  it('重连库存可恢复 READY；旧会话和空库存不能保留过期调度资格', async () => {
    const f = await fixture(), writer = await f.start(), replica = await planned(writer.id, f.node.judgeId)
    await reportReady(f.node, replica)
    await disconnectReplicaNode(f.node.judgeId, f.node.connectionId)
    const current = await register(f.node.judgeId)
    await expect(reportReady(f.node, replica)).rejects.toThrow('REPLICA_SESSION_STALE')
    await reconcileReplicaInventory(current.judgeId, current.connectionId, { complete: true, replicas: [{
      replicaId: replica.id, problemId: f.problemId, slot: 'STABLE', manifestHash: replica.manifestHash,
      status: 'ready', verifiedObjectCount: replica.expectedObjectCount, transferredBytes: 0,
    }] })
    expect((await replicaState(replica.id)).status).toBe('READY')
    await reconcileReplicaInventory(current.judgeId, current.connectionId, { complete: true, replicas: [] })
    expect((await replicaState(replica.id)).status).toBe('PLANNED')
  })
})
