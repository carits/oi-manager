import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createJudgeDatasetManifest, type JudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'
import { Prisma } from '@prisma/client'
import { executionProfileFixture } from './judge-execution-profile.fixture'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { GIB } from '../src/modules/judge/application/judge-home-capacity.policy'
import { captureExecutionHome, executionHomePredicate, executionResultOwned, parseExecutionHome, sameExecutionHome, type JudgeExecutionSession } from '../src/modules/judge/application/judge-home-execution.service'
import { claimNextQueuedSubmission, finalizeOwnedJudgeAttempt } from '../src/modules/judge/application/judge-run.service'
import { claimJudgeProgramVerificationJob, finalizeJudgeProgramVerificationJob } from '../src/modules/problem/problem.judge-program.service'
import { claimDataGenerationJob, finalizeDataGenerationJob } from '../src/modules/problem/problem.data-generation.service'
import { claimCandidateEvaluationRun, finalizeCandidateEvaluationRun } from '../src/modules/problem/problem.candidate-evaluation.service'
import { claimQualityVerificationJob, finalizeQualityVerificationJob } from '../src/modules/problem/problem.quality.service'
import { initializeExecutionLease, renewExecutionLease, executionWallBudget, validTaskProgress, type ExecutionTask } from '../src/modules/judge/application/judge-task-lease.service'
import { finalizeHackResult } from '../src/modules/problem/problem.hack.service'
import { acceptReplicaStatus, reconcileReplicaInventory, registerReplicaNode, disconnectReplicaNode, persistDatasetManifest, dispatchReplicaPlans, acceptHomeDatasetQuote } from '../src/modules/judge/application/judge-data-replica.service'

import { acceptHomeCapacityReport, settleHomeCapacityReservation } from '../src/modules/judge/application/judge-home-capacity.service'

const session: JudgeExecutionSession = { judgeId: 'home-a', connectionId: 'session-a', processBootId: 'boot-a', languages: ['cpp17', 'python3'] }
const home = { homeJudgeId: session.judgeId, homeEpoch: '1', connectionId: session.connectionId, processBootId: session.processBootId, dataVolumeId: 'volume-a' }
const hash = 'a'.repeat(64)
let tables = ''
const originalHomeMode = process.env.JUDGE_HOME_MODE, originalDataMode = process.env.JUDGE_DATA_MODE
async function isolation() {
  const [scope] = await prisma.$queryRaw<Array<{ database: string; schema: string }>>`SELECT current_database() AS database, current_schema() AS schema`
  if (scope.database !== 'oi_manager_single_home_v3_test_20261008' || scope.schema !== 'e2e') throw new Error('禁止写入非隔离数据库')
}
beforeAll(async () => {
  await isolation()
  for (const migrationName of ['20261009121500_judge_task_home_identity', '20261009122000_quality_slot_input_guard', '20261009122500_judge_task_progress_lease']) {
    const [row] = await prisma.$queryRaw<Array<{ checksum: string; finished_at: Date | null }>>`SELECT checksum, finished_at FROM "_prisma_migrations" WHERE migration_name = ${migrationName} AND finished_at IS NOT NULL`
    const sql = await fs.readFile(path.resolve(__dirname, '../prisma/migrations', migrationName, 'migration.sql'), 'utf8')
    expect(row?.finished_at).toBeInstanceOf(Date)
    expect(row?.checksum).toBe(crypto.createHash('sha256').update(sql).digest('hex'))
  }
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
  if (originalHomeMode === undefined) delete process.env.JUDGE_HOME_MODE; else process.env.JUDGE_HOME_MODE = originalHomeMode
  if (originalDataMode === undefined) delete process.env.JUDGE_DATA_MODE; else process.env.JUDGE_DATA_MODE = originalDataMode
  await prisma.$disconnect()
})

async function fixture(ready = true, manifest?: JudgeDatasetManifest) {
  const id = manifest?.problemId ?? crypto.randomUUID(), now = new Date()
  const manifestHash = manifest?.manifestHash ?? hash
  await prisma.user.create({ data: { id, username: id, role: 'user', passwordHash: 'isolation-only' } })
  await prisma.problem.create({ data: { id, platform: 'carits', problemId: id, title: '执行栅栏夹具', ownerId: id } })
  await prisma.judgeNode.create({ data: {
    judgeId: session.judgeId, connected: true, connectionId: session.connectionId, processBootId: session.processBootId,
    protocolVersion: 3, capabilities: ['single_home_capacity_v1', 'dataset_replication_v1', 'execution_profile_v1'], lastSeenAt: now,
    executionProfile: executionProfileFixture as unknown as Prisma.InputJsonObject,
    expectedDataVolumeId: home.dataVolumeId, expectedDataMount: '/data', reportedDataVolumeId: home.dataVolumeId, reportedDataMount: '/data',
    reportedConnectionId: session.connectionId, reportedProcessBootId: session.processBootId,
    datasetBudgetBytes: 70n * GIB, physicalReserveBytes: 5n * GIB, runtimeScratchReserveBytes: 2n * GIB,
    effectiveJudgeSlots: 8, budgetApprovedAt: now, budgetApprovedBy: id,
    capacityReportSeq: 1n, capacityReportedAt: now, reportedTotalBytes: 100n * GIB, reportedAvailableBytes: 90n * GIB,
    reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n, capacityWritable: true, capacityHealthy: true,
  } })
  await prisma.problemJudgeHome.create({ data: { problemId: id, judgeId: session.judgeId, assignedBy: id, reason: '隔离测试' } })
  for (const slot of manifest ? [manifest.slot] : ['STABLE', 'EVOLVING'] as const) {
    await prisma.problemTestSetSlot.create({ data: { problemId: id, slot, mode: 'acm', source: 'isolated_fixture',
      judgeConfig: 'mode: acm\ncases: []\n', judgeConfigHash: hash, graphHash: hash, datasetManifestHash: manifestHash, materializedPath: 'isolated' } })
    await prisma.problemTestSetReplica.create({ data: { judgeId: session.judgeId, problemId: id, slot, manifestHash, graphHash: hash,
      homeEpoch: 1n, expectedObjectCount: 1, expectedBytes: 1n, status: ready ? 'READY' : 'PLANNED',
      readyAt: ready ? now : null, verifiedObjectCount: ready ? 1 : 0, readyConnectionId: ready ? session.connectionId : null,
      readyProcessBootId: ready ? session.processBootId : null, readyDataVolumeId: ready ? home.dataVolumeId : null, heartbeatAt: now } })
  }
  return id
}
async function submission(id: string) {
  const submission = await prisma.submission.create({ data: { userId: id, problemInternalId: id, oj: 'carits', problemId: id, language: 'cpp17', code: 'int main(){}', codeLength: 12, submitMethod: 'local', submitScope: 'problem' } })
  const runId = crypto.randomUUID(), attemptId = crypto.randomUUID(), fence = crypto.randomUUID()
  await prisma.judgeRun.create({ data: { id: runId, submissionId: submission.id, runNumber: 1, runType: 'NORMAL', testSetSlot: 'STABLE', testSetManifestHash: hash, judgeConfigSnapshot: 'mode: acm\ncases: []\n' } })
  await prisma.judgeAttempt.create({ data: { id: attemptId, judgeRunId: runId, attemptNumber: 1, fencingToken: fence } })
  await prisma.judgeRun.update({ where: { id: runId }, data: { currentAttemptId: attemptId } })
  await prisma.submission.update({ where: { id: submission.id }, data: { currentJudgeRunId: runId } })
  return { submissionId: submission.id, judgeRunId: runId, judgeAttemptId: attemptId, fencingToken: fence }
}
async function program(id: string, kind = 'standard') {
  const programId = crypto.randomUUID(), versionId = crypto.randomUUID(), fixtureId = crypto.randomUUID()
  await prisma.problemJudgeProgram.create({ data: { id: programId, problemId: id, kind, name: kind, language: 'cpp17', createdBy: id } })
  await prisma.problemJudgeProgramVersion.create({ data: { id: versionId, programId, problemId: id, versionNumber: 1, language: 'cpp17', source: 'int main(){}', sourceSha256: hash, compileStatus: 'pending', lifecycleStatus: 'draft', createdBy: id } })
  await prisma.problemJudgeProgramFixtureSet.create({ data: { id: fixtureId, problemId: id, programId, revision: 1, fixtures: [], fixtureHash: hash, createdBy: id } })
  return { programId, versionId, fixtureId }
}
async function lanes(id: string) {
  const p = await program(id), v = await program(id, 'validator')
  await prisma.problemJudgeProgramVerificationJob.create({ data: { id: 'program-job', problemId: id, programId: p.programId, versionId: p.versionId, fixtureSetId: p.fixtureId, mode: 'compile', createdBy: id } })
  await prisma.problemDataGenerationJob.create({ data: { id: 'generation-job', problemId: id, createdBy: id, standardVersionId: p.versionId, validatorVersionId: v.versionId, config: {} } })
  await prisma.testcaseCandidate.create({ data: { id: 'candidate', problemId: id, createdBy: id, inputSha256: hash, outputSha256: hash, inputSize: 1, outputSize: 1, inputFileName: '1.in', outputFileName: '1.out' } })
  await prisma.candidateEvaluationRun.create({ data: { id: 'candidate-run', problemId: id, candidateId: 'candidate', stage: 'l1' } })
  await prisma.wrongCorpusRevision.create({ data: { id: 'corpus', problemId: id, revisionNumber: 1 } })
  await prisma.qualityEvaluationJob.create({ data: { id: 'quality-job', problemId: id, slot: 'EVOLVING', graphHash: hash, corpusRevisionId: 'corpus',
    qualityRuleVersion: 'test', ruleConfig: {}, inputSnapshot: { testSet: { datasetManifestHash: hash } }, inputHash: hash,
    featureSchemaHash: hash, solutionProfileSchemaHash: hash, checkerHash: hash, judgeConfigHash: hash, createdBy: id } })
  await prisma.problemHackAttempt.create({ data: { id: 'hack-job', problemId: id, userId: id, inputMode: 'data', inputData: '1', hackSource: 'int main(){}', hackLanguage: 'cpp17', hackConfigRevision: 1, judgeConfigHash: hash } })
}

describe('真实 PostgreSQL 执行 Home 栅栏', () => {
  it('协议归属只接受五个完整字段和合法正 epoch', () => {
    expect(parseExecutionHome(home)).toEqual(home)
    for (const bad of [{ ...home, homeEpoch: '0' }, { ...home, homeEpoch: '9223372036854775808' }, { ...home, dataVolumeId: null }, { ...home, extra: true }]) expect(parseExecutionHome(bad)).toBeNull()
    expect(sameExecutionHome(home, { ...home, connectionId: 'old' })).toBe(false)
  })
  it('错误节点不能领取四类辅助任务，也不会增加尝试或扣额度', async () => {
    const id = await fixture(); await lanes(id)
    const other = { ...session, judgeId: 'wrong-node' }
    expect(await claimJudgeProgramVerificationJob(other.judgeId, other)).toBeNull()
    expect(await claimDataGenerationJob(other.judgeId, other)).toBeNull()
    expect(await claimCandidateEvaluationRun(other.judgeId, other)).toBeNull()
    expect(await claimQualityVerificationJob(other.judgeId, other)).toBeNull()
    expect(await prisma.problemJudgeProgramVerificationJob.findUnique({ where: { id: 'program-job' } })).toMatchObject({ status: 'queued', attemptCount: 0 })
    expect(await prisma.candidateEvaluationRun.findUnique({ where: { id: 'candidate-run' } })).toMatchObject({ status: 'queued', attempts: 0 })
    expect(await prisma.qualityEvaluationJob.findUnique({ where: { id: 'quality-job' } })).toMatchObject({ verificationStatus: 'pending', verificationAttempts: 0 })
  })
  it('精确清单未 READY 保持原 Attempt；就绪后同一 Attempt 进入执行并固化身份', async () => {
    const id = await fixture(false), queued = await submission(id)
    expect(await claimNextQueuedSubmission(session.judgeId, session)).toBeNull()
    expect(await prisma.judgeAttempt.count()).toBe(1)
    expect(await prisma.judgeAttempt.findUnique({ where: { id: queued.judgeAttemptId } })).toMatchObject({ state: 'QUEUED', homeIdentity: null })
    await prisma.problemTestSetReplica.updateMany({ data: { status: 'READY', readyAt: new Date(), verifiedObjectCount: 1, readyConnectionId: session.connectionId, readyProcessBootId: session.processBootId, readyDataVolumeId: home.dataVolumeId } })
    const claimed = await claimNextQueuedSubmission(session.judgeId, session)
    expect(claimed).toMatchObject({ ...queued, home })
    expect(await prisma.judgeAttempt.findUnique({ where: { id: queued.judgeAttemptId } })).toMatchObject({ state: 'RUNNING', homeIdentity: home })
    expect(await finalizeOwnedJudgeAttempt({ ...queued, judgeId: session.judgeId, home, session, projection: { result: 'accepted', score: 100 } })).not.toBeNull()
  })
  it('实测资源缺失、容量不足和超限不能领取或增加尝试', async () => {
    const id = await fixture(), queued = await submission(id)
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { executionProfile: Prisma.DbNull } })
    expect(await claimNextQueuedSubmission(session.judgeId, session)).toBeNull()
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { executionProfile: { ...executionProfileFixture, memoryAvailableBytes: '1' } } })
    expect(await claimNextQueuedSubmission(session.judgeId, session)).toBeNull()
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { executionProfile: { ...executionProfileFixture } } })
    await prisma.judgeRun.update({ where: { id: queued.judgeRunId }, data: { judgeConfigSnapshot: 'memory: 1GB' } })
    expect(await claimNextQueuedSubmission(session.judgeId, session)).toBeNull()
    await prisma.judgeRun.update({ where: { id: queued.judgeRunId }, data: { judgeConfigSnapshot: 'type: interactive\noutput_limit: 64MB\nmemory: 512MB\ntime: 90s' } })
    expect(await claimNextQueuedSubmission(session.judgeId, session)).toBeNull()
    expect(await prisma.judgeAttempt.findUnique({ where: { id: queued.judgeAttemptId } })).toMatchObject({ state: 'QUEUED', attemptNumber: 1 })
    await prisma.judgeRun.update({ where: { id: queued.judgeRunId }, data: { judgeConfigSnapshot: 'memory: 256MB' } })
    expect(await claimNextQueuedSubmission(session.judgeId, session)).not.toBeNull()
  })
  it('新鲜容量报告撤销缺失执行证据，旧序号不能复活', async () => {
    await fixture()
    const report = { connectionId: session.connectionId, processBootId: session.processBootId,
      dataVolumeId: home.dataVolumeId, dataMount: '/data', reportSeq: '2',
      totalBytes: String(100n * GIB), availableBytes: String(90n * GIB), datasetUsedBytes: '0',
      availableInodes: '1000', writable: true, healthy: true, unsettledReservations: [] }
    await acceptHomeCapacityReport(session.judgeId, session.connectionId, { ...report, execution: executionProfileFixture })
    expect((await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: session.judgeId } })).executionProfile).toEqual(executionProfileFixture)
    await acceptHomeCapacityReport(session.judgeId, session.connectionId, { ...report, reportSeq: '3' })
    expect((await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: session.judgeId } })).executionProfile).toBeNull()
    await expect(acceptHomeCapacityReport(session.judgeId, session.connectionId, { ...report, execution: executionProfileFixture })).rejects.toThrow('CAPACITY_REPORT_STALE')
    expect((await prisma.judgeNode.findUniqueOrThrow({ where: { judgeId: session.judgeId } })).executionProfile).toBeNull()
  })
  it('strict 下缺少会话或未声明语言不领取普通提交', async () => {
    const id = await fixture(); await submission(id)
    expect(await claimNextQueuedSubmission(session.judgeId)).toBeNull()
    expect(await claimNextQueuedSubmission(session.judgeId, { ...session, languages: [] })).toBeNull()
    expect(await prisma.judgeAttempt.findFirst()).toMatchObject({ state: 'QUEUED' })
  })
  it('程序编译不要求数据清单就绪，但必须有 Home 并回传原执行身份', async () => {
    const id = await fixture(false); const p = await program(id)
    await prisma.problemJudgeProgramVerificationJob.create({ data: { id: 'program-job', problemId: id, programId: p.programId, versionId: p.versionId, fixtureSetId: p.fixtureId, mode: 'compile', createdBy: id } })
    const task = await claimJudgeProgramVerificationJob(session.judgeId, session)
    expect(task).toMatchObject({ home, jobId: 'program-job' })
    expect(await finalizeJudgeProgramVerificationJob(session.judgeId, { ...task, outcome: 'success', home: { ...home, homeEpoch: '2' } }, session)).toEqual({ stale: true })
    expect(await finalizeJudgeProgramVerificationJob(session.judgeId, { ...task, outcome: 'success' }, session)).toMatchObject({ stale: false })
  })
  it('节点换会话后，六类旧回调均不改变结果、成绩或额度', async () => {
    const id = await fixture(), queued = await submission(id); await lanes(id)
    const claimed = await claimNextQueuedSubmission(session.judgeId, session)
    expect(claimed?.home).toEqual(home)
    for (const model of [prisma.problemJudgeProgramVerificationJob, prisma.problemDataGenerationJob, prisma.candidateEvaluationRun]) {
      await (model.updateMany as Function)({ data: { status: 'running', judgeId: session.judgeId, fencingToken: 'old-fence', homeIdentity: home } })
    }
    await prisma.qualityEvaluationJob.updateMany({ data: { verificationStatus: 'running', verificationJudgeId: session.judgeId, verificationFencingToken: 'old-fence', verificationLeaseExpiresAt: new Date(Date.now() + 60_000), verificationHomeIdentity: home } })
    await prisma.problemHackAttempt.updateMany({ data: { status: 'judging', judgeId: session.judgeId, homeIdentity: home, fencingToken: 'old-fence' } })
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { connectionId: 'new-session', processBootId: 'new-boot' } })
    expect(await finalizeOwnedJudgeAttempt({ ...queued, judgeId: session.judgeId, home, session, projection: { result: 'accepted', score: 100 } })).toBeNull()
    expect(await finalizeJudgeProgramVerificationJob(session.judgeId, { jobId: 'program-job', fencingToken: 'old-fence', home, outcome: 'success' }, session)).toEqual({ stale: true })
    expect(await finalizeDataGenerationJob(session.judgeId, { jobId: 'generation-job', fencingToken: 'old-fence', home, cases: [] }, session)).toEqual({ stale: true })
    expect(await finalizeCandidateEvaluationRun(session.judgeId, { runId: 'candidate-run', fencingToken: 'old-fence', home, retryable: true }, session)).toMatchObject({ stale: true })
    expect(await finalizeQualityVerificationJob(session.judgeId, { jobId: 'quality-job', fencingToken: 'old-fence', home, report: { outcome: 'passed' } }, session)).toBe(false)
    await finalizeHackResult({ hackAttemptId: 'hack-job', fencingToken: 'old-fence', outcome: 'rejected', home }, { judgeId: session.judgeId, session })
    expect(await prisma.judgeAttempt.findFirst()).toMatchObject({ state: 'RUNNING', result: null })
    expect(await prisma.problemDataGenerationJob.findFirst()).toMatchObject({ status: 'running' })
    expect(await prisma.candidateEvaluationRun.findFirst()).toMatchObject({ status: 'running', executionCount: 0 })
    expect(await prisma.problemHackAttempt.findFirst()).toMatchObject({ status: 'judging', baselineResult: null })
    expect(await prisma.qualityEvaluationJob.findFirst()).toMatchObject({ verificationStatus: 'running' })
  })
  it('数据库拒绝六类任务写入不完整 Home JSON', async () => {
    const id = await fixture(); const queued = await submission(id); await lanes(id)
    for (const model of [prisma.judgeAttempt, prisma.problemJudgeProgramVerificationJob, prisma.problemDataGenerationJob, prisma.candidateEvaluationRun, prisma.problemHackAttempt]) {
      await expect((model.updateMany as Function)({ data: { homeIdentity: { homeEpoch: '1' } } })).rejects.toThrow()
    }
    await expect(prisma.qualityEvaluationJob.updateMany({ data: { verificationHomeIdentity: { homeEpoch: '1' } } })).rejects.toThrow()
    expect(await prisma.judgeAttempt.findUnique({ where: { id: queued.judgeAttemptId } })).toMatchObject({ homeIdentity: null })
  })
  it('六类运行任务共同占用核定执行槽；辅助任务不能绕过', async () => {
    const id = await fixture(); await lanes(id); const queued = await submission(id)
    await prisma.judgeRun.update({ where: { id: queued.judgeRunId }, data: { status: 'RUNNING' } })
    await prisma.judgeAttempt.update({ where: { id: queued.judgeAttemptId }, data: { state: 'RUNNING', judgeId: session.judgeId, homeIdentity: home } })
    for (const model of [prisma.problemJudgeProgramVerificationJob, prisma.problemDataGenerationJob, prisma.candidateEvaluationRun]) {
      await (model.updateMany as Function)({ data: { status: 'running', judgeId: session.judgeId, homeIdentity: home } })
    }
    await prisma.problemHackAttempt.updateMany({ data: { status: 'judging', judgeId: session.judgeId, homeIdentity: home, fencingToken: 'old-fence' } })
    await prisma.qualityEvaluationJob.updateMany({ data: { verificationStatus: 'running', verificationJudgeId: session.judgeId, verificationFencingToken: 'slot-fence', verificationLeaseExpiresAt: new Date(Date.now() + 60_000), verificationHomeIdentity: home } })
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { effectiveJudgeSlots: 6 } })
    expect(await prisma.$transaction(tx => captureExecutionHome(tx, { problemId: id, judgeId: session.judgeId, session }))).toBeNull()
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { effectiveJudgeSlots: 7 } })
    expect(await prisma.$transaction(tx => captureExecutionHome(tx, { problemId: id, judgeId: session.judgeId, session }))).toEqual(home)
  })
  it('质量任务可以更新执行状态，但槽、图和完成证据仍不可改', async () => {
    const id = await fixture(); await lanes(id)
    await prisma.qualityEvaluationJob.update({ where: { id: 'quality-job' }, data: { verificationStatus: 'running', verificationJudgeId: session.judgeId, verificationFencingToken: 'guard-fence', verificationLeaseExpiresAt: new Date(Date.now() + 60_000), verificationHomeIdentity: home } })
    await expect(prisma.qualityEvaluationJob.update({ where: { id: 'quality-job' }, data: { slot: 'STABLE' } })).rejects.toThrow('pinned inputs are immutable')
    await expect(prisma.qualityEvaluationJob.update({ where: { id: 'quality-job' }, data: { graphHash: 'b'.repeat(64) } })).rejects.toThrow('pinned inputs are immutable')
    await prisma.qualityEvaluationJob.update({ where: { id: 'quality-job' }, data: { verificationStatus: 'complete', verificationReport: { outcome: 'passed' }, verificationJudgeId: null, verificationFencingToken: null, verificationLeaseExpiresAt: null } })
    await expect(prisma.qualityEvaluationJob.update({ where: { id: 'quality-job' }, data: { verificationReport: { outcome: 'critical' } } })).rejects.toThrow('verification evidence is immutable')
  })
  it('SQL 队首过滤复用同一 Home 规则，Hack 不会取得别的节点题目', async () => {
    const id = await fixture(); await lanes(id)
    const query = (judgeId: string) => prisma.$queryRaw<Array<{ id: string }>>`
      SELECT candidate.id FROM "ProblemHackAttempt" candidate WHERE candidate.status = 'queuing'
      ${executionHomePredicate({ problem: Prisma.sql`candidate."problemId"`, judgeId, session: { ...session, judgeId } })}
    `
    expect(await query('other-node')).toEqual([])
    expect(await query(session.judgeId)).toEqual([{ id: 'hack-job' }])
  })
  it('并发领取两个不同 Attempt 不会突破一个核定执行槽', async () => {
    const id = await fixture(); await submission(id); await submission(id)
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { effectiveJudgeSlots: 1 } })
    const results = await Promise.all([claimNextQueuedSubmission(session.judgeId, session), claimNextQueuedSubmission(session.judgeId, session)])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(await prisma.judgeAttempt.count({ where: { state: 'RUNNING' } })).toBe(1)
    expect(await prisma.judgeAttempt.count({ where: { state: 'QUEUED' } })).toBe(1)
  })
  it('同步 READY 固化当前身份；库存不能将旧会话升级为 READY', async () => {
    const id = await fixture(false)
    const replica = await prisma.problemTestSetReplica.findFirstOrThrow({ where: { problemId: id, slot: 'STABLE' } })
    const payload = { replicaId: replica.id, problemId: id, slot: 'STABLE' as const, manifestHash: hash, status: 'ready' as const, verifiedObjectCount: 1, transferredBytes: 1, home }
    await expect(acceptReplicaStatus(session.judgeId, session.connectionId, { ...payload, home: { ...home, processBootId: 'old' } })).rejects.toThrow('REPLICA_SESSION_STALE')
    await acceptReplicaStatus(session.judgeId, session.connectionId, payload)
    expect(await prisma.problemTestSetReplica.findUnique({ where: { id: replica.id } })).toMatchObject({ status: 'READY', readyConnectionId: session.connectionId, readyProcessBootId: session.processBootId, readyDataVolumeId: home.dataVolumeId })
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { connectionId: 'new-session', processBootId: 'new-boot' } })
    await reconcileReplicaInventory(session.judgeId, 'new-session', { complete: true, replicas: [payload] })
    expect(await prisma.problemTestSetReplica.findUnique({ where: { id: replica.id } })).toMatchObject({ readyConnectionId: session.connectionId, readyProcessBootId: session.processBootId })
  })
  it('真实服务走通 Quote、持久预留、同步计划、READY、执行和回执结算', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'home-flow-')), previous = process.env.TESTDATA_DIR
    process.env.TESTDATA_DIR = root
    const messages: Array<{ type: string; payload: any }> = []
    let connectionId: string | undefined
    try {
      const manifest = await createJudgeDatasetManifest({ schemaVersion: 1, problemId: crypto.randomUUID(), slot: 'STABLE', graphHash: hash,
        judgeConfigHash: hash, files: [{ logicalName: '1.in', role: 'input', objectSha256: hash, size: 1 }] })
      const id = await fixture(false, manifest)
      await prisma.problemTestSetReplica.deleteMany({ where: { problemId: id } })
      await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { connected: false } })
      const boot = crypto.randomUUID()
      connectionId = await registerReplicaNode({ judgeId: session.judgeId, judgeVersion: '1.1.0', protocolVersion: 3, languages: [...session.languages],
        capabilities: ['judge', 'hack', 'data_generation', 'candidate_evaluation', 'judge_program_verification', 'quality_evaluation_verification', 'dataset_replication_v1', 'single_home_capacity_v1', 'execution_profile_v1'],
        processBootId: boot }, value => messages.push(value as { type: string; payload: any }))
      const scope = { ...session, connectionId, processBootId: boot }
      const identity = { ...home, connectionId, processBootId: boot }
      const report = (seq: string) => ({ connectionId, processBootId: boot, dataVolumeId: home.dataVolumeId, dataMount: '/data',
        reportSeq: seq, totalBytes: String(100n * GIB), availableBytes: String(90n * GIB), datasetUsedBytes: '0',
        availableInodes: '1000', writable: true, healthy: true, unsettledReservations: [], execution: executionProfileFixture })
      await acceptHomeCapacityReport(session.judgeId, connectionId, report('1'))
      await persistDatasetManifest(manifest)
      await dispatchReplicaPlans()
      expect(messages.find(message => message.type === 'capacity_quote_request')?.payload).toMatchObject({ manifest, home: identity })
      await acceptHomeDatasetQuote(session.judgeId, connectionId, { quoteId: 'flow-quote', problemId: id, manifestHash: manifest.manifestHash,
        homeEpoch: '1', connectionId, processBootId: boot, dataVolumeId: home.dataVolumeId, reportSeq: '1',
        expiresAt: Date.now() + 30_000, missingBytes: '1', largestMissingObjectBytes: '1', metadataBytes: '67117056', peakBytes: '67117058' })
      await dispatchReplicaPlans()
      const plan = messages.find(message => message.type === 'dataset_sync_plan')?.payload
      expect(plan).toMatchObject({ problemId: id, home: identity, manifest, reservedPeakBytes: '67117058' })
      expect(plan.reservationToken).toBeTypeOf('string')
      expect(plan.operationId).toBe('sync:' + plan.reservationToken)
      await acceptReplicaStatus(session.judgeId, connectionId, { ...plan, manifestHash: manifest.manifestHash,
        status: 'ready', verifiedObjectCount: 1, transferredBytes: 1 })
      const queued = await submission(id)
      await prisma.judgeRun.update({ where: { id: queued.judgeRunId }, data: { testSetManifestHash: manifest.manifestHash } })
      expect(await claimNextQueuedSubmission(session.judgeId, scope)).toMatchObject({ ...queued, home: identity })
      expect(await finalizeOwnedJudgeAttempt({ ...queued, judgeId: session.judgeId, home: identity, session: scope,
        projection: { result: 'accepted', score: 100 } })).not.toBeNull()
      await settleHomeCapacityReservation(session.judgeId, connectionId, { reservationToken: plan.reservationToken,
        operationId: plan.operationId, disposition: 'completed', writesStopped: true, temporaryFilesAccounted: true, report: report('2') })
      expect(await prisma.problemTestSetReplica.findUnique({ where: { id: plan.replicaId } })).toMatchObject({ status: 'READY', reservationState: 'RELEASED' })
    } finally {
      if (connectionId) await disconnectReplicaNode(session.judgeId, connectionId)
      if (previous === undefined) delete process.env.TESTDATA_DIR; else process.env.TESTDATA_DIR = previous
      await fs.rm(root, { recursive: true, force: true })
    }
  })
  it('重连仅重新授权原 token；额度不释放，旧回执拒绝，新回执可重放', async () => {
    const id = await fixture(false)
    const replica = await prisma.problemTestSetReplica.findFirstOrThrow({ where: { problemId: id, slot: 'STABLE' } })
    const token = crypto.randomUUID()
    await prisma.problemTestSetReplica.update({ where: { id: replica.id }, data: { reservationToken: token,
      reservationState: 'HELD', reservedBytes: 100n, reservedAt: new Date(), reservationConnectionId: session.connectionId,
      reservationProcessBootId: session.processBootId, reservationDataVolumeId: home.dataVolumeId, reservationReportSeq: 1n } })
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { connectionId: 'resumed-session', processBootId: 'resumed-boot' } })
    const report = (seq: string, held: string[]) => ({ connectionId: 'resumed-session', processBootId: 'resumed-boot',
      dataVolumeId: home.dataVolumeId, dataMount: '/data', reportSeq: seq, totalBytes: String(100n * GIB),
      availableBytes: String(90n * GIB), datasetUsedBytes: '1', availableInodes: '1000', writable: true, healthy: true,
      unsettledReservations: held })
    expect(await acceptHomeCapacityReport(session.judgeId, 'resumed-session', report('2', [token]))).toMatchObject({ resumedReservationCount: 1 })
    expect(await prisma.problemTestSetReplica.findUnique({ where: { id: replica.id } })).toMatchObject({
      reservationToken: token, reservedBytes: 100n, reservationState: 'HELD', reservationConnectionId: 'resumed-session', reservationProcessBootId: 'resumed-boot' })
    const receipt = { reservationToken: token, operationId: 'sync:' + token, disposition: 'completed',
      writesStopped: true, temporaryFilesAccounted: true, report: report('3', []) }
    await expect(settleHomeCapacityReservation(session.judgeId, session.connectionId,
      { ...receipt, report: { ...receipt.report, connectionId: session.connectionId, processBootId: session.processBootId } })).rejects.toThrow('CAPACITY_SESSION_STALE')
    expect(await settleHomeCapacityReservation(session.judgeId, 'resumed-session', receipt)).toMatchObject({ reused: false })
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { connectionId: 'third-session', processBootId: 'third-boot' } })
    expect(await settleHomeCapacityReservation(session.judgeId, 'third-session',
      { ...receipt, report: { ...receipt.report, connectionId: 'third-session', processBootId: 'third-boot' } })).toMatchObject({ reused: true })
    expect(await prisma.problemTestSetReplica.count({ where: { reservationToken: token, reservationState: 'RELEASED' } })).toBe(1)
  })
  it('切回 observe 不能放行已固化 Home 的旧会话结果', async () => {
    const id = await fixture()
    process.env.JUDGE_HOME_MODE = 'observe'
    expect(await prisma.$transaction(tx => executionResultOwned(tx, { problemId: id, judgeId: session.judgeId, storedHome: home, resultHome: home }))).toBe(false)
    expect(await prisma.$transaction(tx => executionResultOwned(tx, { problemId: id, judgeId: session.judgeId, storedHome: null, resultHome: undefined }))).toBe(true)
  })
  it.each(['submission', 'hack', 'data_generation', 'candidate_evaluation', 'judge_program_verification', 'quality_evaluation_verification'] as const)(
    '%s 的真实行仅由当前尝试续租且不复活过期租约', async taskType => {
      const id = await fixture(); await lanes(id)
      const now = new Date(), future = new Date(now.getTime() + 60_000)
      let task: ExecutionTask = { taskType, taskId: '', fencingToken: 'lease-fence', home, dataset: { slot: 'STABLE', manifestHash: hash } }
      const target: Record<string, { model: any; id: string }> = {
        hack: { model: prisma.problemHackAttempt, id: 'hack-job' },
        data_generation: { model: prisma.problemDataGenerationJob, id: 'generation-job' },
        candidate_evaluation: { model: prisma.candidateEvaluationRun, id: 'candidate-run' },
        judge_program_verification: { model: prisma.problemJudgeProgramVerificationJob, id: 'program-job' },
        quality_evaluation_verification: { model: prisma.qualityEvaluationJob, id: 'quality-job' },
      }
      let model: any, rowId: string, leaseField = 'leaseExpiresAt'
      if (taskType === 'submission') {
        const queued = await submission(id)
        expect(await claimNextQueuedSubmission(session.judgeId, session)).not.toBeNull()
        task = { ...task, taskId: String(queued.submissionId), judgeAttemptId: queued.judgeAttemptId, fencingToken: queued.fencingToken }
        model = prisma.judgeAttempt; rowId = queued.judgeAttemptId; leaseField = 'leaseUntil'
      } else {
        const selected = target[taskType]; model = selected.model; rowId = selected.id
        task.taskId = rowId
        if (taskType === 'quality_evaluation_verification') {
          leaseField = 'verificationLeaseExpiresAt'
          await model.update({ where: { id: rowId }, data: { verificationStatus: 'running', verificationJudgeId: session.judgeId,
            verificationFencingToken: task.fencingToken, verificationHomeIdentity: home, verificationLeaseExpiresAt: future } })
        } else {
          await model.update({ where: { id: rowId }, data: { status: taskType === 'hack' ? 'judging' : 'running',
            judgeId: session.judgeId, fencingToken: task.fencingToken, homeIdentity: home, leaseExpiresAt: future } })
        }
      }
      const deadline = await prisma.$transaction(tx => initializeExecutionLease(tx, task, session.judgeId, session, 600_000, now))
      expect(deadline).toBe(now.getTime() + 600_000)
      expect(await prisma.platformAuditLog.count({ where: { action: 'JUDGE_DATASET_EXECUTION_CLAIM' } })).toBe(['submission', 'hack', 'candidate_evaluation', 'quality_evaluation_verification'].includes(taskType) ? 1 : 0)
      expect(await prisma.$transaction(tx => initializeExecutionLease(tx, task, session.judgeId, session, 900_000, now))).toBe(deadline)
      const progress = { ...task, sequence: 1 }
      const renew = (input: typeof progress, at = now, owner = session) => prisma.$transaction(tx => renewExecutionLease(tx, input, owner.judgeId, owner, at))
      expect(await renew({ ...progress, fencingToken: 'old-fence' })).toBe(false)
      expect(await renew(progress, now, { ...session, connectionId: 'old-session' })).toBe(false)
      expect(await renew(progress, new Date(now.getTime() + 30_000))).toBe(true)
      expect((await model.findUnique({ where: { id: rowId } }))[leaseField].getTime()).toBe(now.getTime() + 150_000)
      await model.update({ where: { id: rowId }, data: { [leaseField]: future } })
      expect(await renew(progress, new Date(now.getTime() + 60_001))).toBe(false)
      await model.update({ where: { id: rowId }, data: { [leaseField]: new Date(now.getTime() + 700_000) } })
      expect(await renew(progress, new Date(deadline!))).toBe(false)
    },
  )
  it('同一 Home 会话下 Hack 重领后旧 fence 不能完成新尝试', async () => {
    const id = await fixture(); await lanes(id)
    await prisma.problemHackAttempt.update({ where: { id: 'hack-job' }, data: {
      status: 'judging', judgeId: session.judgeId, fencingToken: 'new-hack-fence', homeIdentity: home,
    } })
    const payload = { hackAttemptId: 'hack-job', home, outcome: 'rejected' as const }
    await finalizeHackResult({ ...payload, fencingToken: 'old-hack-fence' }, { judgeId: session.judgeId, session })
    expect(await prisma.problemHackAttempt.findUnique({ where: { id: 'hack-job' } })).toMatchObject({ status: 'judging', finishedAt: null })
    await finalizeHackResult({ ...payload, fencingToken: 'new-hack-fence' }, { judgeId: session.judgeId, session })
    expect(await prisma.problemHackAttempt.findUnique({ where: { id: 'hack-job' } })).toMatchObject({ status: 'rejected' })
  })
  it('超过持久化墙钟后正常提交也不能计分', async () => {
    const id = await fixture(), queued = await submission(id)
    await claimNextQueuedSubmission(session.judgeId, session)
    await prisma.judgeAttempt.update({ where: { id: queued.judgeAttemptId }, data: { executionDeadlineAt: new Date(Date.now() - 1) } })
    expect(await finalizeOwnedJudgeAttempt({ ...queued, judgeId: session.judgeId, home, session, projection: { result: 'accepted', score: 100 } })).toBeNull()
    expect(await prisma.judgeRun.findUnique({ where: { id: queued.judgeRunId } })).toMatchObject({ status: 'RUNNING', result: null, score: null })
  })
  it.each([true, false])('普通提交租约过期=%s 时按真实租约决定是否计分', async expired => {
    const id = await fixture(), queued = await submission(id)
    await claimNextQueuedSubmission(session.judgeId, session)
    await prisma.judgeAttempt.update({ where: { id: queued.judgeAttemptId }, data: {
      executionDeadlineAt: new Date(Date.now() + 600_000), leaseUntil: new Date(Date.now() + (expired ? -1 : 60_000)),
    } })
    const result = await finalizeOwnedJudgeAttempt({ ...queued, judgeId: session.judgeId, home, session, projection: { result: 'accepted', score: 100 } })
    if (expired) {
      expect(result).toBeNull()
      expect(await prisma.judgeRun.findUnique({ where: { id: queued.judgeRunId } })).toMatchObject({ status: 'RUNNING', score: null })
    } else {
      expect(result).not.toBeNull()
      expect(await prisma.judgeRun.findUnique({ where: { id: queued.judgeRunId } })).toMatchObject({ score: 100 })
    }
  })
  it('任务进度拒绝非法身份及序号类型', () => {
    const progress = { taskType: 'hack', taskId: 'hack', fencingToken: 'fence', sequence: 1 }
    expect(validTaskProgress(progress)).toBe(true)
    for (const change of [{ taskType: 'toString' }, { sequence: 0 }, { sequence: NaN }, { sequence: 1.5 }, { fencingToken: '' }, { taskId: '' }]) {
      expect(validTaskProgress({ ...progress, ...change })).toBe(false)
    }
    expect(validTaskProgress({ ...progress, taskType: 'submission' })).toBe(false)
  })
  it('墙钟随测试点限时及数量增长且不超过24小时', () => {
    const ordinary = { taskType: 'submission', config: { time: '1s', cases: [{ input: '1.in', output: '1.out' }] } }
    expect(executionWallBudget(ordinary)).toBeGreaterThan(120_000)
    expect(executionWallBudget({ ...ordinary, config: { time: '120s', cases: Array.from({ length: 100 }, () => ({})) } })).toBeGreaterThan(executionWallBudget(ordinary))
    expect(executionWallBudget({ ...ordinary, config: { time: '3600s', cases: Array.from({ length: 1000 }, () => ({})) } })).toBe(24 * 60 * 60_000)
  })

})
