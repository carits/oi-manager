import crypto from 'node:crypto'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createJudgeDatasetManifest, parseDatasetReferenceSnapshot, type JudgeDatasetReplicaInventoryEntry } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { assertConnectedTestIdentity, isolatedTestTarget } from './helpers/test-database-safety'
import { collectDatasetReferences } from '../src/modules/judge/application/judge-dataset-references.service'
import { recordDatasetExecutionClaim } from '../src/modules/judge/application/judge-task-pin-recovery.service'
import { registerReplicaNode, reconcileReplicaInventory, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'

const judgeId = 'refs-home', connectionId = 'refs-session'
const references = { connectionId, processBootId: crypto.randomUUID(), dataVolumeId: 'refs-volume', taskPins: [] }
const hash = (letter: string) => letter.repeat(64)
let problemId: number, userId: number, inventory: JudgeDatasetReplicaInventoryEntry[]
async function isolation() {
  const target = isolatedTestTarget(process.env, path.resolve(__dirname, '..'))
  const [scope] = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`SELECT current_database() AS database, current_user AS account, current_schema() AS schema`
  assertConnectedTestIdentity(target.identity, scope)
}
beforeEach(async () => {
  // 清理由全局 setup 在再次校验的隔离目标中统一负责，本文件不另建清库入口。
  await isolation()
  const actor = await createTestUser()
  userId = actor.user.id
  const problem = await prisma.problem.create({ data: {
    platform: 'carits', problemId: crypto.randomUUID(), title: '引用保护元数据夹具', ownerId: userId,
  } })
  problemId = problem.id
  // 以下槽、放置与终态仅用于控制面引用测试，不表示物理数据或真实执行已验收。
  await prisma.judgeNode.create({ data: { judgeId, connected: true, connectionId, processBootId: references.processBootId,
    capabilities: ['dataset_references_v1'], lastSeenAt: new Date(), capacityHealthy: true, capacityWritable: true,
    expectedDataVolumeId: references.dataVolumeId, reportedDataVolumeId: references.dataVolumeId,
    protocolVersion: 3, capacityReportSeq: 1n, capacityReportedAt: new Date(), reportedConnectionId: connectionId,
    reportedProcessBootId: references.processBootId, reportedDataMount: '/data', reportedTotalBytes: 100n,
    reportedAvailableBytes: 90n, reportedDatasetUsedBytes: 0n, reportedAvailableInodes: 1000n } })
  await prisma.problemJudgeHome.create({ data: { problemId, judgeId, assignedBy: String(userId), reason: '隔离引用测试' } })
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
      inventory.push({ replicaId: id, problemId: String(problemId), slot, manifestHash, status: manifestHash === currentHash ? 'ready' : 'stale' })
    }
  }
})
async function collect(input: unknown = references, rows = inventory) {
  const result = await collectDatasetReferences(judgeId, connectionId, input, rows, 1)
  expect(parseDatasetReferenceSnapshot(result)).toEqual(result)
  return result
}
const originalHome = () => ({
  homeJudgeId: judgeId, homeEpoch: '1', connectionId: 'old-session',
  processBootId: 'old-boot', dataVolumeId: references.dataVolumeId,
})
async function queuedRun(manifestHash = hash('b')) {
  const submission = await prisma.submission.create({ data: { userId, problemInternalId: String(problemId),
    oj: 'carits', problemId: String(problemId), language: 'cpp17', code: 'code', codeLength: 4, submitMethod: 'local', submitScope: 'problem' } })
  return prisma.judgeRun.create({ data: { submissionId: submission.id, runNumber: 1, runType: 'NORMAL',
    testSetSlot: 'STABLE', testSetManifestHash: manifestHash } })
}
async function candidate(status: 'ADMITTED' | 'FAILED' = 'ADMITTED') {
  return prisma.testcaseCandidate.create({ data: { id: crypto.randomUUID(), problemId, createdBy: String(userId), status,
    baseSlot: 'EVOLVING', baseGraphHash: hash('2'), inputSha256: hash('8'), outputSha256: hash('9'),
    inputSize: 1, outputSize: 1, inputFileName: '1.in', outputFileName: '1.out' } })
}
async function stoppedSubmissionPin() {
  const run = await queuedRun(hash('a'))
  const home = originalHome()
  const attempt = await prisma.judgeAttempt.create({ data: {
    judgeRunId: run.id, attemptNumber: 1, state: 'SUCCEEDED',
    fencingToken: crypto.randomUUID(), homeIdentity: home,
  } })
  await prisma.judgeRun.update({ where: { id: run.id }, data: { status: 'FINALIZED' } })
  const pin = {
    leaseId: crypto.randomUUID(), problemId: String(problemId), slot: 'STABLE' as const,
    manifestHash: hash('a'), ownerStopped: true, sandboxGenerationId: hash('8'), pinDigest: hash('9'),
    binding: { taskType: 'submission' as const, taskId: String(run.submissionId),
      judgeAttemptId: String(attempt.id), fencingToken: attempt.fencingToken, home },
  }
  return { attempt, home, pin }
}
describe('实际 PostgreSQL 完整数据引用收集', () => {
  it('精确原领取授权可解除当前清单上的停止 pin，但不能删除当前清单', async () => {
    const { attempt, home, pin } = await stoppedSubmissionPin()
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
    await prisma.$transaction(tx => recordDatasetExecutionClaim(tx, pin))
    const result = await collect({ ...references, taskPins: [pin] })
    expect(result.releasedTaskLeaseIds).toEqual([])
    expect(result.releasedTaskPins).toEqual([{ ...pin, ownerStopped: undefined,
      currentHome: { ...home, connectionId, processBootId: references.processBootId } }].map(({ ownerStopped, ...grant }) => grant))
    expect(result.protectedManifestHashes).toContain(hash('a'))
    expect(result.unreferencedManifestHashes).not.toContain(hash('a'))
    await prisma.judgeAttempt.update({ where: { id: attempt.id }, data: { state: 'RUNNING' } })
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
    await prisma.judgeAttempt.update({ where: { id: attempt.id }, data: { state: 'SUCCEEDED' } })
    await prisma.problemTestSetReader.create({ data: { problemId, slot: 'STABLE', ownerType: 'fixture',
      ownerId: 'still-active', fencingToken: 2, expiresAt: new Date(0) } })
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
  })

  it('原领取重复记录幂等，改题、清单或原 Home 冲突不会覆盖事实', async () => {
    const { pin } = await stoppedSubmissionPin()
    await prisma.$transaction(tx => recordDatasetExecutionClaim(tx, pin))
    const before = await prisma.platformAuditLog.findMany({ where: { action: 'JUDGE_DATASET_EXECUTION_CLAIM' } })
    expect(before).toHaveLength(1)
    await prisma.$transaction(tx => recordDatasetExecutionClaim(tx, pin))
    for (const changed of [
      { ...pin, problemId: String(problemId + 1) },
      { ...pin, manifestHash: hash('f') },
      { ...pin, binding: { ...pin.binding, home: { ...pin.binding.home, dataVolumeId: 'other-volume' } } },
    ]) {
      await expect(prisma.$transaction(tx => recordDatasetExecutionClaim(tx, changed))).rejects.toThrow('DATASET_CLAIM_CONFLICT')
    }
    expect(await prisma.platformAuditLog.findMany({ where: { action: 'JUDGE_DATASET_EXECUTION_CLAIM' } })).toEqual(before)
    expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toHaveLength(1)
  })

  it('带原领取身份但无审计事实的旧清单 pin 不回退到裸租约释放', async () => {
    const { pin } = await stoppedSubmissionPin()
    const stopped = { ...pin, manifestHash: hash('b') }
    const result = await collect({ ...references, taskPins: [stopped] })
    expect(result.releasedTaskPins).toEqual([])
    expect(result.releasedTaskLeaseIds).toEqual([])
    expect(result.protectedManifestHashes).toContain(hash('b'))
    expect(result.unreferencedManifestHashes).not.toContain(hash('b'))
    expect(await prisma.platformAuditLog.count({ where: { action: 'JUDGE_DATASET_EXECUTION_CLAIM' } })).toBe(0)
  })

  it.each(['hack', 'candidate_evaluation', 'quality_evaluation_verification'] as const)(
    '辅助任务 %s 使用实际数据库身份，清空 fence 后仍须原审计及无活动 Reader', async taskType => {
      const home = originalHome()
      let taskId: string
      if (taskType === 'hack') {
        const task = await prisma.problemHackAttempt.create({ data: {
          problemId, userId, inputMode: 'data', hackSource: 'code', hackLanguage: 'cpp17',
          hackConfigRevision: 1, judgeConfigHash: hash('e'), baseSlot: 'STABLE', baseGraphHash: hash('2'),
          status: 'accepted', homeIdentity: home, fencingToken: null,
        } })
        taskId = String(task.id)
      } else if (taskType === 'candidate_evaluation') {
        const item = await candidate('FAILED')
        const task = await prisma.candidateEvaluationRun.create({ data: {
          id: crypto.randomUUID(), candidateId: item.id, problemId: String(problemId), stage: 'l1',
          status: 'succeeded', finishedAt: new Date(), homeIdentity: home, fencingToken: null,
        } })
        taskId = task.id
      } else {
        const corpus = await prisma.wrongCorpusRevision.create({ data: { problemId: String(problemId), revisionNumber: 1 } })
        const task = await prisma.qualityEvaluationJob.create({ data: {
          problemId, slot: 'STABLE', graphHash: hash('2'), corpusRevisionId: corpus.id,
          qualityRuleVersion: 'fixture', ruleConfig: {}, inputSnapshot: { testSet: { datasetManifestHash: hash('b') } },
          inputHash: hash('7'), featureSchemaHash: hash('e'), solutionProfileSchemaHash: hash('e'),
          checkerHash: hash('e'), judgeConfigHash: hash('e'), createdBy: userId,
          status: 'SUCCEEDED', finishedAt: new Date(), verificationStatus: 'complete',
          verificationReport: { outcome: 'passed' }, verificationHomeIdentity: home, verificationFencingToken: null,
        } })
        taskId = String(task.id)
      }
      const slot = taskType === 'candidate_evaluation' ? 'EVOLVING' as const : 'STABLE' as const
      const pin = {
        leaseId: crypto.randomUUID(), problemId: String(problemId), slot,
        manifestHash: hash(slot === 'EVOLVING' ? 'd' : 'b'), ownerStopped: true,
        sandboxGenerationId: hash('8'), pinDigest: hash('9'),
        binding: { taskType, taskId, fencingToken: 'original-fence', home },
      }
      expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
      await prisma.$transaction(tx => recordDatasetExecutionClaim(tx, pin))
      expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([{
        leaseId: pin.leaseId, problemId: pin.problemId, slot, manifestHash: pin.manifestHash,
        binding: pin.binding, sandboxGenerationId: pin.sandboxGenerationId, pinDigest: pin.pinDigest,
        currentHome: { ...home, connectionId, processBootId: references.processBootId },
      }])
      const reader = await prisma.problemTestSetReader.create({ data: {
        problemId, slot, ownerType: 'fixture', ownerId: 'expired-but-active', fencingToken: 2, expiresAt: new Date(0),
      } })
      expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toEqual([])
      await prisma.problemTestSetReader.update({ where: { id: reader.id }, data: { status: 'RELEASED', releasedAt: new Date() } })
      expect((await collect({ ...references, taskPins: [pin] })).releasedTaskPins).toHaveLength(1)
      const changedHome = { ...home, connectionId: 'other-session' }
      if (taskType === 'hack') {
        await prisma.problemHackAttempt.update({ where: { id: Number(taskId) }, data: { homeIdentity: changedHome } })
      } else if (taskType === 'candidate_evaluation') {
        await prisma.candidateEvaluationRun.update({ where: { id: taskId }, data: { homeIdentity: changedHome } })
      } else {
        await prisma.qualityEvaluationJob.update({ where: { id: Number(taskId) }, data: { verificationHomeIdentity: changedHome } })
      }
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
    expect(result.protectedObjects).toEqual([{ problemId: String(problemId), sha256: hash('8') }, { problemId: String(problemId), sha256: hash('9') }])
    await prisma.testcaseCandidate.update({ where: { id: item.id }, data: { status: 'FAILED' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('d'))
    await prisma.candidateEvaluationRun.create({ data: { id: 'run', candidateId: item.id, problemId: String(problemId), stage: 'l1' } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
  })
  it('缺失候选关系不能生成“完整”清单', async () => {
    await prisma.candidateEvaluationRun.create({ data: { id: 'orphan-run', candidateId: 'missing', problemId: String(problemId), stage: 'l1' } })
    await expect(collect()).rejects.toThrow('DATA_GC_UNCERTAIN')
  })
  it('Writer 未注册 placement 的已捕获清单和对象仍受保护', async () => {
    const manifest = await createJudgeDatasetManifest({ schemaVersion: 1, problemId: String(problemId), slot: 'EVOLVING', graphHash: hash('3'),
      judgeConfigHash: hash('e'), files: [{ logicalName: '1.in', objectSha256: hash('8'), size: 1, role: 'input' }] })
    const writer = await prisma.problemTestSetWriter.create({ data: { problemId, slot: 'EVOLVING', sourceType: 'fixture', requestHash: 'writer',
      status: 'REPLICATING', datasetManifestHash: manifest.manifestHash, datasetManifest: manifest as any } })
    expect((await collect()).protectedManifestHashes).toContain(manifest.manifestHash)
    expect((await collect()).protectedObjects).toContainEqual({ problemId: String(problemId), sha256: hash('8') })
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
    const contest = await prisma.contest.create({ data: { title: '隔离比赛', contestDate: new Date(0), status: 'ended', finalizationStatus: 'JUDGING' } })
    await prisma.contestProblem.create({ data: { contestId: contest.id, canonicalProblemId: problemId,
      orderIndex: 0, testSetSlot: 'STABLE', testSetGraphHash: hash('2') } })
    expect((await collect()).protectedManifestHashes).toContain(hash('b'))
    await prisma.contest.update({ where: { id: contest.id }, data: { finalizationStatus: 'FINALIZED' } })
    expect((await collect()).unreferencedManifestHashes).toContain(hash('b'))
  })
  it('Quality 快照、Hack 与生成任务分别保留原 graph', async () => {
    const corpus = await prisma.wrongCorpusRevision.create({ data: { problemId: String(problemId), revisionNumber: 1 } })
    await prisma.qualityEvaluationJob.create({ data: { problemId, slot: 'STABLE', graphHash: hash('2'),
      corpusRevisionId: corpus.id, qualityRuleVersion: 'fixture', ruleConfig: {}, inputSnapshot: { testSet: { datasetManifestHash: hash('b') } },
      inputHash: hash('7'), featureSchemaHash: hash('e'), solutionProfileSchemaHash: hash('e'), checkerHash: hash('e'), judgeConfigHash: hash('e'), createdBy: userId } })
    expect((await collect()).protectedManifestHashes).toContain(hash('b'))
    const hack = await prisma.problemHackAttempt.create({ data: { problemId, userId, inputMode: 'data', hackSource: 'code', hackLanguage: 'cpp17',
      hackConfigRevision: 1, judgeConfigHash: hash('e'), baseGraphHash: hash('2'), baseSlot: 'EVOLVING', inputSha256: hash('8') } })
    expect((await collect()).protectedManifestHashes).toContain(hash('d'))
    expect((await collect()).protectedObjects).toContainEqual({ problemId: String(problemId), sha256: hash('8') })
    await prisma.problemHackAttempt.update({ where: { id: hack.id }, data: { status: 'rejected' } })
    await prisma.problemDataGenerationJob.create({ data: { problemId, createdBy: String(userId),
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
    const leaseId = crypto.randomUUID(), pin = { leaseId, problemId: String(problemId), slot: 'STABLE' as const, manifestHash: hash('b'), ownerStopped: false }
    const active = await collect({ ...references, taskPins: [pin] })
    expect(active.releasedTaskLeaseIds).toEqual([]); expect(active.protectedManifestHashes).toContain(hash('b'))
    const stopped = await collect({ ...references, taskPins: [{ ...pin, ownerStopped: true }] })
    expect(stopped.releasedTaskLeaseIds).toEqual([leaseId]); expect(stopped.unreferencedManifestHashes).toContain(hash('b'))
    await queuedRun()
    expect((await collect({ ...references, taskPins: [{ ...pin, ownerStopped: true }] })).releasedTaskLeaseIds).toEqual([])
  })
})
