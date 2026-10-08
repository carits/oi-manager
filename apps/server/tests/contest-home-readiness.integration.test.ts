import crypto from 'node:crypto'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { GIB } from '../src/modules/judge/application/judge-home-capacity.policy'
import { contestHomeReadiness } from '../src/modules/judge/application/contest-home-readiness.service'
import { judgeClusterSnapshot } from '../src/modules/judge/application/judge-cluster.service'
import { registerReplicaNode, registeredJudgeLanguages, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'
import { executionProfileFixture } from './judge-execution-profile.fixture'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'

let tables = ''
const originalMode = process.env.JUDGE_HOME_MODE, originalData = process.env.JUDGE_DATA_MODE
async function isolation() {
  const [scope] = await prisma.$queryRaw<Array<{ database: string; schema: string }>>`SELECT current_database() AS database, current_schema() AS schema`
  if (scope.database !== 'oi_manager_single_home_v3_test_20261008' || scope.schema !== 'e2e') throw new Error('禁止写入非隔离数据库')
}
beforeAll(async () => {
  await isolation()
  const names = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations'`
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
  if (!tables) throw new Error('缺少隔离 schema')
})
beforeEach(async () => {
  await isolation()
  await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
  process.env.JUDGE_HOME_MODE = 'strict'; process.env.JUDGE_DATA_MODE = 'replicated'
})
afterAll(async () => {
  if (originalMode === undefined) delete process.env.JUDGE_HOME_MODE; else process.env.JUDGE_HOME_MODE = originalMode
  if (originalData === undefined) delete process.env.JUDGE_DATA_MODE; else process.env.JUDGE_DATA_MODE = originalData
  await prisma.$disconnect()
})
const hash = 'a'.repeat(64)
async function fixture() {
  const id = crypto.randomUUID(), judgeId = 'home-' + id, now = new Date()
  await prisma.user.create({ data: { id, username: id, role: 'user', passwordHash: 'isolation-only' } })
  await prisma.problem.create({ data: { id, platform: 'carits', problemId: id, title: '比赛基础设施夹具', ownerId: id } })
  const connectionId = await registerReplicaNode({ judgeId, judgeVersion: '1.0.0', protocolVersion: 3, processBootId: id,
    capabilities: [...JUDGE_CAPABILITIES, 'dataset_replication_v1', 'single_home_capacity_v1'], languages: ['cpp17'] }, () => {})
  await prisma.judgeNode.update({ where: { judgeId }, data: {
    contestEligible: true, expectedDataVolumeId: id, expectedDataMount: '/data', reportedDataVolumeId: id, reportedDataMount: '/data',
    reportedConnectionId: connectionId, reportedProcessBootId: id, datasetBudgetBytes: 70n * GIB,
    physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB, effectiveJudgeSlots: 4, budgetApprovedAt: now, budgetApprovedBy: id,
    capacityReportSeq: 1n, capacityReportedAt: now, reportedTotalBytes: 100n * GIB, reportedAvailableBytes: 90n * GIB,
    reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n, capacityWritable: true, capacityHealthy: true,
  } })
  await prisma.problemJudgeHome.create({ data: { problemId: id, judgeId, assignedBy: id, reason: '隔离测试' } })
  await prisma.problemTestSetSlot.create({ data: { problemId: id, slot: 'STABLE', mode: 'acm', source: 'isolated_fixture',
    judgeConfig: 'mode: acm\ncases: []\n', judgeConfigHash: hash, graphHash: hash, datasetManifestHash: hash, materializedPath: 'isolated', fencingToken: 1 } })
  const replica = await prisma.problemTestSetReplica.create({ data: { judgeId, problemId: id, slot: 'STABLE', manifestHash: hash, graphHash: hash,
    homeEpoch: 1n, expectedObjectCount: 1, expectedBytes: 1n, verifiedObjectCount: 1, status: 'READY', heartbeatAt: now, readyAt: now,
    readyConnectionId: connectionId, readyProcessBootId: id, readyDataVolumeId: id } })
  await prisma.contest.create({ data: { id, title: '隔离比赛', contestDate: now, status: 'ongoing' } })
  const reader = await prisma.problemTestSetReader.create({ data: { problemId: id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: id, fencingToken: 1 } })
  await prisma.contestProblem.create({ data: { id, contestId: id, canonicalProblemId: id, orderIndex: 0, testSetGraphHash: hash,
    testSetJudgeConfigHash: hash, testSetFencingToken: 1, testSetReaderId: reader.id } })
  return { id, judgeId, connectionId, replicaId: replica.id, readerId: reader.id,
    plan: { homes: [{ judgeId, expectedSubmissionsPerSecond: 1 }], languages: ['cpp17'] } }
}
async function measured(data: Awaited<ReturnType<typeof fixture>>, stale = false) {
  for (let i = 0; i < 5; i++) {
    const submission = await prisma.submission.create({ data: { userId: data.id, problemInternalId: data.id, oj: 'carits', problemId: data.id,
      language: 'cpp17', code: 'int main(){}', codeLength: 12, submitMethod: 'local', submitScope: 'contest', canonicalContestId: data.id, canonicalContestProblemId: data.id } })
    const run = await prisma.judgeRun.create({ data: { id: crypto.randomUUID(), submissionId: submission.id, runNumber: 1, runType: 'NORMAL', status: 'FINALIZED' } })
    await prisma.judgeAttempt.create({ data: { id: crypto.randomUUID(), judgeRunId: run.id, attemptNumber: 1, judgeId: data.judgeId,
      state: 'SUCCEEDED', fencingToken: crypto.randomUUID(), claimedAt: new Date(Date.now() - 10_000), finalizedAt: new Date(Date.now() - 9_000),
      homeIdentity: { homeJudgeId: data.judgeId, homeEpoch: '1', connectionId: stale ? 'old' : data.connectionId, processBootId: data.id, dataVolumeId: data.id } } })
  }
}
describe('真实 PostgreSQL 比赛 Home 预检', () => {
  it('只读预检保留比赛状态、时间和 Reader；未知负载不冒充通过', async () => {
    const data = await fixture(), before = await prisma.contest.findUniqueOrThrow({ where: { id: data.id } })
    const result = await contestHomeReadiness(data.id)
    expect(result).toMatchObject({ ready: false, dataReady: true, retainedUntilFinalized: true, planningOnly: true })
    expect(result.homes[0].throughput).toMatchObject({ status: 'unassessed', reason: 'EXPECTED_LOAD_UNKNOWN' })
    const cluster = await judgeClusterSnapshot()
    expect(cluster).toMatchObject({ schemaVersion: 2, homeMode: 'strict' })
    expect(cluster.slots[0].readyNodes).toEqual([data.judgeId])
    expect(cluster.homeCapacity[0]).toMatchObject({ assignedProblemCount: 1, effectiveJudgeSlots: 4, reservedBytes: '0' })
    expect(cluster.homeCapacity[0].updateHeadroomBytes).not.toBeNull()
    expect(await prisma.contest.findUniqueOrThrow({ where: { id: data.id } })).toEqual(before)
    expect(await prisma.problemTestSetReader.findUnique({ where: { id: data.readerId } })).toMatchObject({ status: 'ACTIVE' })
  })
  it('其他节点的 READY 不能替代离线 Home，也不创建第二放置', async () => {
    const data = await fixture()
    await prisma.judgeNode.create({ data: { judgeId: 'other', connected: true, contestEligible: true, capabilities: [] } })
    await expect(prisma.problemTestSetReplica.create({ data: { judgeId: 'other', problemId: data.id, slot: 'STABLE', manifestHash: hash,
      graphHash: hash, expectedObjectCount: 1, expectedBytes: 1n, verifiedObjectCount: 1, status: 'READY', heartbeatAt: new Date(), readyAt: new Date() } })).rejects.toThrow('PROBLEM_HOME_PLACEMENT_CONFLICT')
    await prisma.judgeNode.update({ where: { judgeId: data.judgeId }, data: { connected: false } })
    const result = await contestHomeReadiness(data.id)
    expect(result.dataReady).toBe(false)
    expect(result.blockers).toContainEqual({ problemId: data.id, judgeId: data.judgeId, code: 'HOME_SESSION_OR_CAPACITY_UNAVAILABLE' })
    expect(await prisma.problemTestSetReplica.count()).toBe(1)
    expect(await prisma.problemJudgeHome.count()).toBe(1)
  })
  it('同图但配置或 fence 已变化不能放行', async () => {
    const data = await fixture()
    await prisma.contestProblem.update({ where: { id: data.id }, data: { testSetJudgeConfigHash: 'b'.repeat(64) } })
    expect((await contestHomeReadiness(data.id)).problems[0].blockers).toContain('CONTEST_STABLE_CAPTURE_MISMATCH')
  })
  it('旧会话 READY 不能放行，新会话语言必须重新认证', async () => {
    const data = await fixture()
    await prisma.problemTestSetReplica.update({ where: { id: data.replicaId }, data: { readyConnectionId: 'old' } })
    expect((await contestHomeReadiness(data.id)).dataReady).toBe(false)
    expect((await judgeClusterSnapshot()).slots[0].readyNodes).toEqual([])
    expect(registeredJudgeLanguages(data.judgeId, 'old', data.id)).toBeNull()
    await disconnectReplicaNode(data.judgeId, data.connectionId)
    expect(registeredJudgeLanguages(data.judgeId, data.connectionId, data.id)).toBeNull()
  })
  it('比赛结束但尚未完成最终评测仍要求 Reader', async () => {
    const data = await fixture()
    await prisma.contest.update({ where: { id: data.id }, data: { status: 'finished', finalizationStatus: 'JUDGING' } })
    expect((await contestHomeReadiness(data.id)).dataReady).toBe(true)
    await prisma.problemTestSetReader.update({ where: { id: data.readerId }, data: { status: 'RELEASED' } })
    const result = await contestHomeReadiness(data.id)
    expect(result.retainedUntilFinalized).toBe(true)
    expect(result.problems[0].blockers).toContain('CONTEST_READER_NOT_RETAINED')
  })
  it('真实同会话样本可评估吞吐，但缺少资源证据不能冒充完整可执行', async () => {
    const data = await fixture(); await measured(data)
    const result = await contestHomeReadiness(data.id, data.plan)
    expect(result.homes[0].throughput).toMatchObject({ status: 'pass', sampleCount: 5 })
    expect(result.blockers).toContainEqual({ problemId: null, judgeId: data.judgeId, code: 'CONTEST_EXECUTION_RESOURCES_UNASSESSED' })
    const risky = await contestHomeReadiness(data.id, { ...data.plan, homes: [{ judgeId: data.judgeId, expectedSubmissionsPerSecond: 3 }] })
    expect(risky.homes[0].throughput.status).toBe('risk')
  })
  it('实测执行资源与同会话吞吐均满足才通过，未知或超限仍阻止', async () => {
    const data = await fixture(); await measured(data)
    await prisma.judgeNode.update({ where: { judgeId: data.judgeId }, data: {
      capabilities: { push: 'execution_profile_v1' }, executionProfile: { ...executionProfileFixture },
    } })
    const passed = await contestHomeReadiness(data.id, data.plan)
    expect(passed.ready).toBe(true)
    expect(passed.homes[0].executionResources).toBe('pass')
    await prisma.problemTestSetSlot.updateMany({ where: { problemId: data.id }, data: { judgeConfig: 'memory: 1GB' } })
    expect((await contestHomeReadiness(data.id, data.plan)).blockers).toContainEqual({ problemId: data.id, judgeId: data.judgeId, code: 'EXECUTION_LIMIT_UNSUPPORTED' })
    await prisma.judgeNode.update({ where: { judgeId: data.judgeId }, data: { executionProfile: { ...executionProfileFixture, maxConcurrent: 1 } } })
    expect((await contestHomeReadiness(data.id, data.plan)).homes[0].throughput.status).toBe('risk')
  })
  it('旧会话性能样本和不支持语言不产生绿灯', async () => {
    const data = await fixture(); await measured(data, true)
    const result = await contestHomeReadiness(data.id, { ...data.plan, languages: ['python3'] })
    expect(result.homes[0].throughput.sampleCount).toBe(0)
    expect(result.blockers.some(block => block.code === 'CONTEST_LANGUAGE_UNSUPPORTED')).toBe(true)
  })
  it('同会话但旧 Home epoch 的测量不能参与吞吐评估', async () => {
    const data = await fixture(); await measured(data)
    await prisma.judgeAttempt.updateMany({ data: { homeIdentity: { homeJudgeId: data.judgeId, homeEpoch: '2', connectionId: data.connectionId, processBootId: data.id, dataVolumeId: data.id } } })
    expect((await contestHomeReadiness(data.id, data.plan)).homes[0].throughput).toMatchObject({ status: 'unassessed', sampleCount: 0 })
  })
  it('未知比赛、额外节点和非法规划明确拒绝', async () => {
    await expect(contestHomeReadiness('missing')).rejects.toMatchObject({ statusCode: 404 })
    const data = await fixture()
    await expect(contestHomeReadiness(data.id, { ...data.plan, homes: [{ judgeId: 'other', expectedSubmissionsPerSecond: 1 }] })).rejects.toMatchObject({ statusCode: 400 })
    await expect(contestHomeReadiness(data.id, { ...data.plan, changeTime: true })).rejects.toMatchObject({ statusCode: 400 })
  })
})
