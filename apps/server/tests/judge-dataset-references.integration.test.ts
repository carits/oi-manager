import crypto from 'node:crypto'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { createJudgeDatasetManifest, type JudgeDatasetReplicaInventoryEntry } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import { collectDatasetReferences } from '../src/modules/judge/application/judge-dataset-references.service'
import { recordDatasetExecutionClaim } from '../src/modules/judge/application/judge-task-pin-recovery.service'
import { registerReplicaNode, reconcileReplicaInventory, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'

const judgeId = 'refs-home', connectionId = 'refs-session'
const references = { connectionId, processBootId: crypto.randomUUID(), dataVolumeId: 'refs-volume', taskPins: [] }
const hash = (letter: string) => letter.repeat(64)
let tables = '', problemId: string, inventory: JudgeDatasetReplicaInventoryEntry[]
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
  await isolation(); await prisma.$executeRawUnsafe('TRUNCATE TABLE ' + tables + ' RESTART IDENTITY CASCADE')
  problemId = crypto.randomUUID()
  await prisma.user.create({ data: { id: problemId, username: problemId, role: 'user', passwordHash: 'isolation-only' } })
  await prisma.problem.create({ data: { id: problemId, platform: 'carits', problemId, title: '引用保护夹具', ownerId: problemId } })
  await prisma.judgeNode.create({ data: { judgeId, connected: true, connectionId, processBootId: references.processBootId,
    capabilities: ['dataset_references_v1'], lastSeenAt: new Date(), capacityHealthy: true, capacityWritable: true,
    expectedDataVolumeId: references.dataVolumeId, reportedDataVolumeId: references.dataVolumeId,
    protocolVersion: 3, capacityReportSeq: 1n, capacityReportedAt: new Date(), reportedConnectionId: connectionId,
    reportedProcessBootId: references.processBootId, reportedDataMount: '/data', reportedTotalBytes: 100n,
    reportedAvailableBytes: 90n, reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n } })
  await prisma.problemJudgeHome.create({ data: { problemId, judgeId, assignedBy: problemId, reason: '隔离引用测试' } })
  inventory = []
  for (const slot of ['STABLE', 'EVOLVING'] as const) {
    const currentHash = hash(slot === 'STABLE' ? 'a' : 'c'), oldHash = hash(slot === 'STABLE' ? 'b' : 'd')
    await prisma.problemTestSetSlot.create({ data: { problemId, slot, mode: 'acm', source: 'isolated', judgeConfig: 'mode: acm',
      judgeConfigHash: hash('e'), graphHash: hash('1'), datasetManifestHash: currentHash, materializedPath: 'isolated', fencingToken: 2 } })
    for (const manifestHash of [currentHash, oldHash]) {
      const id = crypto.randomUUID()
      await prisma.problemTestSetReplica.create({ data: { id, problemId, judgeId, slot, manifestHash, graphHash: manifestHash === currentHash ? hash('1') : hash('2'),
        expectedObjectCount: 0, expectedBytes: 0n, homeEpoch: 1n, status: manifestHash === currentHash ? 'READY' : 'STALE',
        readyAt: new Date(), heartbeatAt: new Date(), readyConnectionId: connectionId,
        readyProcessBootId: references.processBootId, readyDataVolumeId: references.dataVolumeId } })
      inventory.push({ replicaId: id, problemId, slot, manifestHash, status: manifestHash === currentHash ? 'ready' : 'stale' })
    }
  }
})
afterAll(async () => { await prisma.$disconnect() })
const collect = (input: unknown = references, rows = inventory) => collectDatasetReferences(judgeId, connectionId, input, rows, 1)
async function queuedRun(manifestHash = hash('b')) {
  const submission = await prisma.submission.create({ data: { userId: problemId, problemInternalId: problemId,
    oj: 'carits', problemId, language: 'cpp17', code: 'code', codeLength: 4, submitMethod: 'local', submitScope: 'problem' } })
  return prisma.judgeRun.create({ data: { id: crypto.randomUUID(), submissionId: submission.id, runNumber: 1, runType: 'NORMAL',
    testSetSlot: 'STABLE', testSetManifestHash: manifestHash } })
}
async function candidate(status: 'ADMITTED' | 'FAILED' = 'ADMITTED') {
  return prisma.testcaseCandidate.create({ data: { id: crypto.randomUUID(), problemId, createdBy: problemId, status,
    baseSlot: 'EVOLVING', baseGraphHash: hash('2'), inputSha256: hash('8'), outputSha256: hash('9'),
    inputSize: 1, outputSize: 1, inputFileName: '1.in', outputFileName: '1.out' } })
}
describe('实际 PostgreSQL 完整数据引用收集', () => {
  it('精确原领取授权可解除当前清单上的停止 pin，但不能删除当前清单', async () => {
    const run = await queuedRun(hash('a'))
    const home = { homeJudgeId: judgeId, homeEpoch: '1', connectionId: 'old-session',
      processBootId: 'old-boot', dataVolumeId: references.dataVolumeId }
    const binding = { taskType: 'submission' as const, taskId: String(run.submissionId), judgeAttemptId: 'original-attempt',
      fencingToken: 'original-fence', home }
    const pin = { leaseId: crypto.randomUUID(), problemId, slot: 'STABLE' as const, manifestHash: hash('a'),
      ownerStopped: true, binding, sandboxGenerationId: hash('8'), pinDigest: hash('9') }
    await prisma.judgeRun.update({ where: { id: run.id }, data: { status: 'FINALIZED' } })
    await prisma.judgeAttempt.create({ data: { id: binding.judgeAttemptId, judgeRunId: run.id, attemptNumber: 1,
      state: 'SUCCEEDED', fencingToken: binding.fencingToken, homeIdentity: home } })
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
    await prisma.$transaction(tx => recordDatasetExecutionClaim(tx, pin))
    const result = await collect({ ...references, taskPins: [pin] })
    expect(result.releasedTaskLeaseIds).toEqual([])
    expect(result.releasedTaskPins).toEqual([{ ...pin, ownerStopped: undefined,
      currentHome: { ...home, connectionId, processBootId: references.processBootId } }].map(({ ownerStopped, ...grant }) => grant))
    expect(result.protectedManifestHashes).toContain(hash('a'))
    expect(result.unreferencedManifestHashes).not.toContain(hash('a'))
    await prisma.judgeAttempt.update({ where: { id: binding.judgeAttemptId }, data: { state: 'RUNNING' } })
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
    await prisma.judgeAttempt.update({ where: { id: binding.judgeAttemptId }, data: { state: 'SUCCEEDED' } })
    await prisma.problemTestSetReader.create({ data: { problemId, slot: 'STABLE', ownerType: 'fixture',
      ownerId: 'still-active', fencingToken: 2, expiresAt: new Date(0) } })
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
  })

  it('两槽 current 始终保留，仅明确旧库存进入 unreferenced', async () => {
    const result = await collect()
    expect(result).toMatchObject({ complete: true, sessionId: connectionId, dataVolumeId: references.dataVolumeId,
      protectedManifestHashes: [hash('a'), hash('c')], unreferencedManifestHashes: [hash('b'), hash('d')], releasedTaskLeaseIds: [] })
    expect(result.expiresAt - Date.now()).toBeGreaterThan(40_000)
  })
  it.each(['connected', 'volume', 'boot', 'stale', 'capability', 'unhealthy', 'capacity_stale', 'reported_session', 'reported_boot'])('不确定节点身份 %s 不授权 GC', async kind => {
    await prisma.judgeNode.update({ where: { judgeId }, data: kind === 'connected' ? { connected: false } : kind === 'volume' ? { reportedDataVolumeId: 'wrong' }
      : kind === 'boot' ? { processBootId: 'new-boot' } : kind === 'stale' ? { lastSeenAt: new Date(0) }
      : kind === 'unhealthy' ? { capacityHealthy: false } : kind === 'capacity_stale' ? { capacityReportedAt: new Date(0) }
      : kind === 'reported_session' ? { reportedConnectionId: 'old-session' }
      : kind === 'reported_boot' ? { reportedProcessBootId: 'old-boot' } : { capabilities: [] } })
    await expect(collect()).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('未知、错误归属或重复库存不被当作可删除孤儿', async () => {
    for (const row of [{ ...inventory[0], replicaId: 'unknown' }, { ...inventory[0], problemId: 'wrong' }, { ...inventory[0], status: 'unknown' as any }])
      await expect(collect(references, [row])).rejects.toThrow('DATA_GC_UNCERTAIN')
    await expect(collect(references, [...inventory, inventory[0]])).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('排队与运行提交固定旧清单；完成后才解除', async () => {
    const run = await queuedRun()
    expect((await collect()).protectedManifestHashes).toContain(hash('b'))
    await prisma.judgeRun.update({ where: { id: run.id }, data: { status: 'RUNNING' } })
    expect((await collect()).unreferencedManifestHashes).not.toContain(hash('b'))
    await prisma.judgeRun.update({ where: { id: run.id }, data: { status: 'FINALIZED', result: 'Accepted' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('b'))
  })
  it('未知提交清单使根集合不完整，不能跳过该记录', async () => {
    await queuedRun(hash('f')); await expect(collect()).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('过期 ACTIVE Reader 不自动释放；旧 fence 阻止清理', async () => {
    const reader = await prisma.problemTestSetReader.create({ data: { problemId, slot: 'STABLE', ownerType: 'fixture', ownerId: 'r', fencingToken: 2, expiresAt: new Date(0) } })
    expect((await collect()).protectedManifestHashes).toContain(hash('a'))
    await prisma.problemTestSetReader.update({ where: { id: reader.id }, data: { fencingToken: 1 } })
    await expect(collect()).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('候选本体与评估队列同时保护 graph 和尚未进入清单的对象', async () => {
    const item = await candidate()
    let result = await collect()
    expect(result.protectedManifestHashes).toContain(hash('d'))
    expect(result.protectedObjects).toEqual([{ problemId, sha256: hash('8') }, { problemId, sha256: hash('9') }])
    await prisma.testcaseCandidate.update({ where: { id: item.id }, data: { status: 'FAILED' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('d'))
    await prisma.candidateEvaluationRun.create({ data: { id: 'run', candidateId: item.id, problemId, stage: 'l1' } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
  })
  it('缺失候选关系不能生成“完整”清单', async () => {
    await prisma.candidateEvaluationRun.create({ data: { id: 'orphan-run', candidateId: 'missing', problemId, stage: 'l1' } })
    await expect(collect()).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('Writer 未注册 placement 的已捕获清单和对象仍受保护', async () => {
    const manifest = await createJudgeDatasetManifest({ schemaVersion: 1, problemId, slot: 'EVOLVING', graphHash: hash('3'),
      judgeConfigHash: hash('e'), files: [{ logicalName: '1.in', objectSha256: hash('8'), size: 1, role: 'input' }] })
    const writer = await prisma.problemTestSetWriter.create({ data: { problemId, slot: 'EVOLVING', sourceType: 'fixture', requestHash: 'writer',
      status: 'REPLICATING', datasetManifestHash: manifest.manifestHash, datasetManifest: manifest as any } })
    expect((await collect()).protectedManifestHashes).toContain(manifest.manifestHash)
    expect((await collect()).protectedObjects).toContainEqual({ problemId, sha256: hash('8') })
    await prisma.problemTestSetWriter.update({ where: { id: writer.id }, data: { status: 'SUCCEEDED' } })
    expect((await collect()).protectedManifestHashes).not.toContain(manifest.manifestHash)
  })
  it('正式更新捕获 graph 后即使 Reader 已释放也不能清理', async () => {
    const promotion = await prisma.problemTestSetPromotionJob.create({ data: { problemId, status: 'captured', evolvingGraphHash: hash('2'), evolvingFencingToken: 1 } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
    await prisma.problemTestSetPromotionJob.update({ where: { id: promotion.id }, data: { status: 'succeeded' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('d'))
  })
  it('比赛窗口结束但最终评测未完成时继续保留 Stable', async () => {
    await prisma.contest.create({ data: { id: 'contest', title: '隔离比赛', contestDate: new Date(0), status: 'ended', finalizationStatus: 'JUDGING' } })
    await prisma.contestProblem.create({ data: { id: 'contest-problem', contestId: 'contest', canonicalProblemId: problemId,
      orderIndex: 0, testSetSlot: 'STABLE', testSetGraphHash: hash('2') } })
    expect((await collect()).protectedManifestHashes).toContain(hash('b'))
    await prisma.contest.update({ where: { id: 'contest' }, data: { finalizationStatus: 'FINALIZED' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('b'))
  })
  it('Quality 快照、Hack 与生成任务分别保留原 graph', async () => {
    await prisma.wrongCorpusRevision.create({ data: { id: 'corpus', problemId, revisionNumber: 1 } })
    await prisma.qualityEvaluationJob.create({ data: { id: 'quality', problemId, slot: 'STABLE', graphHash: hash('2'),
      corpusRevisionId: 'corpus', qualityRuleVersion: 'fixture', ruleConfig: {}, inputSnapshot: { testSet: { datasetManifestHash: hash('b') } },
      inputHash: hash('7'), featureSchemaHash: hash('e'), solutionProfileSchemaHash: hash('e'), checkerHash: hash('e'), judgeConfigHash: hash('e'), createdBy: problemId } })
    expect((await collect()).protectedManifestHashes).toContain(hash('b'))
    await prisma.problemHackAttempt.create({ data: { id: 'hack', problemId, userId: problemId, inputMode: 'data', hackSource: 'code', hackLanguage: 'cpp17',
      hackConfigRevision: 1, judgeConfigHash: hash('e'), baseGraphHash: hash('2'), baseSlot: 'EVOLVING', inputSha256: hash('8') } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
    expect((await collect()).protectedObjects).toContainEqual({ problemId, sha256: hash('8') })
    await prisma.problemHackAttempt.update({ where: { id: 'hack' }, data: { status: 'failed' } })
    await prisma.problemDataGenerationJob.create({ data: { id: 'gen', problemId, createdBy: problemId,
      standardVersionId: 'standard', validatorVersionId: 'validator', config: {}, baseTestSetGraphHash: hash('2') } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
  })
  it('真实库存入口下发完整授权，未知根随后明确撤回授权', async () => {
    const mode = process.env.JUDGE_HOME_MODE, dataMode = process.env.JUDGE_DATA_MODE, messages: any[] = []
    let activeConnection: string | undefined
    try {
      process.env.JUDGE_HOME_MODE = 'strict'; process.env.JUDGE_DATA_MODE = 'replicated'
      await prisma.judgeNode.update({ where: { judgeId }, data: { connected: false, connectionId: null } })
      activeConnection = await registerReplicaNode({ judgeId, judgeVersion: '3.0.2', protocolVersion: 3,
        processBootId: references.processBootId, languages: ['cpp17'], capabilities: ['judge', 'hack', 'data_generation',
          'candidate_evaluation', 'judge_program_verification', 'quality_evaluation_verification', 'dataset_replication_v1',
          'single_home_capacity_v1', 'dataset_references_v1'] }, message => messages.push(message))
      await prisma.judgeNode.update({ where: { judgeId }, data: { capacityWritable: true, capacityHealthy: true,
        capacityReportSeq: 1n, capacityReportedAt: new Date(), reportedConnectionId: activeConnection,
        reportedProcessBootId: references.processBootId, reportedDataVolumeId: references.dataVolumeId, reportedDataMount: '/data',
        reportedTotalBytes: 100n, reportedAvailableBytes: 90n, reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n } })
      const payload = { complete: true, replicas: inventory, references: { ...references, connectionId: activeConnection } }
      await reconcileReplicaInventory(judgeId, activeConnection, payload)
      expect(messages.at(-1)).toMatchObject({ type: 'dataset_reference_snapshot', payload: { complete: true, sequence: 1, sessionId: activeConnection } })
      await queuedRun(hash('f'))
      await reconcileReplicaInventory(judgeId, activeConnection, payload)
      expect(messages.at(-1)).toMatchObject({ type: 'dataset_reference_snapshot', payload: { complete: false, sequence: 2, unreferencedManifestHashes: [] } })
    } finally {
      if (activeConnection) await disconnectReplicaNode(judgeId, activeConnection)
      if (mode === undefined) delete process.env.JUDGE_HOME_MODE; else process.env.JUDGE_HOME_MODE = mode
      if (dataMode === undefined) delete process.env.JUDGE_DATA_MODE; else process.env.JUDGE_DATA_MODE = dataMode
    }
  })
  it('仅明确无引用且本地证明已停止的 pin 授予释放，运行中 pin 继续保留', async () => {
    const leaseId = crypto.randomUUID(), pin = { leaseId, problemId, slot: 'STABLE' as const, manifestHash: hash('b'), ownerStopped: false }
    const active = await collect({ ...references, taskPins: [pin] })
    expect(active.releasedTaskLeaseIds).toEqual([]); expect(active.protectedManifestHashes).toContain(hash('b'))
    const stopped = await collect({ ...references, taskPins: [{ ...pin, ownerStopped: true }] })
    expect(stopped.releasedTaskLeaseIds).toEqual([leaseId]); expect(stopped.unreferencedManifestHashes).toContain(hash('b'))
    await queuedRun()
    expect((await collect({ ...references, taskPins: [{ ...pin, ownerStopped: true }] })).releasedTaskLeaseIds).toEqual([])
  })
})
