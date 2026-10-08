import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { JudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import {
  acquireTestSetReader, releaseTestSetReaderTx, ingestTestdataObject, replaceTestSetSlot,
  processTestSetWriters, recoverInterruptedTestSetWriters, type TestSetSlotSpec,
} from '../src/modules/problem/problem.testset-slot.service'

const databaseName = 'oi_manager_single_home_v3_test_20261008'
const root = process.env.WRITER_CRASH_TEST_ROOT || ''
const url = new URL(process.env.TEST_DATABASE_URL || 'postgresql://invalid')
if (!['postgresql:', 'postgres:'].includes(url.protocol)
  || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/' + databaseName
  || url.searchParams.get('schema') !== 'e2e' || process.env.DATABASE_URL !== url.toString()
  || path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('oi-v3-writer-crash-')
  || process.env.TESTDATA_DIR !== root || process.platform !== 'linux') {
  throw new Error('必须显式使用指定隔离PG/e2e和新建Linux临时目录')
}
const serverRoot = path.resolve(__dirname, '..')
let tables = ''
const workers = new Set<Worker>()
async function assertIsolation() {
  const [scope] = await prisma.$queryRawUnsafe<Array<{ database: string; schema: string }>>(
    'SELECT current_database() AS database, current_schema() AS schema')
  if (scope.database !== databaseName || scope.schema !== 'e2e') throw new Error('禁止写入非指定隔离库')
  if (await fs.realpath(root) !== root || !(await fs.lstat(root)).isDirectory())
    throw new Error('隔离目录身份不匹配')
}
async function clearFixtures() {
  await assertIsolation()
  if (!tables) throw new Error('禁止清理未核验schema')
  // 整个指定隔离schema串行占用；保留迁移表，不禁用生产约束或伪造预留结算。
  await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
}
beforeAll(async () => {
  await assertIsolation()
  const migrations = await prisma.$queryRawUnsafe<Array<{
    migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null
  }>>('SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations"')
  expect(migrations.filter(row => !row.finished_at && !row.rolled_back_at)).toEqual([])
  // 使用真实正式迁移历史，不用db push或手工建模型替代Writer身份迁移。
  for (const name of [
    '20261009120000_judge_single_home_capacity',
    '20261009120500_judge_capacity_report_identity',
    '20261009121000_writer_apply_identity',
  ]) {
    const row = migrations.find(entry => entry.migration_name === name && entry.finished_at && !entry.rolled_back_at)
    expect(row, name).toBeDefined()
    const sql = await fs.readFile(path.join(serverRoot, 'prisma/migrations', name, 'migration.sql'))
    expect(row!.checksum).toBe(crypto.createHash('sha256').update(sql).digest('hex'))
  }
  const names = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations'")
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
  if (!tables) throw new Error('隔离迁移schema为空')
})
beforeEach(async () => {
  await clearFixtures()
  process.env.JUDGE_DATA_MODE = 'legacy_local'
  process.env.JUDGE_HOME_MODE = 'observe'
})
afterEach(async () => {
  for (const worker of [...workers]) await worker.kill()
})
afterAll(async () => {
  try { if (tables) await clearFixtures() }
  finally {
    await prisma.$disconnect()
    // 失败现场保留到日志核查；不自动回收目录，调用者核验后仅清理本轮临时目录。
    console.info('[writer-pg] isolated-root=' + root)
  }
})

type CrashPoint = 'before-marker' | 'after-marker' | 'after-backup' | 'after-install' | 'before-commit' | 'after-commit'
type WorkerMessage = { kind: 'checkpoint' | 'done' | 'error'; stage?: string; result?: { recovered: number; failed: number }; error?: string }
type Worker = {
  child: ChildProcess; checkpoint: Promise<WorkerMessage>; done: Promise<WorkerMessage>
  exit: Promise<{ code: number | null; signal: NodeJS.Signals | null }>; resume(): void; kill(): Promise<void>
}

// 仅给真实操作增加进程内停顿；所有rename、SQL和interactive transaction仍调用原实现。
const workerSource = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const { prisma } = require('./src/prisma.ts');
const service = require('./src/modules/problem/problem.testset-slot.service.ts');
const spec = JSON.parse(process.env.WRITER_CRASH_OPERATION);
async function checkpoint(stage) {
  process.send({ kind: 'checkpoint', stage });
  await new Promise(resolve => process.once('message', resolve));
}
(async () => {
  const url = new URL(process.env.DATABASE_URL);
  if (url.pathname !== '/oi_manager_single_home_v3_test_20261008'
    || url.searchParams.get('schema') !== 'e2e' || !['127.0.0.1', 'localhost'].includes(url.hostname))
    throw new Error('子进程隔离库错误');
  const [scope] = await prisma.$queryRawUnsafe('SELECT current_database() AS database, current_schema() AS schema');
  if (scope.database !== 'oi_manager_single_home_v3_test_20261008' || scope.schema !== 'e2e')
    throw new Error('子进程真实DB作用域错误');
  const root = process.env.WRITER_CRASH_TEST_ROOT;
  if (fs.realpathSync(root) !== root || path.dirname(root) !== require('node:os').tmpdir()
    || !path.basename(root).startsWith('oi-v3-writer-crash-') || process.env.TESTDATA_DIR !== root)
    throw new Error('子进程隔离目录错误');
  if (spec.mode === 'recover') {
    const result = await service.recoverInterruptedTestSetWriters();
    process.send({ kind: 'done', result });
  } else {
    const open = fs.promises.open.bind(fs.promises);
    fs.promises.open = async function(target, ...args) {
      if (spec.point === 'before-marker' && String(target).includes('.slot-apply.json.next-'))
        await checkpoint(spec.point);
      return open(target, ...args);
    };
    const rename = fs.promises.rename.bind(fs.promises);
    fs.promises.rename = async function(from, to) {
      if (spec.point === 'after-marker' && String(to).includes('.backup-' + spec.writerId + '.'))
        await checkpoint(spec.point);
      const result = await rename(from, to);
      if (spec.point === 'after-backup' && String(to).includes('.backup-' + spec.writerId + '.'))
        await checkpoint(spec.point);
      if (spec.point === 'after-install' && String(from).endsWith('/.slot-writers/' + spec.writerId))
        await checkpoint(spec.point);
      return result;
    };
    const transaction = prisma.$transaction.bind(prisma);
    prisma.$transaction = async function(action, options) {
      if (typeof action !== 'function') return transaction(action, options);
      const result = await transaction(async tx => {
        const value = await action(tx);
        if (spec.point === 'before-commit') {
          const row = await tx.problemTestSetWriter.findUnique({ where: { id: spec.writerId } });
          if (row?.status === 'SUCCEEDED') await checkpoint(spec.point);
        }
        return value;
      }, options);
      if (spec.point === 'after-commit') {
        const row = await prisma.problemTestSetWriter.findUnique({ where: { id: spec.writerId } });
        if (row?.status === 'SUCCEEDED') await checkpoint(spec.point);
      }
      return result;
    };
    await service.processTestSetWriters({ problemId: spec.problemId, slot: 'STABLE' });
    process.send({ kind: 'done' });
  }
})().catch(error => {
  process.send({ kind: 'error', error: String(error.message) });
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
  process.disconnect();
});
`

function worker(spec: { mode: 'apply'; problemId: string; writerId: string; point: CrashPoint } | { mode: 'recover' }): Worker {
  const child = spawn(process.execPath, ['--import', 'tsx', '-e', workerSource], {
    cwd: serverRoot, shell: false, env: { ...process.env, WRITER_CRASH_OPERATION: JSON.stringify(spec) },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const messages: WorkerMessage[] = []
  const listeners = new Set<() => void>()
  let exited = false
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => { exited = true; listeners.forEach(listener => listener()); resolve({ code, signal }) })
  })
  child.stdout?.on('data', value => console.info('[writer-child:' + child.pid + '] ' + String(value).trim()))
  child.stderr?.on('data', value => console.error('[writer-child:' + child.pid + '] ' + String(value).trim()))
  child.on('message', value => {
    const message = value as WorkerMessage
    messages.push(message)
    console.info('[writer-pg] pid=' + child.pid + ' ' + JSON.stringify(message))
    listeners.forEach(listener => listener())
  })
  const wait = (kind: WorkerMessage['kind']) => new Promise<WorkerMessage>((resolve, reject) => {
    const timer = setTimeout(() => { listeners.delete(check); reject(new Error('Writer子进程阶段超时：' + kind)) }, 15_000)
    const check = () => {
      const failure = messages.find(message => message.kind === 'error')
      const found = messages.find(message => message.kind === kind)
      if (failure || found || exited) {
        clearTimeout(timer); listeners.delete(check)
        if (found) resolve(found)
        else reject(new Error(failure?.error || 'Writer子进程未到达预期阶段：' + kind))
      }
    }
    listeners.add(check); check()
  })
  const instance: Worker = {
    child, exit,
    // recover进程没有checkpoint；按需等待，避免未使用的超时/rejection。
    get checkpoint() { return wait('checkpoint') },
    get done() { return wait('done') },
    resume() { child.send({ resume: true }) },
    async kill() {
      if (!exited) child.kill('SIGKILL')
      await exit
      workers.delete(instance)
    },
  }
  workers.add(instance)
  return instance
}
async function recoverInProcess() {
  const child = worker({ mode: 'recover' })
  const message = await child.done
  expect(await child.exit).toEqual({ code: 0, signal: null })
  workers.delete(child)
  return message.result!
}
const writerState = (id: string) => prisma.problemTestSetWriter.findUniqueOrThrow({ where: { id } })
async function fixture() {
  const userId = crypto.randomUUID(), problemId = crypto.randomUUID()
  await prisma.user.create({ data: { id: userId, username: 'crash-' + userId, passwordHash: 'test-only', role: 'user', status: 'active' } })
  const config = 'mode: acm\nchecker_type: default\n'
  await prisma.problem.create({ data: {
    id: problemId, platform: 'carits', problemId, title: 'Writer真实PG崩溃隔离夹具',
    ownerId: userId, ownerType: 'user', visibility: 'private', status: 'published', judgeConfig: config,
  } })
  const input = await ingestTestdataObject(problemId, Buffer.from('1 2\n'))
  const output = await ingestTestdataObject(problemId, Buffer.from('3\n'))
  const spec: TestSetSlotSpec = { mode: 'acm', cases: [{
    inputName: '1.in', outputName: '1.out', inputObjectId: input.id, outputObjectId: output.id, source: 'official', time: '1s',
  }] }
  expect((await replaceTestSetSlot({ problemId, slot: 'STABLE', source: 'initial', baseConfigText: config, spec })).status).toBe('SUCCEEDED')
  const slot = () => prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })
  const oldSlot = await slot()
  const oldProblem = await prisma.problem.findUniqueOrThrow({ where: { id: problemId } })
  const reader = await acquireTestSetReader({ problemId, slot: 'STABLE', ownerType: 'JUDGE_RUN', ownerId: crypto.randomUUID() })
  const replacement = await ingestTestdataObject(problemId, Buffer.from('4\n'))
  const pending = await replaceTestSetSlot({ problemId, slot: 'STABLE', source: 'admin_edit',
    sourceId: crypto.randomUUID(), baseConfigText: config, expectedFencingToken: oldSlot.fencingToken,
    spec: { mode: 'acm', cases: [{ ...spec.cases![0], outputObjectId: replacement.id, time: '2s' }] } })
  expect(pending.status).toBe('DRAINING')
  // 只释放真实Reader记录，不经release包装函数自动启动应用，崩溃子进程是唯一应用者。
  await prisma.$transaction(tx => releaseTestSetReaderTx(tx, reader.reader.id))
  await prisma.problemTestSetWriter.update({ where: { id: pending.id }, data: {
    startedAt: new Date(Date.now() - 8 * 3600_000), phaseStartedAt: new Date(Date.now() - 8 * 3600_000),
  } })
  return {
    problemId, id: pending.id, oldSlot, oldProblem, slot, pending,
    dataset: pending.datasetManifest as unknown as JudgeDatasetManifest,
    final: path.join(root, problemId, oldSlot.materializedPath),
    staging: path.join(root, problemId, pending.stagingPath!),
  }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function assertOld(f: Fixture) {
  expect(await f.slot()).toMatchObject({
    fencingToken: f.oldSlot.fencingToken, datasetManifestHash: f.oldSlot.datasetManifestHash, graphHash: f.oldSlot.graphHash,
  })
  expect((await prisma.problem.findUniqueOrThrow({ where: { id: f.problemId } })).testGraphRevision).toBe(f.oldProblem.testGraphRevision)
  expect(await fs.readFile(path.join(f.final, '1.out'), 'utf8')).toBe('3\n')
  expect(await fs.readFile(path.join(f.staging, '1.out'), 'utf8')).toBe('4\n')
}
async function assertNew(f: Fixture) {
  expect(await f.slot()).toMatchObject({
    fencingToken: f.oldSlot.fencingToken + 1, datasetManifestHash: f.pending.datasetManifestHash, writerGateClosed: false,
  })
  expect((await prisma.problem.findUniqueOrThrow({ where: { id: f.problemId } })).testGraphRevision).toBe(f.oldProblem.testGraphRevision + 1)
  expect(await fs.readFile(path.join(f.final, '1.in'), 'utf8')).toBe('1 2\n')
  expect(await fs.readFile(path.join(f.final, '1.out'), 'utf8')).toBe('4\n')
  expect(await prisma.problemTestSetSlotCase.count({ where: { problemId: f.problemId, slot: 'STABLE' } })).toBe(1)
}
async function crash(f: Fixture, point: CrashPoint) {
  const child = worker({ mode: 'apply', problemId: f.problemId, writerId: f.id, point })
  expect((await child.checkpoint).stage).toBe(point)
  const row = await writerState(f.id)
  expect(row.applyOperationId).toMatch(/^[a-f0-9-]{36}$/)
  const backup = f.final + '.backup-' + f.id + '.' + row.applyOperationId
  console.info('[writer-pg] crash=' + point + ' writer=' + f.id + ' op=' + row.applyOperationId + ' db=' + row.status)
  await child.kill()
  expect(await child.exit).toEqual({ code: null, signal: 'SIGKILL' })
  // 显式推进隔离夹具的租约，不等待120秒；仍用真实时钟、真实锁与实际PG恢复查询。
  if (point !== 'after-commit')
    await prisma.problemTestSetWriter.update({ where: { id: f.id }, data: { applyLeaseExpiresAt: new Date(0) } })
  return { row, backup }
}

describe('指定真实PG和Linux文件系统Writer崩溃恢复（非网络/跨机验收）', () => {
  it.each(['before-marker', 'after-marker', 'after-backup', 'after-install', 'before-commit', 'after-commit'] as const)(
    '独立进程SIGKILL：%s', async point => {
      const f = await fixture()
      const { row, backup } = await crash(f, point)
      if (point === 'before-commit') {
        // 子进程停在真实interactive transaction内；外部连接仍只能见旧槽和APPLYING。
        expect(row.status).toBe('APPLYING')
        expect((await f.slot()).fencingToken).toBe(f.oldSlot.fencingToken)
      }
      const result = await recoverInProcess()
      expect(result.failed).toBe(0)
      if (point === 'after-commit') {
        expect(result.recovered).toBe(0)
        expect(await writerState(f.id)).toMatchObject({ status: 'SUCCEEDED', applyOperationId: row.applyOperationId, applyLeaseExpiresAt: null })
        await assertNew(f)
      } else {
        expect(result.recovered).toBe(1)
        expect(await writerState(f.id)).toMatchObject({ status: 'QUEUED', applyOperationId: null, applyLeaseExpiresAt: null })
        await assertOld(f)
        await processTestSetWriters({ problemId: f.problemId, slot: 'STABLE' })
        expect(await writerState(f.id)).toMatchObject({ status: 'SUCCEEDED', applyLeaseExpiresAt: null })
        expect((await writerState(f.id)).applyOperationId).not.toBe(row.applyOperationId)
        await assertNew(f)
      }
      await expect(fs.stat(backup)).rejects.toMatchObject({ code: 'ENOENT' })
      await recoverInterruptedTestSetWriters()
      await processTestSetWriters({ problemId: f.problemId, slot: 'STABLE' })
      await assertNew(f)
    },
  )
  it('8小时排队不污染APPLYING时钟；有效租约及仍活着的flock均禁止接管', async () => {
    const f = await fixture(), started = Date.now()
    const child = worker({ mode: 'apply', problemId: f.problemId, writerId: f.id, point: 'before-marker' })
    await child.checkpoint
    const row = await writerState(f.id)
    expect(row.startedAt!.getTime()).toBeLessThan(started - 7 * 3600_000)
    expect(row.phaseStartedAt!.getTime()).toBeGreaterThanOrEqual(started)
    expect(row.applyLeaseExpiresAt!.getTime()).toBeGreaterThan(started + 100_000)
    expect(await recoverInterruptedTestSetWriters()).toEqual({ scanned: 0, recovered: 0, failed: 0 })
    await prisma.problemTestSetWriter.update({ where: { id: f.id }, data: { applyLeaseExpiresAt: new Date(0) } })
    expect(await recoverInProcess()).toMatchObject({ recovered: 0, failed: 0 })
    expect(await writerState(f.id)).toMatchObject({ status: 'APPLYING', applyOperationId: row.applyOperationId })
    await assertOld(f)
    await child.kill()
    expect((await recoverInProcess()).recovered).toBe(1)
    await assertOld(f)
  })
  it('两个独立恢复器竞争同一过期opID，仅一次补偿；重应用仅一次revision/fence增量', async () => {
    const f = await fixture()
    await crash(f, 'after-install')
    const first = worker({ mode: 'recover' }), second = worker({ mode: 'recover' })
    const results = await Promise.all([first.done, second.done])
    expect((await first.exit).code).toBe(0); expect((await second.exit).code).toBe(0)
    workers.delete(first); workers.delete(second)
    expect(results.reduce((sum, value) => sum + value.result!.recovered, 0)).toBe(1)
    expect(results.reduce((sum, value) => sum + value.result!.failed, 0)).toBe(0)
    await assertOld(f)
    await processTestSetWriters({ problemId: f.problemId })
    await assertNew(f)
  })
  it('真实READY节点在安装后/DB切换前掉线，补偿回旧槽并重新等待复制', async () => {
    const f = await fixture(), judgeId = 'crash-ready-' + crypto.randomUUID(), now = new Date()
    await prisma.judgeNode.create({ data: {
      judgeId, enabled: true, connected: true, connectionId: crypto.randomUUID(),
      protocolVersion: 3, capabilities: ['dataset_replication_v1'], lastSeenAt: now,
    } })
    await prisma.problemTestSetReplica.create({ data: {
      judgeId, problemId: f.problemId, slot: 'STABLE', writerId: f.id,
      manifestHash: f.dataset.manifestHash, graphHash: f.dataset.graphHash,
      expectedObjectCount: f.dataset.objectCount, expectedBytes: BigInt(f.dataset.totalBytes),
      verifiedObjectCount: f.dataset.objectCount, status: 'READY', readyAt: now, heartbeatAt: now,
    } })
    process.env.JUDGE_DATA_MODE = 'replicated'
    const child = worker({ mode: 'apply', problemId: f.problemId, writerId: f.id, point: 'after-install' })
    await child.checkpoint
    await prisma.judgeNode.update({ where: { judgeId }, data: { connected: false } })
    child.resume()
    await child.done
    expect((await child.exit).code).toBe(0)
    workers.delete(child)
    expect(await writerState(f.id)).toMatchObject({ status: 'REPLICATING', applyOperationId: null, errorCode: 'WAITING_FOR_DATA_REPLICA' })
    expect((await f.slot()).writerGateClosed).toBe(false)
    await assertOld(f)
    // 此用例为observe模式READY丢失补偿；不冒充strict Home/session/卷端到端验收。
  })
  it('旧APPLYING无opID保持未知现场/gate，不由默认phase时间伪造停止证据', async () => {
    const f = await fixture()
    await prisma.problemTestSetWriter.update({ where: { id: f.id }, data: {
      status: 'APPLYING', phaseStartedAt: null, applyOperationId: null, applyLeaseExpiresAt: null,
    } })
    expect(await recoverInProcess()).toMatchObject({ recovered: 0, failed: 1 })
    expect(await writerState(f.id)).toMatchObject({ status: 'APPLYING', errorCode: 'WRITER_LEGACY_APPLY_UNCERTAIN', applyOperationId: null })
    expect((await f.slot()).writerGateClosed).toBe(true)
    await assertOld(f)
  })
})
