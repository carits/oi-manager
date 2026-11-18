import crypto from 'node:crypto'
import path from 'node:path'
import yaml from 'js-yaml'
import { prisma } from '../../prisma'
import { Prisma } from '@prisma/client'
import { executionQueueCandidates, captureExecutionHome, executionHomePredicate, executionHomeJson, executionResultOwned, executionSessionWhere, type JudgeExecutionSession } from '../judge/application/judge-home-execution.service'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { putReferencedBlob } from '../storage/content-blob.service'
import { EVALUATION_LIMITS, reserveEvaluationCreditsInTransaction, settleEvaluationCreditsInTransaction, usageCredits } from './problem.evaluation-budget.service'
import { acquireProblemMutationLock, acquireTestSetReaderTx, loadTestSetSlotSpec, releaseTestSetReader, releaseTestSetReaderTx, testSetSlotAbsolutePath } from './problem.testset-slot.service'
import { judgeCanReadDataset, replicatedJudgeData, judgeLocalDataMode, judgeLocalDataPath, replicaFreshAfter } from '../judge/application/judge-data-replica.service'
import { portableProblemConfig } from '../judge/application/judge-portable-config'
import { parseSubtaskIds, resolveCorpusMode, uniqueSubtaskCases } from './problem.oi-candidate-policy'
import { maybeAutoSelectCandidate } from './problem.candidate-selector.service'
import { hasOrganizationCapability } from '../authorization/capabilities'

const TESTDATA_ROOT = process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata')
const STAGE_LIMIT = { l1: 24, l2: 96, holdout: 256 } as const
type EvaluationStage = keyof typeof STAGE_LIMIT

function objectValue(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}
}

function stageStatus(stage: EvaluationStage) {
  return stage === 'l1' ? 'EVALUATING_L1' as const : stage === 'l2' ? 'EVALUATING_L2' as const : 'EVALUATING_HOLDOUT' as const
}

async function activeClusters(problemId: number, affected: number[]) {
  const corpus = await prisma.wrongCorpusRevision.findFirst({ where: { problemId: String(problemId), status: 'active' }, orderBy: { revisionNumber: 'desc' } })
  if (!corpus) return { corpus: null, clusters: [] }
  const all = await prisma.wrongBehaviorCluster.findMany({ where: { problemId: String(problemId), corpusRevisionId: String(corpus.id), status: 'active' }, orderBy: [{ weight: 'desc' }, { frequency: 'desc' }, { id: 'asc' }] })
  return { corpus, clusters: all.filter(cluster => parseSubtaskIds(cluster.subtaskIds).some(id => affected.includes(id))) }
}

export async function queueCandidateEvaluation(candidateId: string) {
  const candidate = await prisma.testcaseCandidate.findUnique({ where: { id: candidateId } })
  if (!candidate || !candidate.baseGraphHash) return { queued: false, reason: 'candidate_missing' }
  const affected = parseSubtaskIds(candidate.affectedSubtaskIds)
  if (!affected.length) return { queued: false, reason: 'not_oi_candidate' }
  const { corpus, clusters } = await activeClusters(candidate.problemId, affected)
  if (!corpus || !clusters.length) {
    await prisma.testcaseCandidate.update({ where: { id: candidate.id }, data: { evaluationStage: 'awaiting_corpus' } })
    return { queued: false, reason: 'corpus_missing' }
  }
  const runId = crypto.randomUUID()
  const [problem, creator] = await Promise.all([
    prisma.problem.findUnique({ where: { id: candidate.problemId } }),
    prisma.user.findUnique({ where: { id: Number(candidate.createdBy) }, select: { role: true } }),
  ])
  const organizationManager = problem?.organizationId
    ? await hasOrganizationCapability(Number(candidate.createdBy), problem.organizationId, 'organization.settings')
    : false
  const manager = Boolean(problem && (['platform_admin', 'super_admin'].includes(creator?.role || '') || problem.ownerId === Number(candidate.createdBy) || organizationManager))
  const budgetCredits = candidate.source === 'generator' ? EVALUATION_LIMITS.generator.executions : EVALUATION_LIMITS.direct.executions
  const created = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`candidate-evaluation:${candidate.problemId}`}, 0)) IS NULL AS locked`
    const active = await tx.candidateEvaluationRun.count({ where: { candidateId, status: { in: ['reserving', 'queued', 'running'] } } })
    if (active) return false
    const privateEvaluation = problem?.libraryScope === 'personal'
    await reserveEvaluationCreditsInTransaction(tx, { userId: Number(candidate.createdBy), manager: manager && !privateEvaluation, freeOnly: privateEvaluation, taskType: 'candidate_evaluation', taskId: runId, credits: budgetCredits, metadata: { problemId: candidate.problemId, candidateId } })
    await tx.candidateEvaluationRun.create({ data: { id: runId, candidateId, problemId: String(candidate.problemId), corpusRevisionId: String(corpus.id), stage: 'l1', status: 'queued', budgetTaskId: runId, budgetCredits } })
    await tx.testcaseCandidate.update({ where: { id: candidateId }, data: { status: 'EVALUATING_L1', evaluationStage: 'queued_l1', corpusRevisionId: String(corpus.id) } })
    return true
  })
  if (!created) return { queued: false, reason: 'already_queued', runId: null }
  return { queued: true, runId }
}

export async function queueAwaitingCandidateEvaluations(problemId: number) {
  const candidates = await prisma.testcaseCandidate.findMany({ where: { problemId, status: { in: ['ADMITTED', 'ELIGIBLE', 'WAITING_REPLACEMENT'] }, evaluationStage: { in: ['awaiting_corpus', 'awaiting_evaluator'] } }, orderBy: { createdAt: 'asc' }, take: 100, select: { id: true } })
  let queued = 0
  for (const candidate of candidates) if ((await queueCandidateEvaluation(candidate.id).catch(() => ({ queued: false }))).queued) queued++
  return { scanned: candidates.length, queued }
}

async function readSampleSource(sample: { sourceObjectId: string | null; submissionId: number | null }) {
  if (sample.sourceObjectId) {
    const blob = await prisma.blobObject.findUnique({ where: { id: Number(sample.sourceObjectId) } })
    if (blob) return (await getTestdataBlobStore().get(blob.storageKey)).toString('utf8')
  }
  if (sample.submissionId) return (await prisma.submission.findUnique({ where: { id: sample.submissionId }, select: { code: true } }))?.code || null
  return null
}

function selectStageClusters<T extends { partition: string }>(clusters: T[], stage: EvaluationStage) {
  const evaluation = clusters.filter(item => item.partition === 'evaluation')
  if (stage === 'l1') return evaluation.slice(0, STAGE_LIMIT.l1)
  if (stage === 'l2') return evaluation.slice(STAGE_LIMIT.l1, STAGE_LIMIT.l2)
  return clusters.filter(item => item.partition === 'holdout').slice(0, STAGE_LIMIT.holdout)
}

async function settleRunReservation(tx: Prisma.TransactionClient, run: { id: string; budgetTaskId: string | null; budgetCredits: number }, metadata: Prisma.InputJsonValue, chargeUsage = true) {
  const budgetTaskId = run.budgetTaskId || run.id
  const usage = await tx.candidateEvaluationRun.aggregate({ where: { budgetTaskId }, _sum: { executionCount: true, cpuMilliseconds: true, generatedBytes: true } })
  const executions = usage._sum.executionCount || 0
  const cpuMs = usage._sum.cpuMilliseconds || 0
  const generatedBytes = Number(usage._sum.generatedBytes || 0)
  return settleEvaluationCreditsInTransaction(tx, {
    taskType: 'candidate_evaluation', taskId: budgetTaskId, reserved: run.budgetCredits,
    actual: chargeUsage && (executions > 0 || cpuMs > 0 || generatedBytes > 0)
      ? usageCredits({ executions, cpuMs, generatedBytes })
      : 0,
    metadata,
  })
}

export async function claimCandidateEvaluationRun(judgeId: string, session?: JudgeExecutionSession) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('candidate-evaluation-global-lane', 0)) IS NULL AS locked`
    const expired = await tx.candidateEvaluationRun.findMany({
      where: { status: 'running', leaseExpiresAt: { lte: new Date() } },
      select: { id: true, testSetReaderId: true },
    })
    for (const item of expired) {
      if (item.testSetReaderId) await releaseTestSetReaderTx(tx, item.testSetReaderId, 'EXPIRED')
      await tx.candidateEvaluationRun.update({
        where: { id: item.id },
        data: {
          status: 'queued',
          judgeId: null,
          fencingToken: null,
          leaseExpiresAt: null,
          startedAt: null,
          testSetReaderId: null,
          message: '评估租约过期，已释放 Evolving 读取屏障并重新排队',
        },
      })
    }
    const running = await tx.candidateEvaluationRun.count({ where: { status: 'running' } })
    const generationRunning = await tx.problemDataGenerationJob.count({ where: { contribution: true, status: { in: ['running', 'finalizing'] } } })
    if (running || generationRunning) return null
    const replicated = replicatedJudgeData()
    const locality = replicated ? Prisma.sql`
      AND EXISTS (
        SELECT 1 FROM "ProblemTestSetSlot" slot
        JOIN "ProblemTestSetReplica" replica
          ON replica."problemId" = slot."problemId" AND replica.slot = slot.slot
          AND replica."manifestHash" = slot."datasetManifestHash"
        JOIN "JudgeNode" node ON node."judgeId" = replica."judgeId"
        WHERE slot."problemId" = run."problemId"::integer AND slot.slot = 'EVOLVING'
          AND slot."writerGateClosed" = false
          AND replica."judgeId" = ${judgeId} AND replica.status = 'READY'
          AND replica."heartbeatAt" >= ${replicaFreshAfter()}
          AND node.enabled = true AND node.connected = true AND node.draining = false
          AND node."allowEvolving" = true AND node."lastSeenAt" >= ${replicaFreshAfter()}
      )
    ` : Prisma.empty
    for await (const row of executionQueueCandidates<{ id: string; queueId: string; queueTime: Date }>(tx, Prisma.sql`
      SELECT run.id, run.id AS "queueId", run."createdAt" AS "queueTime" FROM "CandidateEvaluationRun" run WHERE run.status = 'queued'
      ${executionHomePredicate({ problem: Prisma.sql`run."problemId"`, judgeId, session,
        slot: Prisma.sql`'EVOLVING'::"ProblemTestSetSlotKind"`,
        manifest: Prisma.sql`(SELECT slot."datasetManifestHash" FROM "ProblemTestSetSlot" slot WHERE slot."problemId" = run."problemId"::integer AND slot.slot = 'EVOLVING')` })}
      ${locality}
    `, { time: Prisma.sql`run."createdAt"`, id: Prisma.sql`run.id`, lock: Prisma.sql`run` })) {
    const run = await tx.candidateEvaluationRun.findUnique({ where: { id: row.id } })
    if (!run) continue
    if (replicated) {
      // 与 Writer 使用同一锁，避免 READY 检查与 Reader 获取之间更换槽。
      await acquireProblemMutationLock(tx, Number(run.problemId))
      const current = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: Number(run.problemId), slot: 'EVOLVING' } } })
      if (!current || current.writerGateClosed || !await judgeCanReadDataset(tx, judgeId, Number(run.problemId), 'EVOLVING', current.datasetManifestHash)) continue
    }
    const candidate = await tx.testcaseCandidate.findUnique({
      where: { id: run.candidateId },
      include: { InputObject: true, OutputObject: true },
    })
    if (!candidate?.InputObject || !candidate.OutputObject) {
      await tx.candidateEvaluationRun.update({ where: { id: run.id }, data: { status: 'failed', message: 'Candidate 数据对象不存在', finishedAt: new Date() } })
      await settleRunReservation(tx, run, { status: 'candidate_object_missing' }, false)
      continue
    }
    if (!replicated) await acquireProblemMutationLock(tx, Number(run.problemId))
    const currentDataset = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: Number(run.problemId), slot: 'EVOLVING' } } })
    if (!currentDataset) continue
    const affected = parseSubtaskIds(candidate.affectedSubtaskIds)
    const clusters = await tx.wrongBehaviorCluster.findMany({
      where: { problemId: String(run.problemId), corpusRevisionId: run.corpusRevisionId, status: 'active' },
      orderBy: [{ weight: 'desc' }, { frequency: 'desc' }, { id: 'asc' }],
    })
    const selectedClusters = selectStageClusters(
      clusters.filter(cluster => parseSubtaskIds(cluster.subtaskIds).some(id => affected.includes(id))),
      run.stage as EvaluationStage,
    )
    const samples = await tx.wrongSolutionSample.findMany({
      where: { id: { in: selectedClusters.map(item => item.representativeSampleId) }, status: 'active' },
    })
    const spec = await loadTestSetSlotSpec(candidate.problemId, 'EVOLVING')
    if (!spec || spec.mode !== 'oi') {
      await tx.candidateEvaluationRun.update({
        where: { id: run.id },
        data: { status: 'failed', message: '候选评估的 OI 执行投影不可用', finishedAt: new Date() },
      })
      await tx.testcaseCandidate.update({
        where: { id: candidate.id },
        data: { status: 'FAILED', evaluationStage: 'evaluation_projection_invalid', message: '候选评估的 OI 执行投影不可用' },
      })
      await settleRunReservation(tx, run, { status: 'projection_invalid' }, false)
      continue
    }
    const caseMap = new Map<string, { key: string; input: string; output: string }>()
    for (const subtask of spec.subtasks || []) {
      if (!affected.includes(subtask.id)) continue
      for (const item of uniqueSubtaskCases(subtask)) {
        const key = String(item.testcaseId || item.inputObjectId)
        caseMap.set(key, { key, input: item.inputName, output: item.outputName })
      }
    }
    const caseCount = caseMap.size + 1
    const budgetTaskId = run.budgetTaskId || run.id
    const previousUsage = await tx.candidateEvaluationRun.aggregate({
      where: { budgetTaskId },
      _sum: { executionCount: true, cpuMilliseconds: true },
    })
    const remaining = Math.max(0, run.budgetCredits - (previousUsage._sum.executionCount || 0))
    const cpuBudget = candidate.source === 'generator' ? EVALUATION_LIMITS.generator.cpuMs : EVALUATION_LIMITS.direct.cpuMs
    const remainingCpu = Math.max(0, cpuBudget - (previousUsage._sum.cpuMilliseconds || 0))
    const hasHoldout = clusters.some(item => item.partition === 'holdout')
    const sampleSlots = Math.floor(remaining / Math.max(1, caseCount))
    const allowedSlots = run.stage !== 'holdout' && hasHoldout ? Math.max(0, sampleSlots - 1) : sampleSlots
    const allowedSamples = selectedClusters.slice(0, allowedSlots)
    const allowedIds = new Set(allowedSamples.map(item => item.representativeSampleId))
    const datasetPath = testSetSlotAbsolutePath(Number(run.problemId), currentDataset)
    const config = yaml.load(currentDataset.judgeConfig || '{}')
    const problemConfig = replicated ? await portableProblemConfig(config, datasetPath) : config
    const taskSamples = []
    for (const sample of samples.filter(item => allowedIds.has(item.id))) {
      const cluster = allowedSamples.find(item => item.representativeSampleId === sample.id)!
      const source = await readSampleSource(sample)
      if (source) taskSamples.push({
        sampleId: sample.id,
        clusterId: cluster.id,
        weight: cluster.weight,
        language: sample.language,
        source,
        inputFilename: sample.inputFilename,
        outputFilename: sample.outputFilename,
      })
    }
    const home = await captureExecutionHome(tx, {
      problemId: String(run.problemId), judgeId, session, config: problemConfig,
      dataset: { slot: 'EVOLVING', manifestHash: currentDataset.datasetManifestHash },
      languages: taskSamples.map(sample => sample.language),
    })
    if (home === null) continue
    const acquired = await acquireTestSetReaderTx(tx, {
      problemId: Number(run.problemId),
      slot: 'EVOLVING',
      ownerType: 'CANDIDATE_EVALUATION',
      ownerId: run.id,
    })
    if (candidate.baseSlot !== 'EVOLVING' || candidate.baseGraphHash !== acquired.slot.graphHash || candidate.baseFencingToken !== acquired.slot.fencingToken) {
      await tx.testcaseCandidate.update({
        where: { id: candidate.id },
        data: {
          baseSlot: 'EVOLVING',
          baseGraphHash: acquired.slot.graphHash,
          baseFencingToken: acquired.slot.fencingToken,
          evaluationStage: 'revalidating_current_evolving',
        },
      })
    }
    const fencingToken = crypto.randomUUID()
    const changed = await tx.candidateEvaluationRun.updateMany({
      where: { id: run.id, status: 'queued' },
      data: {
        status: 'running',
        homeIdentity: executionHomeJson(home), executionDeadlineAt: null,
        judgeId,
        fencingToken,
        testSetReaderId: acquired.reader.id,
        leaseExpiresAt: new Date(Date.now() + 30 * 60_000),
        startedAt: new Date(),
        attempts: { increment: 1 },
      },
    })
    if (!changed.count) {
      await releaseTestSetReaderTx(tx, acquired.reader.id)
      continue
    }
    const [input, output] = await Promise.all([
      getTestdataBlobStore().get(problemBlobKey(run.problemId, candidate.InputObject.storageKey)),
      getTestdataBlobStore().get(problemBlobKey(run.problemId, candidate.OutputObject.storageKey)),
    ])
    return {
      home,
      taskType: 'candidate_evaluation' as const,
      runId: run.id,
      candidateId: candidate.id,
      problemId: run.problemId,
      fencingToken,
      stage: run.stage as EvaluationStage,
      ...(replicated ? { datasetManifestHash: acquired.slot.datasetManifestHash!, datasetSlot: 'EVOLVING' as const } : {}),
      testdataPath: replicated ? '' : (judgeLocalDataMode() ? judgeLocalDataPath(run.problemId) : datasetPath),
      problemConfig,
      candidateInputBase64: input.toString('base64'),
      candidateOutputBase64: output.toString('base64'),
      maxExecutionCount: remaining,
      maxCpuMilliseconds: remainingCpu,
      cases: [...caseMap.values()],
      samples: taskSamples,
    }
    }
    return null
  }, { timeout: 30_000 })
}

export async function finalizeCandidateEvaluationRun(judgeId: string, payload: any, session?: JudgeExecutionSession) {
  const run = await prisma.candidateEvaluationRun.findFirst({ where: { id: String(payload?.runId || ''), status: 'running', judgeId, fencingToken: String(payload?.fencingToken || '') } })
  if (!run) return { stale: true }
  const candidate = await prisma.testcaseCandidate.findUnique({ where: { id: run.candidateId } })
  if (!candidate) {
    if (run.testSetReaderId) await releaseTestSetReader(run.testSetReaderId).catch(() => undefined)
    return { stale: true }
  }
  if (payload?.retryable) {
    if (run.attempts < 3) {
      const changed = await prisma.$transaction(async tx => {
        if (!await executionResultOwned(tx, { problemId: run.problemId, judgeId, storedHome: run.homeIdentity, executionDeadlineAt: run.executionDeadlineAt, executionLeaseUntil: run.leaseExpiresAt, resultHome: payload?.home, session })) return { count: 0 }
        return tx.candidateEvaluationRun.updateMany({ where: { id: run.id, status: 'running', judgeId, fencingToken: run.fencingToken }, data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null, testSetReaderId: null, executionCount: { increment: Math.max(0, Number(payload?.executionCount || 0)) }, cpuMilliseconds: { increment: Math.max(0, Number(payload?.cpuMilliseconds || 0)) }, message: String(payload?.message || 'Judge 基础设施暂时不可用，等待重试').slice(0, 2000) } })
      })
      if (changed.count === 1 && run.testSetReaderId) await releaseTestSetReader(run.testSetReaderId).catch(() => undefined)
      return { stale: changed.count !== 1, retrying: changed.count === 1 }
    }
    let failed = false
    await prisma.$transaction(async tx => {
      if (!await executionResultOwned(tx, { problemId: run.problemId, judgeId, storedHome: run.homeIdentity, executionDeadlineAt: run.executionDeadlineAt, executionLeaseUntil: run.leaseExpiresAt, resultHome: payload?.home, session })) return
      const changed = await tx.candidateEvaluationRun.updateMany({ where: { id: run.id, status: 'running', judgeId, fencingToken: run.fencingToken }, data: { status: 'failed', judgeId: null, fencingToken: null, leaseExpiresAt: null, testSetReaderId: null, executionCount: { increment: Math.max(0, Number(payload?.executionCount || 0)) }, cpuMilliseconds: { increment: Math.max(0, Number(payload?.cpuMilliseconds || 0)) }, message: String(payload?.message || 'Judge 基础设施连续失败').slice(0, 2000), finishedAt: new Date() } })
      if (!changed.count) return
      failed = true
      await tx.testcaseCandidate.updateMany({ where: { id: candidate.id }, data: { status: 'FAILED', evaluationStage: 'evaluation_system_error', message: '候选评估因 Judge 基础设施连续失败而终止，可由管理员重新排队' } })
      await settleRunReservation(tx, run, { status: 'system_error' })
    })
    if (failed && run.testSetReaderId) await releaseTestSetReader(run.testSetReaderId).catch(() => undefined)
    return { stale: !failed, retrying: false }
  }
  // Acquire exclusive ownership of this successful result before writing its
  // content-addressed Kill Vector. A duplicate callback carrying the old fence
  // cannot overwrite the candidate's durable result.
  const finalizationToken = crypto.randomUUID()
  const claimed = await prisma.$transaction(async tx => {
    if (!await executionResultOwned(tx, { problemId: run.problemId, judgeId, storedHome: run.homeIdentity, executionDeadlineAt: run.executionDeadlineAt, executionLeaseUntil: run.leaseExpiresAt, resultHome: payload?.home, session })) return { count: 0 }
    return tx.candidateEvaluationRun.updateMany({
      where: { id: run.id, status: 'running', judgeId, fencingToken: run.fencingToken },
      data: { fencingToken: finalizationToken },
    })
  })
  if (!claimed.count) return { stale: true }
  const prior = objectValue(candidate.selectionOutcome)
  const evaluation = objectValue(prior.evaluation)
  const clusterResults = [...(Array.isArray(evaluation.clusters) ? evaluation.clusters : []), ...(Array.isArray(payload?.clusters) ? payload.clusters : [])]
  const compact = [...new Map(clusterResults.map((item: any) => [String(item.clusterId), { clusterId: String(item.clusterId), weight: Math.max(1, Number(item.weight || 1)), killedCaseKeys: [...new Set(Array.isArray(item.killedCaseKeys) ? item.killedCaseKeys.map(String) : [])] }])).values()]
  const killBlob = await putReferencedBlob({ content: Buffer.from(JSON.stringify(compact)), ownerType: 'testcase_candidate', ownerId: candidate.id, role: 'kill_vector', contentType: 'application/json' })
  const affected = parseSubtaskIds(candidate.affectedSubtaskIds)
  const { clusters } = await activeClusters(candidate.problemId, affected)
  const nextStage: EvaluationStage | null = run.stage === 'l1' && clusters.filter(item => item.partition === 'evaluation').length > STAGE_LIMIT.l1
    ? 'l2'
    : run.stage !== 'holdout' && clusters.some(item => item.partition === 'holdout')
      ? 'holdout'
      : null
  const holdoutIds = new Set(clusters.filter(item => item.partition === 'holdout').map(item => item.id))
  const completedClusterIds = new Set(compact.map(item => item.clusterId))
  const holdoutComplete = holdoutIds.size === 0 || [...holdoutIds].every(id => completedClusterIds.has(id))
  const executed = Math.max(0, Number(payload?.executionCount || 0))
  const cpu = Math.max(0, Number(payload?.cpuMilliseconds || 0))
  let finalized = false
  await prisma.$transaction(async tx => {
    if (!await executionResultOwned(tx, { problemId: run.problemId, judgeId, storedHome: run.homeIdentity, executionDeadlineAt: run.executionDeadlineAt, executionLeaseUntil: run.leaseExpiresAt, resultHome: payload?.home, session })) return
    const completed = await tx.candidateEvaluationRun.updateMany({ where: { id: run.id, status: 'running', judgeId, fencingToken: finalizationToken }, data: { status: 'succeeded', executionCount: { increment: executed }, cpuMilliseconds: { increment: cpu }, value: 0, testSetReaderId: null, message: String(payload?.message || '').slice(0, 2000) || null, judgeId: null, fencingToken: null, leaseExpiresAt: null, finishedAt: new Date() } })
    if (!completed.count) return
    finalized = true
    if (nextStage) {
      await tx.candidateEvaluationRun.create({ data: { id: crypto.randomUUID(), candidateId: candidate.id, problemId: String(candidate.problemId), corpusRevisionId: run.corpusRevisionId, stage: nextStage, budgetTaskId: run.budgetTaskId || run.id, budgetCredits: run.budgetCredits } })
      await tx.testcaseCandidate.update({ where: { id: candidate.id }, data: { status: stageStatus(nextStage), evaluationStage: `queued_${nextStage}`, killVectorObjectId: String(killBlob.id), selectionOutcome: { ...prior, evaluation: { clusters: compact, unstableSampleIds: [...new Set([...(Array.isArray(evaluation.unstableSampleIds) ? evaluation.unstableSampleIds.map(String) : []), ...(Array.isArray(payload?.unstableSampleIds) ? payload.unstableSampleIds.map(String) : [])])] } } as any } })
      return
    }
    if (!holdoutComplete) {
      await tx.testcaseCandidate.update({ where: { id: candidate.id }, data: { status: 'ADMITTED', evaluationStage: 'awaiting_evaluation_budget', killVectorObjectId: String(killBlob.id), message: '本轮硬预算不足以完成 Hidden Holdout，Candidate 不得自动晋升', selectionOutcome: { ...prior, evaluation: { clusters: compact, holdoutComplete: false, unstableSampleIds: [...new Set([...(Array.isArray(evaluation.unstableSampleIds) ? evaluation.unstableSampleIds.map(String) : []), ...(Array.isArray(payload?.unstableSampleIds) ? payload.unstableSampleIds.map(String) : [])])] } } as any } })
      await settleRunReservation(tx, run, { status: 'holdout_incomplete' })
      return
    }
    const totalWeight = clusters.reduce((sum, item) => sum + Math.max(1, item.weight), 0)
    const killedWeight = compact.filter(item => item.killedCaseKeys.includes('candidate')).reduce((sum, item) => sum + item.weight, 0)
    const hackBonus = candidate.source === 'hack' ? 100 : 0
    const value = Math.max(0, Math.min(1000, (totalWeight ? 500 * killedWeight / totalWeight : 0) + hackBonus - Math.min(50, cpu / 1000)))
    const modes = affected.map(id => {
      const relevantSamples = clusters.filter(item => parseSubtaskIds(item.subtaskIds).includes(id))
      const programs = relevantSamples.reduce((sum, item) => sum + Math.max(1, item.frequency), 0)
      return resolveCorpusMode(programs, relevantSamples.length)
    })
    const status = value > 0 ? 'ELIGIBLE' as const : 'ELIGIBLE_NOT_SELECTED' as const
    await tx.testcaseCandidate.update({ where: { id: candidate.id }, data: { status, evaluationStage: value > 0 ? (modes.includes('open') ? 'evaluated' : 'observed_limited') : 'no_marginal_value', currentValue: value, marginalValue: value, runtimeCost: Math.min(50, cpu / 1000), killVectorObjectId: String(killBlob.id), selectionOutcome: { ...prior, evaluation: { clusters: compact, value, modes, unstableSampleIds: [...new Set([...(Array.isArray(evaluation.unstableSampleIds) ? evaluation.unstableSampleIds.map(String) : []), ...(Array.isArray(payload?.unstableSampleIds) ? payload.unstableSampleIds.map(String) : [])])] } } as any } })
    await settleRunReservation(tx, run, { status: 'completed' })
  })
  if (!finalized) return { stale: true }
  if (run.testSetReaderId) await releaseTestSetReader(run.testSetReaderId).catch(() => undefined)
  if (nextStage) return { stale: false, nextStage }
  if (holdoutComplete) await maybeAutoSelectCandidate(candidate.id).catch(() => undefined)
  return { stale: false }
}

export async function recoverCandidateEvaluationRuns(judgeId: string, session?: JudgeExecutionSession) {
  const runs = await prisma.candidateEvaluationRun.findMany({
    where: { judgeId, status: 'running', ...executionSessionWhere(session) },
    select: { id: true, testSetReaderId: true },
  })
  for (const run of runs) {
    if (run.testSetReaderId) await releaseTestSetReader(run.testSetReaderId, 'EXPIRED').catch(() => undefined)
  }
  if (runs.length) {
    await prisma.candidateEvaluationRun.updateMany({
      where: { id: { in: runs.map(item => item.id) }, judgeId, status: 'running', ...executionSessionWhere(session) },
      data: {
        status: 'queued',
        judgeId: null,
        fencingToken: null,
        testSetReaderId: null,
        leaseExpiresAt: null,
        startedAt: null,
      },
    })
  }
  return runs.length
}
