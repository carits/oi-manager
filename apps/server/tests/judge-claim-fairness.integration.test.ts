import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { executionProfileFixture } from './judge-execution-profile.fixture'
import { captureExecutionHome, type JudgeExecutionSession } from '../src/modules/judge/application/judge-home-execution.service'
import { claimNextQueuedSubmission } from '../src/modules/judge/application/judge-run.service'
import { claimNextQueuedHack } from '../src/ws/judge'
import { claimJudgeProgramVerificationJob } from '../src/modules/problem/problem.judge-program.service'
import { claimDataGenerationJob } from '../src/modules/problem/problem.data-generation.service'
import { claimCandidateEvaluationRun } from '../src/modules/problem/problem.candidate-evaluation.service'
import { claimQualityVerificationJob } from '../src/modules/problem/problem.quality.service'
import { ingestTestdataObject } from '../src/modules/problem/problem.testset-slot.service'

const database = 'oi_manager_single_home_v3_test_20261008'
const root = process.env.CLAIM_FAIRNESS_TEST_ROOT || ''
const url = new URL(process.env.TEST_DATABASE_URL || 'postgresql://invalid')
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/' + database
  || url.searchParams.get('schema') !== 'e2e' || process.env.DATABASE_URL !== url.toString()
  || path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith('oi-v3-claim-')
  || process.env.TESTDATA_DIR !== root) throw new Error('禁止非指定隔离PG/临时目录')
const session: JudgeExecutionSession = { judgeId: 'claim-home', connectionId: 'claim-session', processBootId: 'claim-boot', languages: ['cpp17', 'python3'] }
const home = { homeJudgeId: session.judgeId, homeEpoch: '1', connectionId: session.connectionId, processBootId: session.processBootId, dataVolumeId: 'claim-volume' }
const hash = 'a'.repeat(64), gib = 1024n ** 3n
const source = 'int main(){}', sourceHash = crypto.createHash('sha256').update(source).digest('hex')
let tables = ''
async function isolation() {
  const [scope] = await prisma.$queryRawUnsafe<Array<{ database: string; schema: string }>>('SELECT current_database() AS database, current_schema() AS schema')
  if (scope.database !== database || scope.schema !== 'e2e' || await fs.realpath(root) !== root) throw new Error('隔离身份不匹配')
}
async function clear() {
  await isolation()
  if (!tables) throw new Error('禁止清理未核验schema')
  await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
}
beforeAll(async () => {
  await isolation()
  const [migration] = await prisma.$queryRawUnsafe<Array<{ checksum: string }>>(
    'SELECT checksum FROM "_prisma_migrations" WHERE migration_name = $1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL', '20261009123000_judge_execution_profile')
  const sql = await fs.readFile(path.resolve(__dirname, '../prisma/migrations/20261009123000_judge_execution_profile/migration.sql'))
  expect(migration?.checksum).toBe(crypto.createHash('sha256').update(sql).digest('hex'))
  const names = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>("SELECT tablename FROM pg_tables WHERE schemaname = 'e2e' AND tablename <> '_prisma_migrations'")
  tables = names.map(row => '"e2e"."' + row.tablename.replaceAll('"', '""') + '"').join(', ')
})
beforeEach(async () => { await clear(); process.env.JUDGE_HOME_MODE = 'strict'; process.env.JUDGE_DATA_MODE = 'replicated' })
afterAll(async () => {
  try { if (tables) await clear() }
  finally { await prisma.$disconnect(); console.info('[claim-pg] retained-root=' + root) }
})
async function fixture(mode: 'acm' | 'oi' = 'acm') {
  const id = crypto.randomUUID(), now = new Date()
  await prisma.user.create({ data: { id, username: id, passwordHash: 'isolated', role: 'user' } })
  await prisma.problem.create({ data: { id, platform: 'carits', problemId: id, title: '领取公平性隔离夹具', ownerId: id } })
  await prisma.judgeNode.create({ data: {
    judgeId: session.judgeId, enabled: true, connected: true, connectionId: session.connectionId, processBootId: session.processBootId,
    protocolVersion: 3, capabilities: ['single_home_capacity_v1', 'dataset_replication_v1', 'execution_profile_v1', 'task_progress_v1'],
    executionProfile: { ...executionProfileFixture, languages: ['cpp17'] }, lastSeenAt: now,
    expectedDataVolumeId: home.dataVolumeId, expectedDataMount: '/data', reportedDataVolumeId: home.dataVolumeId, reportedDataMount: '/data',
    reportedConnectionId: session.connectionId, reportedProcessBootId: session.processBootId,
    datasetBudgetBytes: 70n * gib, physicalReserveBytes: 5n * gib, runtimeScratchReserveBytes: 2n * gib,
    effectiveJudgeSlots: 8, budgetApprovedAt: now, budgetApprovedBy: id,
    capacityReportSeq: 1n, capacityReportedAt: now, reportedTotalBytes: 100n * gib, reportedAvailableBytes: 90n * gib,
    reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n, capacityWritable: true, capacityHealthy: true,
  } })
  await prisma.problemJudgeHome.create({ data: { problemId: id, judgeId: session.judgeId, assignedBy: id, reason: '领取隔离测试' } })
  for (const slot of ['STABLE', 'EVOLVING'] as const) {
    await prisma.problemTestSetSlot.create({ data: { problemId: id, slot, mode, source: 'isolated',
      judgeConfig: 'mode: ' + mode + '\ncases: []\nsubtasks: []\n', judgeConfigHash: hash, graphHash: hash,
      datasetManifestHash: hash, materializedPath: 'isolated', fencingToken: 1 } })
    await prisma.problemTestSetReplica.create({ data: {
      judgeId: session.judgeId, problemId: id, slot, manifestHash: hash, graphHash: hash, homeEpoch: 1n,
      expectedObjectCount: 1, expectedBytes: 1n, verifiedObjectCount: 1, status: 'READY', readyAt: now, heartbeatAt: now,
      readyConnectionId: session.connectionId, readyProcessBootId: session.processBootId, readyDataVolumeId: home.dataVolumeId,
    } })
  }
  return id
}
async function program(problemId: string, kind: string, language = 'cpp17', lifecycle = 'active') {
  const programId = crypto.randomUUID(), versionId = crypto.randomUUID(), fixtureId = crypto.randomUUID()
  await prisma.problemJudgeProgram.create({ data: { id: programId, problemId, kind, name: programId, language, createdBy: problemId } })
  await prisma.problemJudgeProgramVersion.create({ data: { id: versionId, programId, problemId, versionNumber: 1, language,
    source, sourceSha256: sourceHash, compileStatus: lifecycle === 'draft' ? 'pending' : 'passed', lifecycleStatus: lifecycle, createdBy: problemId } })
  await prisma.problemJudgeProgram.update({ where: { id: programId }, data: { currentVersionId: versionId } })
  await prisma.problemJudgeProgramFixtureSet.create({ data: { id: fixtureId, problemId, programId, revision: 1, fixtures: [], fixtureHash: hash, createdBy: problemId } })
  return { programId, versionId, fixtureId }
}
async function submission(problemId: string, blocked: boolean, index: number) {
  const submission = await prisma.submission.create({ data: { userId: problemId, problemInternalId: problemId, oj: 'carits', problemId,
    language: 'cpp17', code: source, codeLength: source.length, submitMethod: 'local', submitScope: 'problem' } })
  const runId = crypto.randomUUID(), attemptId = crypto.randomUUID()
  await prisma.judgeRun.create({ data: { id: runId, submissionId: submission.id, runNumber: 1, runType: 'NORMAL',
    testSetSlot: 'STABLE', testSetManifestHash: hash, judgeConfigSnapshot: blocked ? 'memory: 1GB' : 'memory: 256MB' } })
  await prisma.judgeAttempt.create({ data: { id: attemptId, judgeRunId: runId, attemptNumber: 1, fencingToken: crypto.randomUUID(), createdAt: new Date(index + 1) } })
  await prisma.judgeRun.update({ where: { id: runId }, data: { currentAttemptId: attemptId } })
  await prisma.submission.update({ where: { id: submission.id }, data: { currentJudgeRunId: runId } })
  return { submissionId: submission.id, judgeAttemptId: attemptId }
}
async function corpus(problemId: string, language: string, mixed = false) {
  const corpusId = crypto.randomUUID()
  await prisma.wrongCorpusRevision.create({ data: { id: corpusId, problemId, revisionNumber: language === 'python3' ? 1 : 2, status: 'active' } })
  for (const [i, lang] of (mixed ? [language, 'python3'] : [language]).entries()) {
    const sampleId = crypto.randomUUID(), clusterId = crypto.randomUUID()
    const code = await prisma.submission.create({ data: { userId: problemId, oj: 'carits', problemId, language: lang, code: source, codeLength: source.length, submitMethod: 'local', submitScope: 'problem' } })
    await prisma.wrongSolutionSample.create({ data: { id: sampleId, problemId, source: 'submission', submissionId: code.id,
      language: lang, sourceSha256: sourceHash, executionFingerprint: sampleId, status: 'active' } })
    await prisma.wrongBehaviorCluster.create({ data: { id: clusterId, problemId, corpusRevisionId: corpusId, representativeSampleId: sampleId,
      behaviorHash: clusterId, subtaskIds: '[1]', status: 'active', partition: 'evaluation', weight: 10 - i } })
  }
  return corpusId
}
async function candidate(problemId: string) {
  const input = await ingestTestdataObject(problemId, Buffer.from('1\n')), output = await ingestTestdataObject(problemId, Buffer.from('2\n'))
  const id = crypto.randomUUID()
  await prisma.testcaseCandidate.create({ data: { id, problemId, createdBy: problemId, inputObjectId: input.id, outputObjectId: output.id,
    inputSha256: input.sha256, outputSha256: output.sha256, inputSize: 2, outputSize: 2, inputFileName: '1.in', outputFileName: '1.out',
    affectedSubtaskIds: '[1]', baseSlot: 'EVOLVING', baseGraphHash: hash, baseFencingToken: 1 } })
  return id
}

const lanes = ['submission', 'hack', 'generation', 'candidate', 'quality', 'program'] as const
type Lane = typeof lanes[number]
async function queue(lane: Lane) {
  const problemId = await fixture(lane === 'candidate' ? 'oi' : 'acm')
  const ids: string[] = []
  if (lane === 'submission') {
    let last: Awaited<ReturnType<typeof submission>> | undefined
    for (let i = 0; i <= 65; i++) { last = await submission(problemId, i < 65, i); ids.push(last.judgeAttemptId) }
    return { claim: () => claimNextQueuedSubmission(session.judgeId, session), expected: last!,
      blocked: () => prisma.judgeAttempt.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
      untouched: { state: 'QUEUED', homeIdentity: null, claimedAt: null, attemptNumber: 1 } }
  }
  if (lane === 'hack') {
    await prisma.problemHackConfig.create({ data: { id: crypto.randomUUID(), problemId, enabled: true, standardSource: source, validatorSource: source, updatedBy: problemId } })
    for (let i = 0; i <= 65; i++) {
      const id = crypto.randomUUID(); ids.push(id)
      await prisma.user.create({ data: { id, username: id, passwordHash: 'isolated', role: 'user' } })
      await prisma.problemHackAttempt.create({ data: { id, problemId, userId: id, inputMode: i < 65 ? 'generator' : 'data', inputData: '1',
        ...(i < 65 ? { generatorSource: 'print(1)', generatorLanguage: 'python3' } : {}),
        hackSource: source, hackLanguage: 'cpp17', hackConfigRevision: 1, judgeConfigHash: hash, createdAt: new Date(i + 1) } })
    }
    return { claim: () => claimNextQueuedHack(session.judgeId, session), expected: { hackAttemptId: ids[65], home },
      blocked: () => prisma.problemHackAttempt.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
      untouched: { status: 'queuing', homeIdentity: null, fencingToken: null, testSetReaderId: null, judgeStarted: null } }
  }
  if (lane === 'program') {
    const unsupported = await program(problemId, 'generator', 'python3', 'draft'), supported = await program(problemId, 'generator', 'cpp17', 'draft')
    for (let i = 0; i <= 65; i++) {
      const id = crypto.randomUUID(); ids.push(id); const p = i < 65 ? unsupported : supported
      await prisma.problemJudgeProgramVerificationJob.create({ data: { id, problemId, programId: p.programId, versionId: p.versionId,
        fixtureSetId: p.fixtureId, mode: 'compile', createdBy: problemId, createdAt: new Date(i + 1) } })
    }
    return { claim: () => claimJudgeProgramVerificationJob(session.judgeId, session), expected: { jobId: ids[65], home },
      blocked: () => prisma.problemJudgeProgramVerificationJob.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
      untouched: { status: 'queued', homeIdentity: null, fencingToken: null, attemptCount: 0 } }
  }
  if (lane === 'generation') {
    const std = await program(problemId, 'standard'), validator = await program(problemId, 'validator')
    for (let i = 0; i <= 65; i++) {
      const id = crypto.randomUUID(); ids.push(id)
      await prisma.problemDataGenerationJob.create({ data: { id, problemId, createdBy: problemId, standardVersionId: std.versionId, validatorVersionId: validator.versionId,
        config: { sourceMode: 'generator', generator: { language: i < 65 ? 'python3' : 'cpp17', source } }, createdAt: new Date(i + 1) } })
    }
    return { claim: () => claimDataGenerationJob(session.judgeId, session), expected: { jobId: ids[65], home, generator: { language: 'cpp17' } },
      blocked: () => prisma.problemDataGenerationJob.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
      untouched: { status: 'queued', homeIdentity: null, fencingToken: null, reservedCredits: 0, testSetReaderId: null } }
  }
  if (lane === 'candidate') {
    const candidateId = await candidate(problemId), unsupported = await corpus(problemId, 'python3'), supported = await corpus(problemId, 'cpp17')
    for (let i = 0; i <= 65; i++) {
      const id = crypto.randomUUID(); ids.push(id)
      await prisma.candidateEvaluationRun.create({ data: { id, problemId, candidateId, corpusRevisionId: i < 65 ? unsupported : supported, stage: 'l1', createdAt: new Date(i + 1) } })
    }
    return { claim: () => claimCandidateEvaluationRun(session.judgeId, session), expected: { runId: ids[65], home, samples: [{ language: 'cpp17' }] },
      blocked: () => prisma.candidateEvaluationRun.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
      untouched: { status: 'queued', homeIdentity: null, fencingToken: null, attempts: 0, executionCount: 0, testSetReaderId: null } }
  }
  const std = await program(problemId, 'standard'), validator = await program(problemId, 'validator'), corpusId = await corpus(problemId, 'cpp17')
  for (let i = 0; i <= 65; i++) {
    const id = crypto.randomUUID(); ids.push(id)
    await prisma.qualityEvaluationJob.create({ data: { id, problemId, slot: 'EVOLVING', graphHash: hash, corpusRevisionId: corpusId,
      qualityRuleVersion: 'isolated', ruleConfig: {}, inputHash: crypto.createHash('sha256').update(id).digest('hex'),
      featureSchemaHash: hash, solutionProfileSchemaHash: hash, checkerHash: hash, judgeConfigHash: hash, createdBy: problemId,
      standardVersionId: std.versionId, validatorVersionId: validator.versionId, queuedAt: new Date(i + 1),
      inputSnapshot: { testSet: { slot: 'EVOLVING', mode: 'acm', graphHash: hash, judgeConfigHash: hash, judgeConfig: 'mode: acm\ncases: []',
        materializedPath: 'isolated', fencingToken: 1, datasetManifestHash: hash,
        portableJudgeConfig: { mode: 'acm', cases: [], ...(i < 65 ? { checker: { language: 'python3', code: 'print(1)' } } : {}) } },
        programs: { standardSourceSha256: sourceHash, validatorSourceSha256: sourceHash }, checker: { configured: true }, cases: [], subtasks: [] },
    } })
  }
  return { claim: () => claimQualityVerificationJob(session.judgeId, session), expected: { jobId: ids[65], home },
    blocked: () => prisma.qualityEvaluationJob.findMany({ where: { id: { in: ids.slice(0, 65) } } }),
    untouched: { status: 'QUEUED', verificationStatus: 'pending', verificationHomeIdentity: null, verificationAttempts: 0, verificationReport: null, testSetReaderId: null } }
}
describe('真实PG六lane公平扫描和完整实际程序语言准入', () => {
  it.each(lanes)('%s：65条同Home不支持任务不阻塞第66条，原队列/尝试/额度保留', async lane => {
    const f = await queue(lane)
    expect(await f.claim()).toMatchObject(f.expected)
    const blocked = await f.blocked()
    expect(blocked).toHaveLength(65)
    for (const row of blocked) expect(row).toMatchObject(f.untouched)
    expect(await prisma.problemJudgeHome.count()).toBe(1)
    expect(await prisma.judgeAttempt.count()).toBe(lane === 'submission' ? 66 : 0)
    expect(await prisma.problemTestSetReader.count()).toBe(['hack', 'generation', 'candidate', 'quality'].includes(lane) ? 1 : 0)
  })
  it.each(['checker', 'interactor', 'manager'])('profile允许但当前注册session缺%s语言，不能领取', async kind => {
    const problemId = await fixture()
    await prisma.judgeNode.update({ where: { judgeId: session.judgeId }, data: { executionProfile: { ...executionProfileFixture } } })
    expect(await prisma.$transaction(tx => captureExecutionHome(tx, {
      problemId, judgeId: session.judgeId, session: { ...session, languages: ['cpp17'] },
      config: { [kind]: { language: 'python3', code: 'print(1)' } },
    }))).toBeNull()
    expect(await prisma.problemTestSetReader.count()).toBe(0)
  })
  it('Candidate仅准入预算实际选中的solution，未选中的不支持语言不阻塞', async () => {
    const problemId = await fixture('oi'), candidateId = await candidate(problemId), corpusId = await corpus(problemId, 'cpp17', true)
    await prisma.candidateEvaluationRun.create({ data: { id: 'bounded-candidate', problemId, candidateId, corpusRevisionId: corpusId, stage: 'l1', budgetCredits: 1 } })
    expect(await claimCandidateEvaluationRun(session.judgeId, session)).toMatchObject({ runId: 'bounded-candidate', samples: [{ language: 'cpp17' }] })
  })
  it('Program preflight必须准入实际integration validator语言，不消耗compile尝试', async () => {
    const problemId = await fixture(), p = await program(problemId, 'generator', 'cpp17', 'compiled')
    await program(problemId, 'validator', 'python3'); await program(problemId, 'standard')
    await prisma.problemJudgeProgramVerificationJob.create({ data: { id: 'integration-language', problemId, programId: p.programId,
      versionId: p.versionId, fixtureSetId: p.fixtureId, mode: 'preflight', createdBy: problemId } })
    expect(await claimJudgeProgramVerificationJob(session.judgeId, session)).toBeNull()
    expect(await prisma.problemJudgeProgramVerificationJob.findUniqueOrThrow({ where: { id: 'integration-language' } })).toMatchObject({ status: 'queued', attemptCount: 0, homeIdentity: null })
  })
})
