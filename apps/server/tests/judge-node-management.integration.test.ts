import crypto from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { manageJudgeNode, type JudgeNodeManagementCommand } from '../src/modules/judge/application/judge-node-management.service'

const db = new PrismaClient()
const GIB = 1024n ** 3n
let now: Date
let judgeId: string
let adminId: string
let userId: string
let problemId: string
let replicaId: string
let token: string
let tables = ''
async function assertIsolation() {
  const url = new URL(process.env.TEST_DATABASE_URL || '')
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)
    || url.pathname !== '/oi_manager_single_home_v3_test_20261008' || url.searchParams.get('schema') !== 'e2e')
    throw new Error('禁止使用非指定隔离库')
  const [scope] = await db.$queryRaw<Array<{ database: string; schema: string }>>`SELECT current_database() AS database, current_schema() AS schema`
  if (scope.database !== 'oi_manager_single_home_v3_test_20261008' || scope.schema !== 'e2e')
    throw new Error('禁止写入非指定隔离schema')
}
async function clearIsolatedFixtures() {
  await assertIsolation()
  if (!tables) throw new Error('禁止清理未核验的隔离schema')
  await db.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
}
beforeAll(async () => {
  await assertIsolation()
  const names = await db.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations'`
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
  if (!tables) throw new Error('禁止用空schema冒充迁移隔离库')
})
beforeEach(async () => {
  // 父明确授权整库隔离夹具清理；不关闭不可变Home/HELD预留约束，不改写R终态。
  await clearIsolatedFixtures()
  now = new Date()
  judgeId = 'management-' + crypto.randomUUID()
  adminId = crypto.randomUUID()
  userId = crypto.randomUUID()
  problemId = crypto.randomUUID()
  replicaId = crypto.randomUUID()
  token = crypto.randomUUID()
  await db.user.createMany({ data: [
    { id: adminId, username: 'mgmt-admin-' + adminId, passwordHash: 'test-only', role: 'platform_admin', status: 'active' },
    { id: userId, username: 'mgmt-user-' + userId, passwordHash: 'test-only', role: 'user', status: 'active' },
  ] })
  await db.problem.create({ data: { id: problemId, platform: 'carits', problemId, title: '节点管理隔离夹具', ownerId: userId } })
  await db.judgeNode.create({ data: {
    judgeId, enabled: true, connected: true, connectionId: 'session-' + judgeId, processBootId: 'boot-' + judgeId,
    capabilities: ['single_home_capacity_v1', 'dataset_replication_v1', 'task_progress_v1'], protocolVersion: 3,
    expectedDataVolumeId: 'volume-' + judgeId, expectedDataMount: '/data/judge-datasets',
    datasetBudgetBytes: 70n * GIB, physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB,
    effectiveJudgeSlots: 2, budgetApprovedAt: now, budgetApprovedBy: adminId,
    capacityReportSeq: 1n, capacityReportedAt: now, reportedConnectionId: 'session-' + judgeId,
    reportedProcessBootId: 'boot-' + judgeId, reportedDataVolumeId: 'volume-' + judgeId,
    reportedDataMount: '/data/judge-datasets', reportedTotalBytes: 100n * GIB,
    reportedAvailableBytes: 80n * GIB, reportedDatasetUsedBytes: 10n * GIB, reportedAvailableInodes: 10000n,
    capacityWritable: true, capacityHealthy: true,
  } })
  await db.problemJudgeHome.create({ data: { problemId, judgeId, homeEpoch: 3n,
    assignedBy: adminId, reason: '隔离测试原Home' } })
  await db.problemTestSetSlot.create({ data: { problemId, slot: 'STABLE', mode: 'oi', source: 'test',
    judgeConfig: '{}', judgeConfigHash: 'b'.repeat(64), graphHash: 'c'.repeat(64),
    datasetManifestHash: 'a'.repeat(64), materializedPath: 'isolated-fixture-not-read' } })
  await db.problemTestSetReplica.create({ data: {
    id: replicaId, problemId, judgeId, homeEpoch: 3n, slot: 'STABLE', manifestHash: 'a'.repeat(64),
    graphHash: 'c'.repeat(64), expectedObjectCount: 1, expectedBytes: 1n, status: 'FAILED',
    reservationToken: token, reservedBytes: 5n * GIB, reservationState: 'HELD', reservedAt: now,
    reservationConnectionId: 'session-' + judgeId, reservationProcessBootId: 'boot-' + judgeId,
    reservationDataVolumeId: 'volume-' + judgeId, reservationReportSeq: 1n,
  } })
})
afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  try { await clearIsolatedFixtures() }
  finally { await db.$disconnect() }
})
function command(action: JudgeNodeManagementCommand['action']): JudgeNodeManagementCommand {
  return { action, judgeId, actorUserId: adminId, reason: '真实隔离PG确认',
    confirmation: { confirmed: true, judgeId, action },
    ...(action === 'CONFIGURE_CAPACITY' ? { capacity: {
      expectedDataVolumeId: 'volume-' + judgeId, expectedDataMount: '/data/judge-datasets',
      datasetBudgetBytes: String(14n * GIB), physicalReserveBytes: String(5n * GIB),
      runtimeScratchReserveBytes: String(2n * GIB), effectiveJudgeSlots: 1,
    } } : {}),
    ...(action === 'RETRY_HOME_SYNC' ? { problemId, homeEpoch: '3', replicaId } : {}),
  } as JudgeNodeManagementCommand
}
const run = (input: JudgeNodeManagementCommand) => manageJudgeNode(input, now, db)

describe('指定隔离PG固定节点管理（4项，仅真实领域事务，不含HTTP/WS）', () => {
  it('真实active管理员权限和明确确认：普通用户拒绝，批准写审计', async () => {
    await expect(run({ ...command('ENABLE_NEW_HOMES'), actorUserId: userId })).rejects.toThrow('JUDGE_NODE_MANAGEMENT_FORBIDDEN')
    expect(await db.platformAuditLog.count({ where: { targetId: judgeId } })).toBe(0)
    const approved = await run(command('ENABLE_NEW_HOMES'))
    expect(approved.policy.acceptNewProblems).toBe(true)
    expect(await db.platformAuditLog.findFirst({ where: { targetId: judgeId } })).toMatchObject({
      actorUserId: adminId, action: 'JUDGE_NODE_ENABLE_NEW_HOMES',
    })
  })
  it('真实审计主键冲突使配置回滚；预算收缩仅关接纳并保护原Home与完整R', async () => {
    await run(command('ENABLE_NEW_HOMES'))
    const priorAudit = await db.platformAuditLog.findFirstOrThrow({ where: { targetId: judgeId } })
    const before = await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })
    const oldHome = await db.problemJudgeHome.findUniqueOrThrow({ where: { problemId } })
    const oldReplica = await db.problemTestSetReplica.findUniqueOrThrow({ where: { id: replicaId } })
    // 固定已存在的审计ID触发真实PG唯一约束失败，不替换DB事务或audit delegate。
    const duplicate = vi.spyOn(crypto, 'randomUUID').mockReturnValue(priorAudit.id as ReturnType<typeof crypto.randomUUID>)
    try { await expect(run(command('CONFIGURE_CAPACITY'))).rejects.toMatchObject({ code: 'P2002' }) }
    finally { duplicate.mockRestore() }
    expect(await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).toEqual(before)
    const configured = await run(command('CONFIGURE_CAPACITY'))
    expect(configured.policy).toMatchObject({ datasetBudgetBytes: String(14n * GIB), effectiveJudgeSlots: 1, acceptNewProblems: false, draining: false })
    expect(await db.problemJudgeHome.findUniqueOrThrow({ where: { problemId } })).toEqual(oldHome)
    expect(await db.problemTestSetReplica.findUniqueOrThrow({ where: { id: replicaId } })).toEqual(oldReplica)
    expect(await db.platformAuditLog.count({ where: { targetId: judgeId } })).toBe(2)
  })
  it('drain/resume各自审计，拒绝旧session后恢复原执行，不重新开放新Home', async () => {
    await run(command('ENABLE_NEW_HOMES'))
    expect((await run(command('DRAIN'))).drained).toBe(false)
    await db.judgeNode.update({ where: { judgeId }, data: { reportedConnectionId: 'old-session' } })
    await expect(run(command('RESUME_EXECUTION'))).rejects.toThrow('JUDGE_NODE_EXECUTION_NOT_APPROVED_OR_AVAILABLE')
    expect((await db.judgeNode.findUniqueOrThrow({ where: { judgeId } })).draining).toBe(true)
    await db.judgeNode.update({ where: { judgeId }, data: { reportedConnectionId: 'session-' + judgeId } })
    const resumed = await run(command('RESUME_EXECUTION'))
    expect(resumed.policy).toMatchObject({ draining: false, enabled: true, acceptNewProblems: false })
    expect(await db.platformAuditLog.count({ where: { targetId: judgeId } })).toBe(3)
  })
  it('原Home retry保留token与R；旧epoch或旧session不能重授权', async () => {
    const oldReplica = await db.problemTestSetReplica.findUniqueOrThrow({ where: { id: replicaId } })
    await expect(run({ ...command('RETRY_HOME_SYNC'), homeEpoch: '2' } as JudgeNodeManagementCommand)).rejects.toThrow('JUDGE_HOME_RETRY_STALE')
    expect((await run(command('RETRY_HOME_SYNC'))).retry).toMatchObject({ operationId: 'sync:' + token, reservedBytes: String(5n * GIB) })
    const row = await db.problemTestSetReplica.findUniqueOrThrow({ where: { id: replicaId } })
    expect(row).toMatchObject({ reservationToken: oldReplica.reservationToken, reservedBytes: oldReplica.reservedBytes, reservationState: 'HELD', status: 'PLANNED' })
    await db.problemTestSetReplica.update({ where: { id: replicaId }, data: { reservationConnectionId: 'old-session' } })
    await expect(run(command('RETRY_HOME_SYNC'))).rejects.toThrow('CAPACITY_RESERVATION_SESSION_STALE')
    expect(await db.platformAuditLog.count({ where: { targetId: judgeId } })).toBe(1)
  })
})
