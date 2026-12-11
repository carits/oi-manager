import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { isPlatformManager } from './problem.access'
import { getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { hasOiHackGroups, isHackableJudgeConfig, parseJudgeConfig, resolveJudgeMode } from './problem.hack.service'

import { captureQualificationDependencies, qualificationDependenciesMatch, } from './problem-platform-identity'
import { enqueuePlatformHackVerification, semanticReportPassed } from './problem-platform-data-policy.service'
import { hashQualityEvidence } from './problem.quality-hash'
import { hasPassedCurrentReleaseQuality } from './problem-release-quality.service'

export class PlatformQualificationError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly data?: unknown) { super(message) }
}

function requirePlatformManager(user: JwtPayload) {
  if (!isPlatformManager(user.accountRole)) throw new PlatformQualificationError(403, 'PLATFORM_MANAGER_REQUIRED', '只有平台管理员可以管理平台题资格')
}

async function loadPlatformProblem(user:JwtPayload,problemId: number) {
  const problem = await prisma.problem.findUnique({ where: { id: problemId }, select: { id: true, libraryScope: true, updatedAt: true, status: true,targetPendingTransferId:true } })
  if (!problem || problem.libraryScope !== 'platform' || problem.targetPendingTransferId && !await (await import('./problem-transfer-candidate')).canManageTransferAssets(user,problem)) throw new PlatformQualificationError(404, 'PROBLEM_NOT_FOUND', '平台题不存在')
  return problem
}

/**
 * 高级配置（Hack 能力与测试数据增强）检查，独立于基础评测与平台题库发布。
 * 复用现有版本快照、质量证据与端到端 Hack 验证证明，避免重复查询。
 */
export async function collectHackCapabilityChecks(problemId: number, db: Prisma.TransactionClient = prisma) {
  const [problem, config, stableSlot, evolvingSlot] = await Promise.all([
    db.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true } }),
    db.problemHackConfig.findUnique({ where: { problemId }, select: { enabled: true, revision: true, standardProgramVersionId: true, validatorProgramVersionId: true, classifierProgramVersionId: true } }),
    db.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { graphHash: true, judgeConfig: true } }),
    db.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'EVOLVING' } }, select: { judgeConfig: true, writerGateClosed: true } }),
  ])
  const qualitySnapshot = stableSlot
    ? await db.testSetQualitySnapshot.findFirst({ where: { problemId, slot: 'STABLE', graphHash: stableSlot.graphHash }, orderBy: { createdAt: 'desc' }, select: { id: true, qualityStatus: true, evidence: true, createdAt: true } })
    : null
  const parsedJudgeConfig = parseJudgeConfig(problem?.judgeConfig || null)
  const mode = resolveJudgeMode(parsedJudgeConfig)
  const hackSupported = isHackableJudgeConfig(parsedJudgeConfig)
  const pointers = [
    { name: 'standard' as const, id: config?.standardProgramVersionId, required: true },
    { name: 'validator' as const, id: config?.validatorProgramVersionId, required: true },
    { name: 'classifier' as const, id: config?.classifierProgramVersionId, required: mode === 'oi' },
  ]
  const versionIds = pointers.map(item => item.id).filter(Boolean).map(item => Number(item))
  const versions = versionIds.length
    ? await db.problemJudgeProgramVersion.findMany({ where: { id: { in: versionIds }, problemId: String(problemId) }, include: { Program: { select: { id: true, kind: true, status: true, currentVersionId: true } } } })
    : []
  const byId = new Map(versions.map(item => [item.id, item]))
  const identity: Record<string, unknown> = { hackConfigRevision: config?.revision ?? null, mode }
  const programStates: Record<'standard' | 'validator' | 'classifier', { passed: boolean; configured: boolean; version: (typeof versions)[number] | undefined }> = {
    standard: { passed: false, configured: false, version: undefined },
    validator: { passed: false, configured: false, version: undefined },
    classifier: { passed: mode !== 'oi', configured: false, version: undefined },
  }
  const programLabels: Record<'standard' | 'validator' | 'classifier', string> = {
    standard: '标准程序',
    validator: '输入检查程序',
    classifier: '分组判定程序',
  }
  const programChecks = pointers.map(pointer => {
    const version = pointer.id ? byId.get(Number(pointer.id)) : undefined
    const passed = Boolean(version && crypto.createHash('sha256').update(version.source).digest('hex') === version.sourceSha256 && version.Program.kind === pointer.name && version.Program.status === 'active' && version.Program.currentVersionId === String(version.id) && version.compileStatus === 'passed' && ['active', 'verified'].includes(version.lifecycleStatus))
    programStates[pointer.name] = { passed: pointer.required ? passed : !pointer.id || passed, configured: Boolean(version), version }
    if (version) identity[pointer.name] = { programId: version.Program.id, versionId: version.id, sourceSha256: version.sourceSha256 }
    const label = programLabels[pointer.name]
    return { code: `${pointer.name.toUpperCase()}_PROGRAM_READY`, passed: pointer.required ? passed : !pointer.id || passed, message: passed ? `${label}已就绪` : pointer.required ? `缺少已启用的${label}` : `${label}未配置` }
  })

  const qualityEvidence = qualitySnapshot?.evidence && typeof qualitySnapshot.evidence === 'object' && !Array.isArray(qualitySnapshot.evidence)
    ? qualitySnapshot.evidence as Record<string, any>
    : null
  const pinnedInputs = qualityEvidence?.pinnedInputs as Record<string, any> | undefined
  const qualityGates = qualityEvidence?.gates as Record<string, any> | undefined
  const formalValidatorMatch = String(pinnedInputs?.validatorVersionId || '') === String(config?.validatorProgramVersionId || '')
  const formalStandardMatch = !config?.standardProgramVersionId || String(pinnedInputs?.standardVersionId || '') === String(config?.standardProgramVersionId || '')
  const formalDataValidated = Boolean(
    qualityGates?.validatorReady === true
    && Boolean(config?.validatorProgramVersionId)
    && formalValidatorMatch
    && formalStandardMatch,
  )
  const formalDataStale = Boolean(qualitySnapshot && qualityGates?.validatorReady === true && (!formalValidatorMatch || !formalStandardMatch))

  const dependencies = await captureQualificationDependencies(problemId, db)
  const evolvingDep = dependencies.slots.find(item => item.slot === 'EVOLVING')
  const oiHackGateReady = mode !== 'oi' || hasOiHackGroups(evolvingSlot?.judgeConfig || stableSlot?.judgeConfig || null)
  const evolvingReady = Boolean(evolvingDep && !evolvingDep.writerGateClosed && oiHackGateReady)

  const reports = await db.problemSemanticVerification.findMany({ where: { problemId, writerId: null, status: 'passed' }, orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, inputHash: true, inputSnapshot: true, report: true, createdAt: true } })
  const hackReports = reports.filter(item => Boolean((item.inputSnapshot as Record<string, any>)?.request?.hackVerification))
  const proof = hackReports.find(item => {
    const input = item.inputSnapshot as Record<string, any>, report = item.report as Record<string, any> | null
    return hashQualityEvidence(input) === item.inputHash && semanticReportPassed(input.request, report as any) && report?.outcome === 'passed' && report.hackVerification?.passed === true
      && report.hackVerification.correctPreserved === true && report.hackVerification.wrongKilled === true && report.hackVerification.invalidRejected === true
      && input.request.hackVerification?.configRevision === config?.revision
      && qualificationDependenciesMatch(input.qualificationDependencies, dependencies)
  })
  const hasHistoricalProof = hackReports.length > 0 && !proof

  // 也认可最新的高级发布前质量检查（在评测机通过 Validator + STD (+ OI Classifier) 的正式数据校验）。
  // 仅比对 STABLE 槽与绑定程序源码指纹，启用高级能力或自动初始化 Evolving 不会使正式数据验证过期。
  const releaseQualityMatchesCurrentStable = (input: Record<string, any>) => {
    const pinnedStable = Array.isArray(input?.qualificationDependencies?.slots)
      ? input.qualificationDependencies.slots.find((item: any) => item?.slot === 'STABLE')
      : null
    const currentStable = dependencies.slots.find(item => item.slot === 'STABLE')
    if (!pinnedStable || !currentStable) return false
    if (pinnedStable.graphHash !== currentStable.graphHash || pinnedStable.judgeConfigHash !== currentStable.judgeConfigHash) return false
    const stdOk = Boolean(programStates.standard.version && input?.request?.standard?.source && crypto.createHash('sha256').update(String(input.request.standard.source)).digest('hex') === programStates.standard.version.sourceSha256)
    const valOk = Boolean(programStates.validator.version && input?.request?.validator?.source && crypto.createHash('sha256').update(String(input.request.validator.source)).digest('hex') === programStates.validator.version.sourceSha256)
    const clsOk = mode !== 'oi' || Boolean(programStates.classifier.version && input?.request?.classifier?.source && crypto.createHash('sha256').update(String(input.request.classifier.source)).digest('hex') === programStates.classifier.version.sourceSha256)
    return stdOk && valOk && clsOk
  }
  const releaseQualityProof = reports.find(item => {
    const input = item.inputSnapshot as Record<string, any>, report = item.report as Record<string, any> | null
    return input?.pipelineKind === 'release_quality_check'
      && input?.checkMode === 'advanced'
      && input?.slot === 'STABLE'
      && Boolean(input?.request?.validator)
      && Boolean(input?.request?.standard)
      && (mode !== 'oi' || Boolean(input?.request?.classifier))
      && hashQualityEvidence(input) === item.inputHash
      && semanticReportPassed(input.request, report as any)
      && releaseQualityMatchesCurrentStable(input)
  })
  const effectiveFormalDataValidated = formalDataValidated || Boolean(releaseQualityProof)
  const effectiveFormalDataStale = !effectiveFormalDataValidated && (
    formalDataStale
    || reports.some(item => (item.inputSnapshot as Record<string, any>)?.pipelineKind === 'release_quality_check' && (item.inputSnapshot as Record<string, any>)?.checkMode === 'advanced')
  )
  identity.dependencies = dependencies
  identity.hackVerificationJobId = proof?.id ?? null

  // 高级配置就绪：基础程序与 OI 分组规则配置完成即可同时支持 Hack 与数据贡献；
  // 平台公开题库仍保留独立的 Hack 端到端探针与收录资格门槛。
  const canEnableHack = Boolean(
    hackSupported
    && programStates.standard.passed
    && programStates.validator.passed
    && (mode !== 'oi' || (programStates.classifier.passed && oiHackGateReady)),
  )
  const hackReady = canEnableHack

  return {
    mode,
    config,
    hackSupported,
    hackEnabled: config?.enabled === true,
    hackReady,
    canEnableHack,
    programStates,
    programChecks,
    formalDataValidated: effectiveFormalDataValidated,
    formalDataStale: effectiveFormalDataStale,
    qualitySnapshot,
    evolvingDep,
    evolvingReady,
    oiHackGateReady,
    proof,
    hasHistoricalProof,
    dependencies,
    identity,
  }
}

/**
 * Qualification is also the publication gate. Keep the evaluator identity in
 * the qualification snapshot so a later program switch makes the qualification
 * stale instead of silently changing what a published platform problem runs.
 */
export async function collectPlatformEvaluatorChecks(problemId: number, db: Prisma.TransactionClient = prisma) {
  const hack = await collectHackCapabilityChecks(problemId, db)
  const checks = [
    ...hack.programChecks,
    {
      code: 'FORMAL_DATA_VALIDATOR',
      passed: hack.formalDataValidated,
      message: hack.formalDataValidated ? '当前正式数据已通过 Validator' : '当前正式数据必须全部通过 Validator',
    },
    { code: 'HACK_ENABLED', passed: hack.hackEnabled, message: '平台题必须启用 Hack' },
    { code: 'HACK_TYPE_SUPPORTED', passed: hack.hackSupported, message: '题型必须支持 Hack' },
    { code: 'HACK_EVOLVING_READY', passed: Boolean(hack.evolvingDep && !hack.evolvingDep.writerGateClosed), message: 'Hack 增强数据必须可用' },
    { code: 'HACK_GATE_READY', passed: hack.oiHackGateReady, message: '每个 OI 子任务必须配置反例测试分组' },
  ]
  return { checks, identity: hack.identity, dependencies: hack.dependencies }
}

function serialize(row: any) {
  return {
    id: row.id,
    problemId: row.problemId,
    revision: row.revision,
    status: row.status,
    snapshot: row.snapshot,
    checks: row.checks,
    reviewedById: row.reviewedById,
    reviewedAt: row.reviewedAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function getPlatformProblemQualification(user: JwtPayload, problemId: number) {
  requirePlatformManager(user)
  await loadPlatformProblem(user,problemId)
  const row = await prisma.platformProblemQualification.findUnique({ where: { problemId } })
  return row ? serialize(row) : null
}

type HackProbe = { validInput: string; invalidInput: string; wrongSource: string; wrongLanguage: string }

export async function verifyPlatformProblemQualification(user: JwtPayload, problemId: number, expectedRevision?: number, probe?: HackProbe) {
  requirePlatformManager(user)
  const problem = await loadPlatformProblem(user,problemId)
  const current = await prisma.platformProblemQualification.findUnique({ where: { problemId } })
  if (expectedRevision !== undefined && expectedRevision !== (current?.revision || 0)) {
    throw new PlatformQualificationError(409, 'QUALIFICATION_STALE', '资格检查已更新，请刷新后重试')
  }
  const [statementCount, readiness, evaluator] = await Promise.all([
    prisma.problemStatement.count({ where: { problemId, type: 'statement', isVisible: true, OR: [{ content: { not: '' } }, { fileUrl: { not: null } }] } }),
    getLocalJudgeReadiness(problemId), collectPlatformEvaluatorChecks(problemId),
  ])
  const previous = current?.snapshot as Record<string, any> | undefined
  const hackProbe = probe || previous?.hackProbe as HackProbe | undefined
  const checks = [
    { code: 'STATEMENT_READY', passed: statementCount > 0, message: '必须有可见题面' },
    ...readiness.checks.map(item => ({ code: item.code, passed: item.passed, message: item.passed ? '检查通过' : '评测条件未满足' })),
    ...evaluator.checks,
  ]
  let pending = readiness.pending
  if (!checks.every(item => item.passed) && hackProbe && checks.filter(item => item.code !== 'HACK_END_TO_END_VERIFIED').every(item => item.passed)) {
    try {
      const task = await enqueuePlatformHackVerification(problemId, { ...hackProbe, configRevision: evaluator.dependencies.config!.revision })
      pending = !['passed', 'failed'].includes(task.status)
      checks.push({ code: 'HACK_VERIFICATION_QUEUED', passed: false, message: pending ? '真实 Hack 验证已排队；完成后请重新检查资格' : '请检查验证报告，修正反例或程序后重新验证' })
    } catch {
      checks.push({ code: 'HACK_VERIFICATION_PREREQUISITES', passed: false, message: '无法启动真实验证，请先准备可用数据和评测程序' })
    }
  }
  const qualified = !pending && checks.every(item => item.passed)
  const status = qualified ? 'qualified' : pending ? 'checking' : 'rejected'
  const now = new Date()
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
    const latest = await tx.platformProblemQualification.findUnique({ where: { problemId } })
    if ((latest?.revision || 0) !== (current?.revision || 0)
      || !qualificationDependenciesMatch(await captureQualificationDependencies(problemId, tx), evaluator.dependencies)) {
      throw new PlatformQualificationError(409, 'QUALIFICATION_STALE', '检查期间题目或评测资产已变化，请重新检查')
    }
    const revision = (latest?.revision || 0) + 1
    const snapshot = { problemUpdatedAt: problem.updatedAt.toISOString(), problemStatus: problem.status, statementCount,
      readiness: { ready: readiness.ready, pending: readiness.pending }, evaluator: evaluator.identity,
      dependencies: evaluator.dependencies, ...(hackProbe ? { hackProbe } : {}) } as unknown as Prisma.InputJsonValue
    const record = await tx.platformProblemQualificationRecord.create({ data: { id: crypto.randomUUID(), problemId, revision, status, snapshot, checks, reviewedById: user.userId } })
    const row = await tx.platformProblemQualification.upsert({ where: { problemId },
      create: { id: crypto.randomUUID(), problemId, revision, historyId: record.id, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now },
      update: { revision, historyId: record.id, status, snapshot, checks, reviewedById: user.userId, reviewedAt: now, expiresAt: null } })
    return serialize(row)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
}

/** 发布前在写入事务内复核资产质量报告，禁止在资产变更后复用旧检查结果。 */
export async function assertPlatformPublication(tx: Prisma.TransactionClient, problemId: number) {
  if (await hasPassedCurrentReleaseQuality(problemId, tx)) {
    return
  }
  const qualification = await tx.platformProblemQualification.findUnique({ where: { problemId }, include: { History: true } })
  const snapshot = qualification?.History?.snapshot as Record<string, unknown> | undefined
  if (qualification?.status === 'qualified' && qualification.History?.status === 'qualified'
    && snapshot?.dependencies && qualificationDependenciesMatch(snapshot.dependencies, await captureQualificationDependencies(problemId, tx))) {
    return
  }
  throw new PlatformQualificationError(409, 'PLATFORM_PUBLISH_QUALITY_CHECK_REQUIRED', '请先通过上方的「发布前质量检查」后再发布')
}
