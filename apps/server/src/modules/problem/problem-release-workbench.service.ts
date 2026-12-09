import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { findManageableProblem } from './application/problem-route.service'
import { getBasicEvaluationReadiness } from './problem.judge-readiness.service'
import { collectHackCapabilityChecks } from './problem-platform-qualification.service'
import { qualificationHash, qualificationDependenciesMatch } from './problem-platform-identity'
import { parseJudgeConfig, resolveJudgeMode } from './problem.hack.service'
import { getProblemQuality } from './problem.quality.service'
import { getProblemReleaseQualityView } from './problem-release-quality.service'

type ReleaseStatus = 'passed' | 'failed' | 'pending' | 'checking' | 'not_applicable' | 'evidence_expired'
type Action = { label: string; href: string | null; operation: string | null }
type Asset = { kind: string; id: string | null; version: string | null; revision: string | null; sha256: string | null; fingerprint: string | null }
type Check = {
  code: string
  name: string
  status: ReleaseStatus
  purpose: string
  asset: Asset
  execution: { result: string | null; jobId: string | null; reportId: string | null; summary: string | null }
  evidence: { id: string | null; version: string | null; summary: string | null; createdAt: string | null; expiresAt: string | null; staleReasons: string[] }
  checkedAt: string | null
  failureReason: string | null
  action: Action | null
}

const emptyAsset = (kind: string): Asset => ({ kind, id: null, version: null, revision: null, sha256: null, fingerprint: null })
const emptyEvidence = () => ({ id: null, version: null, summary: null, createdAt: null, expiresAt: null, staleReasons: [] as string[] })
const checkNames: Record<string, string> = {
  CONFIG_REQUIRED: '评测配置', CONFIG_NOT_APPLIED: '评测配置', CONFIG_VALID: '评测配置', SCORING_VALID: '评分与分组安排', TESTDATA_COMPLETE: '正式测试数据',
  TESTDATA_INVENTORY_COVERAGE: '正式数据库存覆盖', CHECKER_READY: '答案检查程序', INTERACTOR_READY: '交互程序', MANAGER_READY: '通信管理程序',
  TESTDATA_HOME_READY: '正式数据已部署', JUDGE_HOME_CONNECTED: '评测节点在线', DATA_UNCHANGED: '评测数据未变化', WRITER_GATE_CLOSED: '数据写入状态',
}
const checkPurposes: Record<string, string> = {
  CONFIG_REQUIRED: '确认评测规则已经保存并应用，系统才能编译、运行和判定这道题。',
  CONFIG_NOT_APPLIED: '确认评测规则已经保存并应用，系统才能编译、运行和判定这道题。',
  CONFIG_VALID: '确认已应用的评测配置与当前赛制一致。',
  SCORING_VALID: '确认评分、子任务、分组和测试点安排完整。',
  TESTDATA_COMPLETE: '确认当前 Stable 槽包含可用于正式评测的输入与输出。',
}
const actionFor = (problemId: number, section: string, focus?: string, label = '前往处理', operation: string | null = null): Action => ({
  label,
  href: operation ? null : `/problems/${problemId}/manage?section=${encodeURIComponent(section)}${focus ? `&focus=${encodeURIComponent(focus)}` : ''}`,
  operation,
})

function check(input: {
  problemId: number
  code: string
  name: string
  passed?: boolean
  pending?: boolean
  awaitingSetup?: boolean
  applicable?: boolean
  purpose: string
  section: string
  focus?: string
  actionLabel?: string
  actionOperation?: string | null
  asset?: Partial<Asset>
  execution?: Partial<Check['execution']>
  evidence?: Partial<Check['evidence']>
  evidenceExpired?: boolean
  failureReason?: string | null
}): Check {
  const status: ReleaseStatus = input.applicable === false
    ? 'not_applicable'
    : input.evidenceExpired
      ? 'evidence_expired'
      : input.pending
        ? 'checking'
        : input.passed
          ? 'passed'
          : input.awaitingSetup
            ? 'pending'
            : 'failed'
  return {
    code: input.code,
    name: input.name,
    status,
    purpose: input.purpose,
    asset: { ...emptyAsset('none'), ...input.asset },
    execution: { result: null, jobId: null, reportId: null, summary: null, ...input.execution },
    evidence: { ...emptyEvidence(), ...input.evidence },
    checkedAt: input.evidence?.createdAt || null,
    failureReason: input.failureReason ?? (status === 'failed' ? '检查条件尚未满足' : status === 'evidence_expired' ? '当前证据与资产版本不匹配' : null),
    action: status === 'passed' || status === 'not_applicable'
      ? null
      : actionFor(input.problemId, input.section, input.focus, input.actionLabel || '前往处理', input.actionOperation ?? null),
  }
}

function sectionStatus(checks: Check[]): ReleaseStatus {
  if (!checks.length) return 'not_applicable'
  if (checks.some(item => item.status === 'checking')) return 'checking'
  if (checks.some(item => item.status === 'failed')) return 'failed'
  if (checks.some(item => item.status === 'evidence_expired')) return 'evidence_expired'
  if (checks.some(item => item.status === 'pending')) return 'pending'
  if (checks.every(item => item.status === 'not_applicable')) return 'not_applicable'
  if (checks.every(item => item.status === 'passed' || item.status === 'not_applicable')) return 'passed'
  return 'pending'
}

function jobCheck(problemId: number, code: string, name: string, purpose: string, section: string, version: any, job: any, mode: 'compile' | 'preflight') {
  const passed = job?.status === 'completed' && !job.errorCode && (!job.report || (job.report as any).passed !== false)
  const pending = Boolean(job && !['completed', 'failed', 'cancelled'].includes(job.status))
  return check({ problemId, code, name, passed, pending, purpose, section, focus: 'programs', asset: { kind: version?.Program?.kind || 'program', id: version ? String(version.id) : null, version: version ? `v${version.versionNumber}` : null, sha256: version?.sourceSha256 || null, fingerprint: version ? qualificationHash({ id: version.id, sha256: version.sourceSha256 }) : null }, execution: { result: job?.status || (version ? version.compileStatus : null), jobId: job ? String(job.id) : null, reportId: job ? String(job.id) : null, summary: job?.errorMessage || (passed ? '执行通过' : null) }, evidence: { id: job ? String(job.id) : null, version: mode, summary: job?.errorMessage || null, createdAt: job?.finishedAt?.toISOString?.() || job?.createdAt?.toISOString?.() || null }, failureReason: version ? (job?.errorMessage || (mode === 'compile' && version.compileStatus !== 'passed' ? version.compileMessage : null)) : '尚未绑定当前版本' })
}

export async function getProblemReleaseWorkbench(user: JwtPayload, problemId: number) {
  const problem = await findManageableProblem(user, problemId)
  if (!problem) return null
  const [basicReadiness, hackCapability, quality, slots, checkers, qualification, admissions, qualificationHistory] = await Promise.all([
    getBasicEvaluationReadiness(problem.id),
    collectHackCapabilityChecks(problem.id),
    getProblemQuality(user, problem.id),
    prisma.problemTestSetSlot.findMany({ where: { problemId: problem.id }, select: { slot: true, graphHash: true, fencingToken: true, writerGateClosed: true, datasetManifestHash: true }, orderBy: { slot: 'asc' } }),
    prisma.problemChecker.findMany({ where: { problemId: problem.id }, orderBy: { uploadedAt: 'desc' }, take: 1 }),
    prisma.platformProblemQualification.findUnique({ where: { problemId: problem.id } }),
    prisma.platformProblemAdmission.findMany({ where: { OR: [{ sourceProblemId: problem.id }, { approvedProblemId: problem.id }] }, include: { Candidate: true, SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, updatedAt: true } } }, orderBy: { updatedAt: 'desc' }, take: 1 }),
    prisma.platformProblemQualificationRecord.findMany({ where: { problemId: problem.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ])

  const readiness = basicReadiness.rawReadiness
  const config = hackCapability.config
  const judgeMode = resolveJudgeMode(parseJudgeConfig(problem.judgeConfig || null))
  const dependencies = hackCapability.dependencies
  const assetFingerprint = qualificationHash(dependencies)

  // 1. 基础配置层（保证题目能够正常提交、评测、用于作业与比赛）
  const basicChecks: Check[] = basicReadiness.checks.map(item => check({
    problemId: problem.id,
    code: item.code,
    name: item.name,
    passed: item.passed,
    pending: item.pending,
    purpose: item.purpose,
    section: item.section,
    focus: item.focus,
    actionLabel: item.actionLabel,
    failureReason: item.failureReason,
  }))
  const basicPassedCount = basicChecks.filter(item => item.status === 'passed').length
  const basicLayer = {
    status: sectionStatus(basicChecks),
    passedCount: basicPassedCount,
    totalCount: basicChecks.length,
    checks: basicChecks,
    runtimeStatus: basicReadiness.runtimeStatus,
  }

  // 保留兼容的 localReadiness（同样隐藏内部 DATA_UNCHANGED）
  const localChecks = readiness.checks
    .filter(item => item.code !== 'DATA_UNCHANGED')
    .map(item => check({ problemId: problem.id, code: item.code, name: checkNames[item.code] || '评测条件', passed: item.passed, pending: readiness.pending, purpose: checkPurposes[item.code] || '确认当前配置和正式数据可以交给本地 Judge 执行。', section: item.section === 'judge' ? 'judge' : 'testdata', focus: item.focus, failureReason: item.passed ? null : ['CONFIG_REQUIRED', 'CONFIG_NOT_APPLIED'].includes(item.code) ? '评测配置待处理' : '当前本地评测条件尚未满足' }))
  const localSection = { status: sectionStatus(localChecks), checks: localChecks }

  // 评测程序验证详情（供技术详情与兼容字段使用）
  const pointerIds = [config?.standardProgramVersionId, config?.validatorProgramVersionId, config?.classifierProgramVersionId].filter(Boolean).map(Number)
  const versions = pointerIds.length
    ? await prisma.problemJudgeProgramVersion.findMany({ where: { id: { in: [...new Set(pointerIds)] }, problemId: String(problem.id) }, include: { Program: true }, orderBy: { id: 'asc' } })
    : []
  const jobs = versions.length ? await prisma.problemJudgeProgramVerificationJob.findMany({ where: { problemId: problem.id, versionId: { in: versions.map(item => item.id) } }, orderBy: { createdAt: 'desc' } }) : []
  const latestJob = (versionId: number, mode: string) => jobs.find(job => job.versionId === versionId && job.mode === mode)
  const qualitySnapshot: any = quality.testSetQuality || null
  const gates = (qualitySnapshot?.evidence as any)?.gates || {}
  const pinned = (qualitySnapshot?.evidence as any)?.pinnedInputs || {}
  const programs: any[] = []
  const addProgram = (kind: 'standard' | 'validator' | 'classifier' | 'checker', version: any, orderIndex: number | null, applicable = true) => {
    const compile = kind === 'checker' ? check({ problemId: problem.id, code: 'CHECKER_COMPILE', name: 'Checker 编译与安装', passed: Boolean(checkers.length), applicable, purpose: '确认答案检查程序已绑定并可用于正式评测', section: 'judge', focus: 'checker', asset: checkers[0] ? { kind: 'checker', id: checkers[0].id, version: checkers[0].uploadedAt.toISOString(), fingerprint: qualificationHash(checkers[0]) } : undefined, evidence: { createdAt: checkers[0]?.uploadedAt.toISOString() || null }, failureReason: checkers.length ? null : '尚未绑定 Checker' }) : jobCheck(problem.id, `${kind.toUpperCase()}_COMPILE`, `${kind} 编译`, '确认当前绑定程序可以编译执行', 'testdata', version, latestJob(version?.id, 'compile'), 'compile')
    const preflight = kind === 'checker' ? compile : jobCheck(problem.id, `${kind.toUpperCase()}_PREFLIGHT`, `${kind} 协议预检`, '确认程序协议和固定夹具检查通过', 'testdata', version, latestJob(version?.id, 'preflight'), 'preflight')
    const gateKey = `${kind}Ready`
    const pinnedVersionKey = `${kind}VersionId`
    const versionPinned = kind === 'checker' ? true : (!version ? false : String(pinned[pinnedVersionKey] || '') === String(version.id))
    const formalPassed = applicable && Boolean(gates[gateKey] && versionPinned && (!qualitySnapshot?.isStale))
    const evidenceExpired = applicable && Boolean(qualitySnapshot?.isStale || (qualitySnapshot && !versionPinned))
    const formal = check({ problemId: problem.id, code: `${kind.toUpperCase()}_FORMAL_DATA`, name: `${kind} 正式数据验证`, passed: formalPassed, evidenceExpired, applicable, purpose: '确认当前版本已通过 Stable 正式数据验证', section: 'testdata', focus: 'promotion', asset: version ? { kind, id: String(version.id), version: `v${version.versionNumber}`, sha256: version.sourceSha256, fingerprint: qualificationHash({ id: version.id, sha256: version.sourceSha256 }) } : emptyAsset(kind), execution: { result: qualitySnapshot?.qualityStatus || null, jobId: qualitySnapshot ? String((quality as any).jobs?.find((item: any) => item.graphHash === qualitySnapshot.graphHash)?.id || '') || null : null, reportId: qualitySnapshot?.id || null, summary: formalPassed ? '正式数据验证通过' : null }, evidence: { id: qualitySnapshot?.id || null, version: qualitySnapshot?.qualityRuleVersion || null, summary: qualitySnapshot?.qualityStatus || null, createdAt: qualitySnapshot?.createdAt || null, staleReasons: qualitySnapshot?.reasons || [] }, failureReason: qualitySnapshot?.isStale ? '质量证据已过期' : versionPinned ? (gates[gateKey] ? null : '当前正式数据尚未通过该程序验证') : '质量证据绑定的程序版本已变化' })
    programs.push({ kind, orderIndex, name: kind, applicable, asset: version ? { kind, id: String(version.id), version: `v${version.versionNumber}`, revision: null, sha256: version.sourceSha256, fingerprint: qualificationHash({ id: version.id, sha256: version.sourceSha256 }) } : emptyAsset(kind), compile, preflight, formalDataValidation: formal })
  }
  const byId = new Map(versions.map(item => [item.id, item]))
  addProgram('standard', config?.standardProgramVersionId ? byId.get(Number(config.standardProgramVersionId)) : undefined, null)
  addProgram('validator', config?.validatorProgramVersionId ? byId.get(Number(config.validatorProgramVersionId)) : undefined, null)
  addProgram('classifier', config?.classifierProgramVersionId ? byId.get(Number(config.classifierProgramVersionId)) : undefined, null, judgeMode === 'oi')
  addProgram('checker', undefined, null)
  const evaluatorChecks = programs.flatMap(item => [item.compile, item.preflight, item.formalDataValidation])
  const evaluatorSection = { status: sectionStatus(evaluatorChecks), programs }

  // 2. 高级配置层（Hack 能力与测试数据增强，Generator 不作为阻断项，底层数据槽由系统自动维护）
  const stdState = hackCapability.programStates.standard
  const valState = hackCapability.programStates.validator
  const clsState = hackCapability.programStates.classifier
  const canTriggerFormalValidation = basicReadiness.basicReady && stdState.passed && valState.passed && (judgeMode !== 'oi' || clsState.passed)
  const missingProgramFocus = !stdState.passed ? 'standard' : !valState.passed ? 'validator' : 'classifier'
  const advancedChecks: Check[] = [
    check({
      problemId: problem.id,
      code: 'STANDARD_PROGRAM',
      name: '标准程序（STD）',
      passed: stdState.passed,
      awaitingSetup: !stdState.configured,
      applicable: hackCapability.hackSupported,
      purpose: '为新的 Hack 输入计算标准答案。',
      section: 'testdata',
      focus: 'standard',
      actionLabel: '配置程序',
      asset: stdState.version ? { kind: 'standard', id: String(stdState.version.id), version: `v${stdState.version.versionNumber}`, sha256: stdState.version.sourceSha256 } : undefined,
      failureReason: stdState.passed ? null : stdState.configured ? '标准程序未编译通过、未完成预检或未启用' : '尚未配置并启用标准程序（STD）',
    }),
    check({
      problemId: problem.id,
      code: 'VALIDATOR_PROGRAM',
      name: '输入检查程序（Validator）',
      passed: valState.passed,
      awaitingSetup: !valState.configured,
      applicable: hackCapability.hackSupported,
      purpose: '防止超范围、非法格式等无效输入进入评测。',
      section: 'testdata',
      focus: 'validator',
      actionLabel: '配置程序',
      asset: valState.version ? { kind: 'validator', id: String(valState.version.id), version: `v${valState.version.versionNumber}`, sha256: valState.version.sourceSha256 } : undefined,
      failureReason: valState.passed ? null : valState.configured ? '输入检查程序未编译通过、未完成预检或未启用' : '尚未配置并启用输入检查程序（Validator）',
    }),
    check({
      problemId: problem.id,
      code: 'CLASSIFIER_PROGRAM',
      name: '分组判定程序（Classifier）',
      passed: clsState.passed,
      awaitingSetup: !clsState.configured,
      applicable: hackCapability.hackSupported && judgeMode === 'oi',
      purpose: '在 OI 赛制中自动确定新数据归属的子任务。',
      section: 'testdata',
      focus: 'classifier',
      actionLabel: '配置程序',
      asset: clsState.version ? { kind: 'classifier', id: String(clsState.version.id), version: `v${clsState.version.versionNumber}`, sha256: clsState.version.sourceSha256 } : undefined,
      failureReason: judgeMode !== 'oi' ? null : clsState.passed ? null : clsState.configured ? '分组判定程序未编译通过、未完成预检或未启用' : 'OI 赛制启用 Hack 需要配置分组判定程序（Classifier）',
    }),
    ...(judgeMode === 'oi' ? [check({
      problemId: problem.id,
      code: 'OI_HACK_GATE',
      name: 'OI Hack 分组规则',
      passed: hackCapability.oiHackGateReady,
      applicable: hackCapability.hackSupported,
      purpose: '确认每个 OI 子任务均配置了用于反例判定的分组规则。',
      section: 'testdata',
      focus: 'groups',
      actionLabel: '配置分组',
      failureReason: hackCapability.oiHackGateReady ? null : '部分 OI 子任务尚未配置 Hack Gate 分组',
    })] : []),
    check({
      problemId: problem.id,
      code: 'FORMAL_DATA_VALIDATOR',
      name: '正式数据合法性验证',
      passed: hackCapability.formalDataValidated,
      awaitingSetup: !hackCapability.qualitySnapshot,
      evidenceExpired: hackCapability.formalDataStale || Boolean(qualitySnapshot?.isStale),
      applicable: hackCapability.hackSupported,
      purpose: '确认当前正式测试数据全部通过 Validator 与 STD 验证。',
      section: canTriggerFormalValidation ? 'publish' : 'testdata',
      focus: canTriggerFormalValidation ? undefined : missingProgramFocus,
      actionLabel: canTriggerFormalValidation ? '开始验证' : '配置程序',
      actionOperation: canTriggerFormalValidation ? 'verify_formal_data' : null,
      evidence: { id: hackCapability.qualitySnapshot ? String(hackCapability.qualitySnapshot.id) : null, summary: hackCapability.qualitySnapshot?.qualityStatus || null, createdAt: hackCapability.qualitySnapshot?.createdAt?.toISOString?.() || null },
      failureReason: hackCapability.formalDataValidated
        ? null
        : hackCapability.formalDataStale || qualitySnapshot?.isStale
          ? '程序或数据已更新，正式数据合法性验证证据已过期，请重新验证'
          : canTriggerFormalValidation
            ? '尚未完成当前正式数据的 Validator 合法性验证'
            : '请先完成基础配置并启用 STD 与 Validator 后，再执行验证',
    }),
    check({
      problemId: problem.id,
      code: 'HACK_END_TO_END_VERIFIED',
      name: 'Hack 运行验证',
      passed: Boolean(hackCapability.proof),
      awaitingSetup: !hackCapability.proof && !hackCapability.hasHistoricalProof,
      evidenceExpired: hackCapability.hasHistoricalProof,
      applicable: hackCapability.hackSupported,
      purpose: '验证正确程序不被误杀、错误程序能被反例识别、非法输入会被拒绝。',
      section: 'publish',
      actionLabel: '查看条件',
      actionOperation: 'open_hack_probe',
      execution: { result: hackCapability.proof ? 'passed' : null, jobId: hackCapability.proof?.id || null, reportId: hackCapability.proof?.id || null, summary: hackCapability.proof ? '真实 Hack 验证通过' : null },
      evidence: { id: hackCapability.proof?.id || null, summary: hackCapability.proof ? '真实 Hack 验证通过' : null, createdAt: hackCapability.proof?.createdAt?.toISOString?.() || null },
      failureReason: hackCapability.proof
        ? null
        : hackCapability.hasHistoricalProof
          ? '程序或数据已变化，历史 Hack 运行验证已过期，请重新验证'
          : '尚未完成 Hack 端到端运行验证',
    }),
  ]
  const applicableAdvancedChecks = advancedChecks.filter(item => item.status !== 'not_applicable')
  const advancedPassedCount = applicableAdvancedChecks.filter(item => item.status === 'passed').length
  const canEnableHack = basicReadiness.basicReady && hackCapability.canEnableHack
  const hackReady = basicReadiness.basicReady && hackCapability.hackReady
  const advancedLayer = {
    status: hackCapability.hackSupported ? sectionStatus(advancedChecks) : 'not_applicable' as ReleaseStatus,
    passedCount: advancedPassedCount,
    totalCount: applicableAdvancedChecks.length,
    applicable: hackCapability.hackSupported,
    checks: advancedChecks,
    hackEnabled: hackCapability.hackEnabled,
    canEnableHack,
    hackSupported: hackCapability.hackSupported,
    hackConfigRevision: config?.revision ?? 0,
    programs: {
      standardVersionId: config?.standardProgramVersionId ?? null,
      validatorVersionId: config?.validatorProgramVersionId ?? null,
      classifierVersionId: config?.classifierProgramVersionId ?? null,
    },
  }

  // 兼容字段 dataQualityHack
  const hackProof = hackCapability.proof?.id || ((qualification?.snapshot as any)?.evaluator?.hackVerificationJobId) || null
  const dataChecks = [
    check({ problemId: problem.id, code: 'STABLE_QUALITY', name: 'Stable 正式数据质量', passed: Boolean(qualitySnapshot && !qualitySnapshot.isStale && qualitySnapshot.qualityStatus === 'READY'), evidenceExpired: Boolean(qualitySnapshot?.isStale), purpose: '确认当前 Stable 正式数据有匹配的质量证据', section: 'testdata', focus: 'promotion', asset: slots.find(item => item.slot === 'STABLE') ? { kind: 'stable_data', id: slots.find(item => item.slot === 'STABLE')!.graphHash, version: `v${slots.find(item => item.slot === 'STABLE')!.fencingToken}`, fingerprint: slots.find(item => item.slot === 'STABLE')!.graphHash } : undefined, evidence: { id: qualitySnapshot?.id || null, version: qualitySnapshot?.qualityRuleVersion || null, summary: qualitySnapshot?.qualityStatus || null, createdAt: qualitySnapshot?.createdAt || null, staleReasons: qualitySnapshot?.reasons || [] }, failureReason: qualitySnapshot?.isStale ? 'Stable 质量证据已过期' : qualitySnapshot ? null : '尚未生成 Stable 质量报告' }),
    check({ problemId: problem.id, code: 'HACK_END_TO_END_VERIFIED', name: '真实 Hack 验证', passed: Boolean(hackProof), purpose: '确认正确程序不误杀、错误程序可被识别、非法输入被拒绝', section: 'publish', actionOperation: 'open_hack_probe', execution: { result: hackProof ? 'passed' : null, jobId: hackProof, reportId: hackProof, summary: hackProof ? '真实 Hack 验证通过' : null }, evidence: { id: hackProof, summary: hackProof ? '真实验证报告通过' : null }, failureReason: hackProof ? null : '尚未完成当前评测资产的真实 Hack 验证' }),
  ]
  const dataSection = { status: sectionStatus(dataChecks), checks: dataChecks, notes: ['Hack 验证成功不代表候选数据已采用，不代表 Evolving 已晋升 Stable，也不代表贡献奖励已结算。'] }

  // 3. 平台题库发布层（保留现有严格平台收录准入政策）
  const admission = admissions[0] ? await import('./platform-problem-admission.service').then(module => module.getPlatformAdmission(user, admissions[0].id)) : null
  const admissionApplicable = problem.libraryScope !== 'personal'
  const qualificationSnapshotMatches = Boolean(qualification?.snapshot && qualificationDependenciesMatch((qualification.snapshot as any).dependencies || null, dependencies))
  const qualificationStatus = qualification && qualification.status === 'qualified' && !qualificationSnapshotMatches ? 'stale' : qualification?.status || null
  const qualificationDto = qualification ? { id: qualification.id, problemId: qualification.problemId, revision: qualification.revision, status: qualificationStatus || qualification.status, snapshot: qualification.snapshot as Record<string, unknown>, checks: qualification.checks as Array<{ code: string; passed: boolean; message: string }>, reviewedById: qualification.reviewedById, reviewedAt: qualification.reviewedAt, expiresAt: qualification.expiresAt, createdAt: qualification.createdAt, updatedAt: qualification.updatedAt } : null
  const admissionChecks = [
    check({
      problemId: problem.id,
      code: 'PLATFORM_QUALIFICATION',
      name: '平台收录资格',
      passed: qualificationStatus === 'qualified' && qualificationSnapshotMatches,
      pending: qualificationStatus === 'checking',
      awaitingSetup: !qualification,
      evidenceExpired: qualificationStatus === 'stale',
      applicable: admissionApplicable && problem.libraryScope === 'platform',
      purpose: '根据平台题库收录标准检查完整评测资产与 Hack 验证资格。',
      section: 'publish',
      actionLabel: '检查发布资格',
      actionOperation: 'verify_qualification',
      failureReason: qualificationStatus === 'stale' ? '评测资产已变化，需要重新检查资格' : qualification ? '平台资格检查尚未通过' : '尚未执行平台收录资格检查',
    }),
    check({
      problemId: problem.id,
      code: 'PLATFORM_HUMAN_REVIEW',
      name: '平台人工审核',
      passed: admission?.status === 'APPROVED',
      applicable: admissionApplicable && Boolean(admission),
      purpose: '确认平台管理员已批准该题进入平台题库。',
      section: 'publish',
      failureReason: admission ? `当前申请状态为 ${admission.status}` : '尚未提交平台收录申请',
    }),
  ]
  const admissionSection = { status: sectionStatus(admissionChecks), applicable: admissionApplicable, admission, qualification: qualificationDto, checks: admissionChecks }

  const stable = slots.find(item => item.slot === 'STABLE')
  const publicationChecks = [...localChecks, ...evaluatorChecks, ...dataChecks, ...admissionChecks]
  const publicationApplicable = problem.libraryScope === 'platform'
  const publicationReasons = publicationChecks.filter(item => item.status !== 'passed' && item.status !== 'not_applicable').map(item => item.failureReason || item.name)
  const publicationAssets = [...programs.map(item => item.asset), ...(stable ? [{ kind: 'stable_data', id: stable.graphHash, version: `v${stable.fencingToken}`, revision: String(stable.fencingToken), sha256: stable.datasetManifestHash, fingerprint: stable.graphHash }] : []), { kind: 'judge_config', id: null, version: null, revision: config ? String(config.revision) : null, sha256: null, fingerprint: qualificationHash({ config: dependencies.config, slots: dependencies.slots.map(item => item.judgeConfigHash) }) }]
  const publication = { status: publicationApplicable ? sectionStatus(publicationChecks) : 'not_applicable' as ReleaseStatus, applicable: publicationApplicable, canPublish: publicationApplicable && publicationReasons.length === 0 && problem.status !== 'published', reasons: publicationReasons, assetFingerprint, stableData: stable ? { graphHash: stable.graphHash, fencingToken: stable.fencingToken, version: `v${stable.fencingToken}` } : null, assets: publicationAssets, checks: publicationChecks, checkedAt: new Date().toISOString() }

  const platformPublishLayer = {
    status: publicationApplicable ? sectionStatus(admissionChecks) : 'not_applicable' as ReleaseStatus,
    applicable: admissionApplicable,
    canPublish: publication.canPublish,
    qualificationStatus,
    qualificationRevision: qualification?.revision ?? 0,
    reasons: publicationReasons,
    admissionId: admission?.id ?? null,
    admissionStatus: admission?.status ?? null,
    checks: admissionChecks,
  }

  const capabilities = {
    basicReady: basicReadiness.basicReady,
    basicPending: basicReadiness.pending,
    judgeNodeOnline: basicReadiness.runtimeStatus.judgeNodeOnline,
    hackReady,
    hackEnabled: hackCapability.hackEnabled,
    hackSupported: hackCapability.hackSupported,
    canEnableHack,
    hackConfigRevision: config?.revision ?? 0,
    platformPublishReady: publicationApplicable && publicationReasons.length === 0,
    platformApplicable: admissionApplicable,
  }

  const history = [
    ...qualificationHistory.map(item => ({ id: item.id, type: 'platform_qualification', status: item.status, assetFingerprint: (item.snapshot as any)?.dependencies ? qualificationHash((item.snapshot as any).dependencies) : null, evidenceId: item.id, jobId: null, actor: item.reviewedById ? String(item.reviewedById) : null, createdAt: item.createdAt, summary: item.status === 'qualified' ? '平台资格检查通过' : '平台资格检查未通过' })),
    ...((quality.qualityHistory || []).map((item: any) => ({ id: String(item.id), type: 'quality_snapshot', status: item.qualityStatus, assetFingerprint: item.graphHash, evidenceId: String(item.id), jobId: null, actor: null, createdAt: item.createdAt, summary: item.isStale ? '质量证据已过期' : '质量快照' }))),
  ].slice(0, 50)

  // overview 不再混算所有区域阻断数：以基础配置待处理项为主，反映题目能否正常评测。
  const basicBlockingCount = basicChecks.filter(item => item.status !== 'passed' && item.status !== 'not_applicable').length
  const overviewStatus: ReleaseStatus = basicLayer.status
  const nextAction = basicChecks.find(item => item.action)?.action || null
  const releaseQuality = await getProblemReleaseQualityView(problem.id, basicReadiness.basicReady, judgeMode)

  return {
    problem: { id: problem.id, libraryScope: problem.libraryScope === 'school' ? 'organization' : problem.libraryScope, status: problem.status, judgeMode, updatedAt: problem.updatedAt },
    overview: { status: overviewStatus, blockingCount: basicBlockingCount, nextAction, checkedAt: new Date().toISOString(), assetFingerprint },
    capabilities,
    layers: {
      basic: basicLayer,
      advanced: advancedLayer,
      platformPublish: platformPublishLayer,
    },
    releaseQuality,
    sections: { localReadiness: localSection, evaluatorVerification: evaluatorSection, dataQualityHack: dataSection, admission: admissionSection, publication, history },
  }
}
