import crypto from 'node:crypto'
import yaml from 'js-yaml'
import { Prisma } from '@prisma/client'
import type { CrossStandard, QualityEvaluationVerificationRequest, QualityEvaluationVerificationResult } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../prisma'
import { captureCrossStandards } from './problem-cross-standard.service'
import { semanticReportPassed } from './problem-platform-semantic-policy'
export { semanticReportPassed } from './problem-platform-semantic-policy'
import { hashQualityEvidence } from './problem.quality-hash'
import type { TestSetSlotSpec } from './problem.testset-slot.service'
import { captureExecutionHome, executionDatasetReference, executionHomeJson, executionResultOwned, parseExecutionHome, type JudgeExecutionSession } from '../judge/application/judge-home-execution.service'
import { judgeLocalDataMode, judgeLocalDataPath, replicatedJudgeData } from '../judge/application/judge-data-replica.service'
import { portableProblemConfig } from '../judge/application/judge-portable-config'
import { captureQualificationDependencies, qualificationDependenciesMatch } from './problem-platform-identity'
import { reserveEvaluationCreditsInTransaction } from './problem.evaluation-budget.service'
import { standardProgramFileIo } from '../judge/domain/submission-io'

async function evaluatorIdentity(problemId: number, db: Prisma.TransactionClient = prisma) {
  const config = await db.problemHackConfig.findUnique({ where: { problemId }, select: { revision: true, standardProgramVersionId: true, validatorProgramVersionId: true, classifierProgramVersionId: true } })
  const versions = await db.problemJudgeProgramVersion.findMany({ where: { problemId: String(problemId), id: { in: [config?.standardProgramVersionId, config?.validatorProgramVersionId, config?.classifierProgramVersionId].filter(Boolean).map(Number) } },
    include: { Program: { select: { kind: true, status: true, currentVersionId: true } } }, orderBy: { id: 'asc' } })
  const cross = await captureCrossStandards(problemId, db)
  return { config, versions, cross }
}

type SemanticSnapshot = {
  evaluatorHash: string
  datasetManifestHash: string | null
  slot: 'STABLE' | 'EVOLVING'
  qualificationDependencies?: Awaited<ReturnType<typeof captureQualificationDependencies>>
  request: Omit<QualityEvaluationVerificationRequest, 'home' | 'jobId' | 'fencingToken'>
}


/** 所有平台正式槽 Writer 共用此门禁，普通校内题保持轻量路径。 */
async function buildSemanticSnapshot(input: {
  problemId: number; slot: 'STABLE' | 'EVOLVING'; stagingPath: string
  spec: TestSetSlotSpec; judgeConfig: string; datasetManifestHash: string | null; transferTrial?: boolean
}): Promise<SemanticSnapshot | null> {
  const identity = await evaluatorIdentity(input.problemId)
  const selected = (kind: 'standard' | 'validator' | 'classifier') => identity.versions.find(item => item.Program.kind === kind
    && String(item.id) === identity.config?.[`${kind}ProgramVersionId`] && item.compileStatus === 'passed' && item.lifecycleStatus === 'active'
    && item.Program.status === 'active' && item.Program.currentVersionId === String(item.id)
    && crypto.createHash('sha256').update(item.source).digest('hex') === item.sourceSha256)
  let standard = selected('standard')
  if (!standard && input.transferTrial) {
    const active = await prisma.problemJudgeProgram.findFirst({ where: { problemId: input.problemId, kind: 'standard', status: 'active', currentVersionId: { not: null } }, orderBy: { id: 'asc' } })
    if (active?.currentVersionId) {
      const v = await prisma.problemJudgeProgramVersion.findFirst({ where: { id: Number(active.currentVersionId), programId: active.id,
        problemId: String(input.problemId), compileStatus: 'passed', lifecycleStatus: 'active', verifiedAt: { not: null } },
        include: { Program: { select: { kind: true, status: true, currentVersionId: true } } } })
      if (v && crypto.createHash('sha256').update(v.source).digest('hex') === v.sourceSha256) standard = v
    }
  }
  // The transport protocol has a mandatory validator. An ordinary trial only checks execution
  // and expected output; this adapter never provides platform qualification evidence.
  const validator = selected('validator') ?? (input.transferTrial ? { language: 'cpp17', source: 'int main(){return 0;}\n' } : null)
  const classifier = selected('classifier')
  if (!standard || !validator || (!input.transferTrial && input.spec.mode === 'oi' && !classifier)) return null
  const config = yaml.load(input.judgeConfig) as QualityEvaluationVerificationRequest['problemConfig']
  const knownSubtaskIds = (input.spec.subtasks || []).map(item => item.id)
  const byPair = new Map<string, { key: string; input: string; output: string; expectedSubtaskIds: number[]; source: 'sample' | 'official' }>()
  const add = (item: NonNullable<TestSetSlotSpec['cases']>[number], subtask?: number) => {
    const key = `${item.inputObjectId}:${item.outputObjectId}`
    const value = byPair.get(key) || { key, input: item.inputName, output: item.outputName, expectedSubtaskIds: [], source: item.source === 'sample' ? 'sample' : 'official' }
    if (item.source !== 'sample') value.source = 'official'
    if (item.source !== 'sample' && subtask && !value.expectedSubtaskIds.includes(subtask)) value.expectedSubtaskIds.push(subtask)
    byPair.set(key, value)
  }
  if (input.spec.mode === 'acm') (input.spec.cases || []).forEach(item => add(item))
  else (input.spec.subtasks || []).forEach(subtask => subtask.groups.forEach(group => group.cases.forEach(item => add(item, subtask.id))))
  if (!byPair.size) return null
  const snapshot: SemanticSnapshot = { evaluatorHash: hashQualityEvidence(identity), slot: input.slot, datasetManifestHash: input.datasetManifestHash,
    request: { taskType: 'quality_evaluation_verification', problemId: String(input.problemId),
      testdataPath: judgeLocalDataMode() ? judgeLocalDataPath(input.problemId) : input.stagingPath,
      problemConfig: replicatedJudgeData() ? await portableProblemConfig(config, input.stagingPath) : config,
      standard: { language: standard.language, source: standard.source, fileIo: standardProgramFileIo(standard.protocolConfig) }, validator: { language: validator.language, source: validator.source },
      classifier: classifier ? { language: classifier.language, source: classifier.source } : null,
      crossStandards: identity.cross, knownSubtaskIds, cases: [...byPair.values()].map(item => ({ ...item, expectedSubtaskIds: item.expectedSubtaskIds.sort((a, b) => a - b) })) } }
  return snapshot
}

export async function preparePlatformWriterVerification(input: {
  id: string; problemId: number; slot: 'STABLE' | 'EVOLVING'; stagingPath: string
  spec: TestSetSlotSpec; judgeConfig: string; datasetManifestHash: string | null
}): Promise<'ready' | 'pending' | 'failed'> {
  const problem = await prisma.problem.findUnique({ where: { id: input.problemId }, select: { libraryScope: true } })
  if (!problem || !['platform', 'school', 'organization', 'personal'].includes(problem.libraryScope)) return 'failed'
  if (problem.libraryScope !== 'platform') return 'ready'
  // An empty initial slot is a bootstrap container for the first official
  // data-generation job.  There is no input/output pair to execute yet, so
  // requiring semantic evidence here would deadlock the very job that is
  // supposed to create the first pair.  The slot remains empty and cannot be
  // used for judging until a non-empty writer is verified below.
  const empty = input.spec.mode === 'acm'
    ? !(input.spec.cases || []).length
    : !(input.spec.subtasks || []).some(subtask => subtask.groups.some(group => group.cases.length))
  if (empty) return 'ready'
  const existing = await prisma.problemSemanticVerification.findUnique({ where: { writerId: input.id } })
  if (existing) return existing.status === 'passed' ? 'ready' : existing.status === 'failed' ? 'failed' : 'pending'
  const snapshot = await buildSemanticSnapshot(input)
  if (!snapshot) return 'failed'
  await prisma.problemSemanticVerification.upsert({ where: { writerId: input.id }, update: {},
    create: { id: crypto.randomUUID(), problemId: input.problemId, writerId: input.id, inputHash: hashQualityEvidence(snapshot), inputSnapshot: snapshot as unknown as Prisma.InputJsonValue } })
  return 'pending'
}

type TrialHome = { homeJudgeId: string; homeEpoch: string; dataVolumeId: string }

export async function transferProofHome(problemId: number, tx: Prisma.TransactionClient = prisma, lock = false) {
  if (!judgeLocalDataMode()) return null
  const [home] = await tx.$queryRaw<TrialHome[]>(Prisma.sql`
    SELECT h."judgeId" AS "homeJudgeId", h."homeEpoch"::text AS "homeEpoch",
      COALESCE(n."expectedDataVolumeId", 'legacy-local:' || h."judgeId") AS "dataVolumeId"
    FROM "ProblemJudgeHome" h JOIN "JudgeNode" n ON n."judgeId"=h."judgeId"
    WHERE h."problemId"=${problemId}
    ${lock ? Prisma.sql`FOR SHARE OF h,n` : Prisma.empty}`)
  return home ?? null
}

export function transferProofMatchesHome(expected: TrialHome, recorded: unknown) {
  const home = parseExecutionHome(recorded)
  return home?.homeJudgeId === expected.homeJudgeId && home.homeEpoch === expected.homeEpoch && home.dataVolumeId === expected.dataVolumeId
}

/** 使用目标自己的数据与程序向 Judge 取证；独立执行记录不产生学生提交或比赛成绩。 */
export async function transferTargetExecution(problemId: number, slotName: 'STABLE' | 'EVOLVING', transferId: string, enqueue: boolean) {
  const { loadTestSetSlotSpec, testSetSlotAbsolutePath } = await import('./problem.testset-slot.service')
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: slotName } } })
  const spec = slot && !slot.writerGateClosed && await loadTestSetSlotSpec(problemId, slotName)
  if (!slot || !spec) return 'needs_programs'
  const transfer = await prisma.problemTransfer.findFirst({
    where: { id: transferId, targetProblemId: problemId }, select: { targetScope: true, acceptedBy: true },
  })
  if (!transfer?.acceptedBy) return 'needs_programs'
  const snapshot = await buildSemanticSnapshot({
    problemId, slot: slotName, spec, stagingPath: testSetSlotAbsolutePath(problemId, slot),
    judgeConfig: slot.judgeConfig, datasetManifestHash: slot.datasetManifestHash, transferTrial: transfer.targetScope !== 'platform',
  })
  if (!snapshot) return 'needs_programs'
  snapshot.qualificationDependencies = await captureQualificationDependencies(problemId)
  const fixedHome = await transferProofHome(problemId)
  if (judgeLocalDataMode() && !fixedHome) return 'pending'
  for (const run of transferTrialRuns(snapshot.request)) {
    const pinned = { ...snapshot, request: run.request, transferId, trial: run.kind, ...(fixedHome ? { fixedHome } : {}) }
    const inputHash = hashQualityEvidence(pinned)
    const proof = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'transfer-proof:' + transferId + ':' + slotName}, 0)) IS NULL AS locked`
      const row = await tx.problemSemanticVerification.findFirst({ where: { problemId, inputHash, writerId: null }, orderBy: { createdAt: 'desc' } })
      if (row || !enqueue) return row
      const { executionPermission, lockTransfer } = await import('./problem-transfer.service')
      const task = await lockTransfer(tx, transferId)
      if (!['RUNNING', 'AWAITING_COMMIT', 'WAITING_TARGET_ACTION'].includes(task.status) || task.targetProblemId !== problemId) return null
      await executionPermission(tx, task)
      const id = crypto.randomUUID()
      if (transfer.targetScope === 'personal') await reserveEvaluationCreditsInTransaction(tx, {
        userId: transfer.acceptedBy!, manager: false, freeOnly: true, taskId: id, taskType: 'private_transfer_trial',
        credits: Math.max(1, run.request.cases.length * (3 + (run.request.crossStandards?.length ?? 0) + (run.request.classifier ? 1 : 0))),
      })
      return tx.problemSemanticVerification.create({ data: { id, problemId, inputHash, inputSnapshot: pinned as unknown as Prisma.InputJsonValue } })
    })
    if (!proof || ['queued', 'running'].includes(proof.status)) return 'pending'
    if (proof.status !== 'passed' || proof.attempts < 1 || (fixedHome && !transferProofMatchesHome(fixedHome, proof.homeIdentity)) || hashQualityEvidence(proof.inputSnapshot) !== inputHash
      || !semanticReportPassed(run.request, proof.report as unknown as QualityEvaluationVerificationResult['report'])) {
      return run.kind === 'samples' ? 'failed_samples' : 'failed'
    }
  }
  return 'passed'
}

/** Judge ignores samples in the contest score. Verify their expected outputs in a separate private execution. */
export function transferTrialRuns(request: SemanticSnapshot['request']) {
  const runs = [{ kind: 'scoring', request }]
  const samples = request.cases.filter(c => c.source === 'sample')
  if (!samples.length) return runs
  const { subtasks, cases, ...config } = request.problemConfig
  const configured = [...(cases ?? []), ...(subtasks ?? []).flatMap(t =>
    [...(t.cases ?? []), ...(t.groups ?? []).flatMap(g => g.cases ?? [])].map(c => ({
      ...c, time: c.time ?? t.time, memory: c.memory ?? t.memory,
    })))]
  const feedbackCases = samples.map(c => {
    const limits = configured.find(v => v.input === c.input && v.output === c.output)
    return { input: c.input, output: c.output, time: limits?.time, memory: limits?.memory, outputLimit: limits?.outputLimit ?? limits?.output_limit }
  })
  runs.push({ kind: 'samples', request: { ...request, classifier: null, crossStandards: [], knownSubtaskIds: [], cases: samples,
    problemConfig: { ...config, mode: 'acm', cases: feedbackCases } } })
  return runs
}

/** 平台 Hack 资格独立执行，不以公开贡献或错误程序语料存在为前提。 */
export async function enqueuePlatformHackVerification(problemId: number, probe: NonNullable<QualityEvaluationVerificationRequest['hackVerification']>) {
  const { loadTestSetSlotSpec, testSetSlotAbsolutePath } = await import('./problem.testset-slot.service')
  const slot = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'EVOLVING' } } })
  const spec = await loadTestSetSlotSpec(problemId, 'EVOLVING')
  if (!spec || slot.writerGateClosed) throw new Error('PLATFORM_HACK_DATA_NOT_READY')
  const snapshot = await buildSemanticSnapshot({ problemId, slot: 'EVOLVING', spec, stagingPath: testSetSlotAbsolutePath(problemId, slot), judgeConfig: slot.judgeConfig, datasetManifestHash: slot.datasetManifestHash })
  if (!snapshot) throw new Error('PLATFORM_HACK_PROGRAMS_NOT_READY')
  snapshot.request.hackVerification = probe
  snapshot.qualificationDependencies = await captureQualificationDependencies(problemId)
  const inputHash = hashQualityEvidence(snapshot)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`platform-hack-proof:${problemId}`}, 0)) IS NULL AS locked`
    const existing = await tx.problemSemanticVerification.findFirst({ where: { problemId, writerId: null, inputHash } })
    return existing || tx.problemSemanticVerification.create({ data: { id: crypto.randomUUID(), problemId, inputHash, inputSnapshot: snapshot as unknown as Prisma.InputJsonValue } })
  })
}

export async function assertPlatformWriterVerification(tx: Prisma.TransactionClient, problemId: number, writerId: string) {
  const problem = await tx.problem.findUnique({ where: { id: problemId }, select: { libraryScope: true } })
  if (!problem || !['platform', 'school', 'organization', 'personal'].includes(problem.libraryScope)) throw new Error('INVALID_LIBRARY_SCOPE')
  if (problem.libraryScope !== 'platform') return
  const writer = await tx.problemTestSetWriter.findUnique({ where: { id: writerId }, select: { problemId: true, slot: true } })
  if (writer?.problemId === problemId) {
    const [cases, groupCases] = await Promise.all([
      tx.problemTestSetSlotCase.count({ where: { problemId, slot: writer.slot } }),
      tx.problemTestSetSlotGroupCase.count({ where: { problemId, slot: writer.slot } }),
    ])
    // See preparePlatformWriterVerification: an empty bootstrap slot has no
    // semantic execution to prove.  Any non-empty writer still requires a
    // current, identity-matched semantic report.
    if (cases + groupCases === 0) return
  }
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-standard-governance:${problemId}`}, 0)) IS NULL AS locked`
  await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
  const proof = await tx.problemSemanticVerification.findUnique({ where: { writerId } })
  const snapshot = proof?.inputSnapshot as unknown as SemanticSnapshot | undefined
  if (proof?.status !== 'passed' || !snapshot || hashQualityEvidence(snapshot) !== proof.inputHash
    || snapshot.evaluatorHash !== hashQualityEvidence(await evaluatorIdentity(problemId, tx))
    || !semanticReportPassed(snapshot.request, proof.report as unknown as QualityEvaluationVerificationResult['report'])) throw new Error('PLATFORM_SEMANTIC_VERIFICATION_REQUIRED')
}

export async function claimPlatformSemanticVerification(judgeId: string, session?: JudgeExecutionSession) {
  const { acquireTestSetReaderTx, releaseTestSetReaderTx } = await import('./problem.testset-slot.service')
  return prisma.$transaction(async tx => {
    const expired = await tx.problemSemanticVerification.findMany({ where: { status: 'running', leaseExpiresAt: { lte: new Date() }, testSetReaderId: { not: null } } })
    for (const job of expired) await releaseTestSetReaderTx(tx, job.testSetReaderId!)
    await tx.problemSemanticVerification.updateMany({ where: { id: { in: expired.map(item => item.id) } }, data: { testSetReaderId: null } })
    await tx.problemSemanticVerification.updateMany({ where: { status: 'running', leaseExpiresAt: { lte: new Date() }, attempts: { lt: 3 } }, data: { status: 'queued', judgeId: null, fencingToken: null } })
    await tx.problemSemanticVerification.updateMany({ where: { status: 'running', leaseExpiresAt: { lte: new Date() }, attempts: { gte: 3 } }, data: { status: 'failed', judgeId: null, fencingToken: null } })
    const node = await tx.judgeNode.findUnique({ where: { judgeId }, select: { capabilities: true } })
    if (!node?.capabilities.includes('cross_standard_v1')) return null
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "ProblemSemanticVerification" WHERE status = 'queued' ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 20`
    for (const row of rows) {
      const job = await tx.problemSemanticVerification.findUniqueOrThrow({ where: { id: row.id } })
      const snapshot = job.inputSnapshot as unknown as SemanticSnapshot
      if (snapshot.qualificationDependencies && !qualificationDependenciesMatch(snapshot.qualificationDependencies, await captureQualificationDependencies(job.problemId, tx))) {
        await tx.problemSemanticVerification.update({ where: { id: job.id }, data: { status: 'failed', report: { outcome: 'not_ready', code: 'HACK_QUALIFICATION_STALE' } } })
        continue
      }
      const home = await captureExecutionHome(tx, { problemId: String(job.problemId), judgeId, session, config: snapshot.request.problemConfig,
        requireHome: judgeLocalDataMode() && 'transferId' in snapshot,
        ...(replicatedJudgeData() ? { dataset: { slot: snapshot.slot, manifestHash: snapshot.datasetManifestHash } } : {}),
        languages: [snapshot.request.standard.language, snapshot.request.validator.language, ...(snapshot.request.classifier ? [snapshot.request.classifier.language] : []), ...(snapshot.request.crossStandards || []).map(item => item.language), ...(snapshot.request.hackVerification ? [snapshot.request.hackVerification.wrongLanguage] : [])] })
      if (home === null) continue
      const held = job.writerId ? null : await acquireTestSetReaderTx(tx, { problemId: job.problemId, slot: snapshot.slot, ownerType: 'PLATFORM_HACK_QUALIFICATION', ownerId: job.id, expiresAt: new Date(Date.now() + 3600_000) })
      const pinned = snapshot.qualificationDependencies?.slots.find(item => item.slot === snapshot.slot)
      if (held && (!pinned || held.slot.graphHash !== pinned.graphHash || held.slot.fencingToken !== pinned.fencingToken)) {
        await releaseTestSetReaderTx(tx, held.reader.id)
        await tx.problemSemanticVerification.update({ where: { id: job.id }, data: { status: 'failed', report: { outcome: 'not_ready', code: 'HACK_DATA_STALE' } } })
        continue
      }
      const fencingToken = crypto.randomUUID()
      await tx.problemSemanticVerification.update({ where: { id: job.id }, data: { status: 'running', judgeId, fencingToken, homeIdentity: executionHomeJson(home), executionDeadlineAt: null, testSetReaderId: held?.reader.id || null, attempts: { increment: 1 }, leaseExpiresAt: new Date(Date.now() + 3600_000) } })
      return { ...snapshot.request, home, jobId: `platform-data:${job.id}`, fencingToken,
        ...executionDatasetReference(snapshot.slot, snapshot.datasetManifestHash, home),
        ...(replicatedJudgeData() ? { testdataPath: '' } : {}) }
    }
    return null
  }, { timeout: 30_000 })
}

export async function finalizePlatformSemanticVerification(judgeId: string, payload: QualityEvaluationVerificationResult, session?: JudgeExecutionSession) {
  const { releaseTestSetReaderTx } = await import('./problem.testset-slot.service')
  return prisma.$transaction(async tx => {
    const id = String(payload.jobId).slice('platform-data:'.length)
    const job = await tx.problemSemanticVerification.findFirst({ where: { id, status: 'running', judgeId, fencingToken: payload.fencingToken } })
    if (!job || !await executionResultOwned(tx, { problemId: String(job.problemId), judgeId, storedHome: job.homeIdentity, executionDeadlineAt: job.executionDeadlineAt, executionLeaseUntil: job.leaseExpiresAt, resultHome: payload.home, session })) return false
    const snapshot = job.inputSnapshot as unknown as SemanticSnapshot
    const passed = semanticReportPassed(snapshot.request, payload.report)
    await tx.problemSemanticVerification.update({ where: { id }, data: { status: payload.retryable && job.attempts < 3 ? 'queued' : passed ? 'passed' : 'failed',
      ...(payload.report ? { report: payload.report as unknown as Prisma.InputJsonValue } : {}), judgeId: null, fencingToken: null, leaseExpiresAt: null, testSetReaderId: null } })
    if (job.testSetReaderId) await releaseTestSetReaderTx(tx, job.testSetReaderId)
    return true
  })
}
