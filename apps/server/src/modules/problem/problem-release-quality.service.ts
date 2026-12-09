import crypto from 'node:crypto'
import yaml from 'js-yaml'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import type {
  QualityEvaluationVerificationRequest,
  QualityEvaluationVerificationResult,
} from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../prisma'
import { findManageableProblem } from './application/problem-route.service'
import { getBasicEvaluationReadiness } from './problem.judge-readiness.service'
import { parseJudgeConfig, resolveJudgeMode } from './problem.hack.service'
import { captureQualificationDependencies, qualificationHash } from './problem-platform-identity'
import { semanticReportPassed } from './problem-platform-semantic-policy'
import { hashQualityEvidence } from './problem.quality-hash'
import { loadTestSetSlotSpec, testSetSlotAbsolutePath, type TestSetSlotSpec } from './problem.testset-slot.service'
import { judgeLocalDataMode, judgeLocalDataPath, replicatedJudgeData } from '../judge/application/judge-data-replica.service'
import { portableProblemConfig } from '../judge/application/judge-portable-config'
import { standardProgramFileIo } from '../judge/domain/submission-io'

export type ReleaseQualityMode = 'basic' | 'advanced'
export type ReleaseQualityStageStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped' | 'stale'

export class ReleaseQualityError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message)
  }
}

type CaseMeta = {
  index: number
  key: string
  inputName: string
  outputName: string
  source: 'sample' | 'official'
  subtaskId: number | null
}

type ReleaseQualitySnapshot = {
  pipelineKind: 'release_quality_check'
  checkMode: ReleaseQualityMode
  judgeMode: 'acm' | 'oi'
  slot: 'STABLE'
  datasetManifestHash: string | null
  evaluatorHash: string
  assetFingerprint: string
  hasReferenceEvidence: boolean
  caseCount: number
  casesMeta: CaseMeta[]
  qualificationDependencies: Awaited<ReturnType<typeof captureQualificationDependencies>>
  request: Omit<QualityEvaluationVerificationRequest, 'home' | 'jobId' | 'fencingToken'>
}

export interface ReleaseQualityStageItem {
  step: number
  code: string
  name: string
  description: string
  status: ReleaseQualityStageStatus
  summary: string
}

export interface ReleaseQualityFailureItem {
  stageCode: string
  stageName: string
  caseIndex: number | null
  inputName: string | null
  outputName: string | null
  verdict: string | null
  timeMs: number | null
  memoryKb: number | null
  title: string
  detail: string
  actionLabel: string
  actionHref: string
}

export interface ReleaseQualityPipelineView {
  status: 'not_started' | 'running' | 'passed' | 'failed' | 'stale'
  mode: ReleaseQualityMode
  recommendedMode: ReleaseQualityMode
  judgeMode: 'acm' | 'oi'
  caseCount: number
  stale: boolean
  running: boolean
  canTriggerBasic: boolean
  canTriggerAdvanced: boolean
  canPublishBasic: boolean
  canPublishAdvanced: boolean
  jobId: string | null
  judgeId: string | null
  assetFingerprint: string
  checkedAt: string | null
  stages: ReleaseQualityStageItem[]
  failures: ReleaseQualityFailureItem[]
  report: {
    executedStages: number
    passedStages: number
    failedStages: number
    skippedStages: number
    allowPublish: boolean
    stdConsistencyNote: string
    hasReferenceEvidence: boolean
    summary: string
  } | null
}

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

async function resolveBoundPrograms(problemId: number, db: Prisma.TransactionClient = prisma) {
  const [hackConfig, activePrograms] = await Promise.all([
    db.problemHackConfig.findUnique({
      where: { problemId },
      select: {
        revision: true,
        standardProgramVersionId: true,
        validatorProgramVersionId: true,
        classifierProgramVersionId: true,
      },
    }),
    db.problemJudgeProgram.findMany({
      where: { problemId, status: 'active', currentVersionId: { not: null } },
      select: { kind: true, currentVersionId: true },
    }),
  ])

  const pickVersionId = (kind: 'standard' | 'validator' | 'classifier'): number | null => {
    const fromHack = kind === 'standard'
      ? hackConfig?.standardProgramVersionId
      : kind === 'validator'
        ? hackConfig?.validatorProgramVersionId
        : hackConfig?.classifierProgramVersionId
    if (fromHack && /^\d+$/.test(String(fromHack))) return Number(fromHack)
    const fromProgram = activePrograms.find(item => item.kind === kind)?.currentVersionId
    if (fromProgram && /^\d+$/.test(String(fromProgram))) return Number(fromProgram)
    return null
  }

  const wantedIds = [pickVersionId('standard'), pickVersionId('validator'), pickVersionId('classifier')]
    .filter((id): id is number => id !== null)
  const versions = wantedIds.length
    ? await db.problemJudgeProgramVersion.findMany({
        where: { id: { in: [...new Set(wantedIds)] }, problemId: String(problemId) },
        include: { Program: { select: { kind: true, status: true, currentVersionId: true } } },
      })
    : []
  const byId = new Map(versions.map(item => [item.id, item]))

  const valid = (kind: 'standard' | 'validator' | 'classifier') => {
    const id = pickVersionId(kind)
    if (id === null) return null
    const version = byId.get(id)
    if (!version) return null
    if (version.Program.kind !== kind || version.Program.status !== 'active') return null
    if (version.compileStatus !== 'passed' || !['active', 'verified'].includes(version.lifecycleStatus)) return null
    if (sha256(version.source) !== version.sourceSha256) return null
    return version
  }

  return {
    standard: valid('standard'),
    validator: valid('validator'),
    classifier: valid('classifier'),
  }
}

async function computeReleaseAssetFingerprint(problemId: number, db: Prisma.TransactionClient = prisma) {
  const [problem, statements, checkers, dependencies, programs] = await Promise.all([
    db.problem.findUnique({
      where: { id: problemId },
      select: { title: true, timeLimit: true, memoryLimit: true, judgeConfig: true, problemType: true, allowedLanguages: true },
    }),
    db.problemStatement.findMany({
      where: { problemId, type: 'statement', isVisible: true },
      orderBy: { id: 'asc' },
      select: { id: true, format: true, language: true, content: true, fileUrl: true },
    }),
    db.problemChecker.findMany({
      where: { problemId },
      orderBy: { id: 'asc' },
      select: { id: true, fileName: true, uploadedAt: true },
    }),
    captureQualificationDependencies(problemId, db),
    resolveBoundPrograms(problemId, db),
  ])

  const stableSlot = dependencies.slots.find(item => item.slot === 'STABLE') || null
  const fingerprint = qualificationHash({
    title: problem?.title ?? '',
    timeLimit: problem?.timeLimit ?? null,
    memoryLimit: problem?.memoryLimit ?? null,
    problemType: problem?.problemType ?? null,
    allowedLanguages: problem?.allowedLanguages ?? null,
    judgeConfigHash: problem?.judgeConfig ? sha256(problem.judgeConfig) : null,
    statements: statements.map(item => ({ id: item.id, format: item.format, language: item.language, hash: sha256(`${item.content || ''}|${item.fileUrl || ''}`) })),
    checkers: checkers.map(item => ({ id: item.id, fileName: item.fileName, uploadedAt: item.uploadedAt.toISOString() })),
    stableSlot: stableSlot ? { graphHash: stableSlot.graphHash, judgeConfigHash: stableSlot.judgeConfigHash, datasetManifestHash: stableSlot.datasetManifestHash, fencingToken: stableSlot.fencingToken } : null,
    programs: {
      standard: programs.standard ? { id: programs.standard.id, sha256: programs.standard.sourceSha256 } : null,
      validator: programs.validator ? { id: programs.validator.id, sha256: programs.validator.sourceSha256 } : null,
      classifier: programs.classifier ? { id: programs.classifier.id, sha256: programs.classifier.sourceSha256 } : null,
    },
  })

  return { fingerprint, dependencies, programs, stableSlot }
}

/**
 * 判断题目是否存在与当前资产指纹一致且已通过的「发布前质量检查（6 步流水线）」报告。
 * 用于平台题库发布与收录门禁，替代手工反例探针二次检查。
 */
export async function hasPassedCurrentReleaseQuality(
  problemId: number,
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  const [{ fingerprint }, rows] = await Promise.all([
    computeReleaseAssetFingerprint(problemId, db),
    db.problemSemanticVerification.findMany({
      where: { problemId, writerId: null, status: 'passed' },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { inputHash: true, inputSnapshot: true, report: true },
    }),
  ])
  return rows.some(row => {
    const snap = row.inputSnapshot as Record<string, any> | null
    const rawReport = (row.report || null) as QualityEvaluationVerificationResult['report'] & { code?: string } | null
    if (!snap || snap.pipelineKind !== 'release_quality_check') return false
    if (snap.assetFingerprint !== fingerprint) return false
    if (hashQualityEvidence(snap) !== row.inputHash) return false
    return Boolean(rawReport && semanticReportPassed(snap.request, rawReport))
  })
}

function collectCasesFromSpec(spec: TestSetSlotSpec) {
  const byPair = new Map<string, {
    key: string
    input: string
    output: string
    expectedSubtaskIds: number[]
    source: 'sample' | 'official'
    firstSubtaskId: number | null
  }>()

  const add = (item: NonNullable<TestSetSlotSpec['cases']>[number], subtaskId?: number) => {
    const key = `${item.inputObjectId}:${item.outputObjectId}`
    const existing = byPair.get(key) || {
      key,
      input: item.inputName,
      output: item.outputName,
      expectedSubtaskIds: [],
      source: item.source === 'sample' ? 'sample' as const : 'official' as const,
      firstSubtaskId: subtaskId ?? null,
    }
    if (item.source !== 'sample') existing.source = 'official'
    if (item.source !== 'sample' && subtaskId && !existing.expectedSubtaskIds.includes(subtaskId)) {
      existing.expectedSubtaskIds.push(subtaskId)
    }
    byPair.set(key, existing)
  }

  if (spec.mode === 'acm') {
    ;(spec.cases || []).forEach(item => add(item))
  } else {
    ;(spec.subtasks || []).forEach(subtask =>
      subtask.groups.forEach(group => group.cases.forEach(item => add(item, subtask.id))),
    )
  }

  const ordered = [...byPair.values()]
  const cases = ordered.map(item => ({
    key: item.key,
    input: item.input,
    output: item.output,
    expectedSubtaskIds: [...item.expectedSubtaskIds].sort((a, b) => a - b),
    source: item.source,
  }))
  const casesMeta: CaseMeta[] = ordered.map((item, idx) => ({
    index: idx + 1,
    key: item.key,
    inputName: item.input,
    outputName: item.output,
    source: item.source,
    subtaskId: item.firstSubtaskId,
  }))
  return { cases, casesMeta }
}

async function pickProbeLanguage(config: QualityEvaluationVerificationRequest['problemConfig']): Promise<string> {
  const preferred = ['cpp17', 'cpp14', 'python3', 'c11', 'c', 'cpp20']
  const configured = Array.isArray(config?.langs) && config.langs.length ? config.langs : null
  const nodes = await prisma.judgeNode.findMany({
    where: { enabled: true, connected: true, draining: false },
    select: { executionProfile: true },
  })
  const nodeLanguages = new Set<string>(
    nodes.flatMap(node => {
      const profile = node.executionProfile && typeof node.executionProfile === 'object' && !Array.isArray(node.executionProfile)
        ? node.executionProfile as { languages?: unknown }
        : null
      return Array.isArray(profile?.languages) ? profile.languages.filter((item): item is string => typeof item === 'string') : []
    }),
  )
  const pool = configured
    ? configured.filter(lang => nodeLanguages.size === 0 || nodeLanguages.has(lang))
    : [...nodeLanguages]
  for (const candidate of preferred) {
    if (pool.includes(candidate)) return candidate
  }
  return pool[0] || configured?.[0] || 'cpp17'
}

export async function triggerProblemReleaseQualityCheck(
  user: JwtPayload,
  problemId: number,
  requestedMode: 'basic' | 'advanced' | 'auto' = 'auto',
) {
  const problem = await findManageableProblem(user, problemId)
  if (!problem) throw new ReleaseQualityError(404, 'PROBLEM_NOT_FOUND', '题目不存在或无权管理')

  const basicReadiness = await getBasicEvaluationReadiness(problem.id)
  if (basicReadiness.pending) {
    throw new ReleaseQualityError(409, 'TESTDATA_UPDATE_IN_PROGRESS', '正式测试数据正在安全切换中，请稍后再发起质量检查')
  }
  if (!basicReadiness.basicReady) {
    const failedNames = basicReadiness.checks.filter(item => !item.passed).map(item => item.name)
    throw new ReleaseQualityError(409, 'BASIC_CONFIG_INCOMPLETE', `请先完成基础配置（${failedNames.join('、') || '尚有未通过项'}），再发起发布前质量检查`)
  }
  if (basicReadiness.runtimeStatus.judgeNodeOnline === false) {
    throw new ReleaseQualityError(503, 'JUDGE_NODE_OFFLINE', '当前没有在线的评测节点，无法在评测机上执行发布前质量检查')
  }

  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
  const spec = slot && !slot.writerGateClosed ? await loadTestSetSlotSpec(problem.id, 'STABLE') : null
  if (!slot || !spec) {
    throw new ReleaseQualityError(409, 'STABLE_DATA_NOT_READY', '正式测试数据尚未就绪，请先上传并应用正式测试数据')
  }

  const judgeMode = resolveJudgeMode(parseJudgeConfig(slot.judgeConfig || problem.judgeConfig || null))
  const { fingerprint, dependencies, programs } = await computeReleaseAssetFingerprint(problem.id)

  const hasAdvancedPrograms = Boolean(
    programs.standard
    && programs.validator
    && (judgeMode !== 'oi' || programs.classifier),
  )
  const checkMode: ReleaseQualityMode = requestedMode === 'auto'
    ? (hasAdvancedPrograms ? 'advanced' : 'basic')
    : requestedMode

  if (checkMode === 'advanced') {
    const missing: string[] = []
    if (!programs.standard) missing.push('标准程序（STD）')
    if (!programs.validator) missing.push('输入检查程序（Validator）')
    if (judgeMode === 'oi' && !programs.classifier) missing.push('分组判定程序（Classifier）')
    if (missing.length) {
      throw new ReleaseQualityError(
        409,
        'ADVANCED_PROGRAMS_REQUIRED',
        `高级质量检查需要先配置并启用：${missing.join('、')}。如果只需普通评测发布，可切换为「基础质量检查」。`,
      )
    }
  }

  const { cases, casesMeta } = collectCasesFromSpec(spec)
  if (!cases.length) {
    throw new ReleaseQualityError(409, 'TESTDATA_EMPTY', '当前正式测试数据中没有可执行的测试点')
  }

  const rawConfig = yaml.load(slot.judgeConfig) as QualityEvaluationVerificationRequest['problemConfig']
  const stagingPath = testSetSlotAbsolutePath(problem.id, slot)
  const problemConfig = replicatedJudgeData()
    ? await portableProblemConfig(rawConfig, stagingPath)
    : rawConfig
  const probeLanguage = await pickProbeLanguage(problemConfig)

  const [profileCount, acceptedSubCount] = await Promise.all([
    prisma.problemSolutionProfile.count({ where: { problemId: problem.id, status: 'active' } }),
    prisma.submission.count({
      where: {
        problemInternalId: String(problem.id),
        CurrentJudgeRun: { is: { status: 'FINALIZED', testSetSlot: 'STABLE', testSetGraphHash: slot.graphHash, result: 'accepted' } },
      },
    }),
  ])

  const includeStandard = Boolean(programs.standard)
  const includeValidator = checkMode === 'advanced' && Boolean(programs.validator)
  const includeClassifier = checkMode === 'advanced' && judgeMode === 'oi' && Boolean(programs.classifier)

  const request: ReleaseQualitySnapshot['request'] = {
    taskType: 'quality_evaluation_verification',
    checkMode,
    probeLanguage,
    problemId: String(problem.id),
    testdataPath: judgeLocalDataMode() ? judgeLocalDataPath(problem.id) : stagingPath,
    problemConfig,
    standard: includeStandard && programs.standard
      ? {
          language: programs.standard.language,
          source: programs.standard.source,
          fileIo: standardProgramFileIo(programs.standard.protocolConfig),
        }
      : null,
    validator: includeValidator && programs.validator
      ? { language: programs.validator.language, source: programs.validator.source }
      : null,
    classifier: includeClassifier && programs.classifier
      ? { language: programs.classifier.language, source: programs.classifier.source }
      : null,
    crossStandards: [],
    knownSubtaskIds: (spec.subtasks || []).map(item => item.id),
    cases,
  }

  const snapshot: ReleaseQualitySnapshot = {
    pipelineKind: 'release_quality_check',
    checkMode,
    judgeMode,
    slot: 'STABLE',
    datasetManifestHash: slot.datasetManifestHash,
    evaluatorHash: hashQualityEvidence({
      checkMode,
      standard: programs.standard?.sourceSha256 ?? null,
      validator: programs.validator?.sourceSha256 ?? null,
      classifier: programs.classifier?.sourceSha256 ?? null,
    }),
    assetFingerprint: fingerprint,
    hasReferenceEvidence: profileCount > 0 || acceptedSubCount > 0,
    caseCount: cases.length,
    casesMeta,
    qualificationDependencies: dependencies,
    request,
  }

  const inputHash = hashQualityEvidence(snapshot)

  const record = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`release-quality-check:${problem.id}`}, 0)) IS NULL AS locked`
    const existingActive = await tx.problemSemanticVerification.findFirst({
      where: { problemId: problem.id, writerId: null, inputHash, status: { in: ['queued', 'running'] } },
      orderBy: { createdAt: 'desc' },
    })
    if (existingActive) return existingActive
    return tx.problemSemanticVerification.create({
      data: {
        id: crypto.randomUUID(),
        problemId: problem.id,
        inputHash,
        inputSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      },
    })
  })

  return {
    jobId: record.id,
    status: record.status,
    mode: checkMode,
    assetFingerprint: fingerprint,
  }
}

function verdictLabel(result?: string | null): string {
  const map: Record<string, string> = {
    Accepted: '通过（AC）',
    'Wrong Answer': '答案不一致（WA）',
    'Time Limit Exceeded': '运行超时（TLE）',
    'Memory Limit Exceeded': '超出内存限制（MLE）',
    'Runtime Error': '运行错误（RE）',
    'Compilation Error': '编译失败（CE）',
    'Output Limit Exceeded': '输出超限（OLE）',
    'Presentation Error': '格式错误（PE）',
    'System Error': '系统错误（SE）',
  }
  return result ? (map[result] || result) : '未知结果'
}

export async function getProblemReleaseQualityView(
  problemId: number,
  basicReady: boolean,
  judgeMode: 'acm' | 'oi',
): Promise<ReleaseQualityPipelineView> {
  const [{ fingerprint, programs }, stableCasesCount, rows] = await Promise.all([
    computeReleaseAssetFingerprint(problemId),
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { mode: true } }).then(async slot => {
      if (!slot) return 0
      if (slot.mode === 'acm') return prisma.problemTestSetSlotCase.count({ where: { problemId, slot: 'STABLE' } })
      return prisma.problemTestSetSlotGroupCase.count({ where: { problemId, slot: 'STABLE' } })
    }),
    prisma.problemSemanticVerification.findMany({
      where: { problemId, writerId: null },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, status: true, inputHash: true, inputSnapshot: true, report: true, judgeId: true, homeIdentity: true, createdAt: true, updatedAt: true },
    }),
  ])

  const releaseRows = rows.filter(row => {
    const snap = row.inputSnapshot as Record<string, any> | null
    return snap?.pipelineKind === 'release_quality_check'
  })

  const canTriggerAdvanced = Boolean(
    basicReady
    && programs.standard
    && programs.validator
    && (judgeMode !== 'oi' || programs.classifier),
  )
  const recommendedMode: ReleaseQualityMode = canTriggerAdvanced ? 'advanced' : 'basic'

  const activeRow = releaseRows.find(row => row.status === 'queued' || row.status === 'running') || null
  const latestRow = activeRow || releaseRows[0] || null

  const defaultStages = (mode: ReleaseQualityMode, running: boolean): ReleaseQualityStageItem[] => {
    const st: ReleaseQualityStageStatus = running ? 'running' : 'pending'
    const hasStd = Boolean(programs.standard)
    return [
      { step: 1, code: 'asset_integrity', name: '资产完整性检查', description: '正式测试数据配对、文件可读性、评测配置与程序版本固定', status: st, summary: running ? '正在校验测试数据与资产指纹…' : '待执行' },
      { step: 2, code: 'program_compile', name: '程序编译检查', description: mode === 'advanced' ? '在评测机编译验证 STD、Validator、Classifier 与 Checker' : '在评测机编译验证 Checker 与已配置程序', status: st, summary: running ? '正在评测机编译程序…' : '待执行' },
      { step: 3, code: 'input_validation', name: '输入数据检查', description: '将全部正式输入交给评测机 Validator 检查格式与范围', status: mode === 'advanced' ? st : 'skipped', summary: mode === 'advanced' ? (running ? '正在评测机校验全部正式输入…' : '待执行') : '基础模式不要求 Validator' },
      { step: 4, code: 'standard_verification', name: '标准答案检查', description: '在评测机运行 STD 并逐点比对正式输出', status: (mode === 'advanced' || hasStd) ? st : 'skipped', summary: (mode === 'advanced' || hasStd) ? (running ? '正在评测机运行 STD 比对答案…' : '待执行') : '未配置 STD，基础模式不阻断' },
      { step: 5, code: 'judge_correctness', name: '评测正确性检查', description: '验证 Checker 拒判非法输出、时空限制与赛制规则', status: st, summary: running ? '正在评测机执行正确性与负向探针验证…' : '待执行' },
      { step: 6, code: 'quality_report', name: '生成质量报告', description: '汇总各阶段检查结果、固定版本指纹并输出发布许可', status: running ? 'pending' : 'pending', summary: running ? '等待评测机回传结果…' : '待执行' },
    ]
  }

  if (!latestRow) {
    return {
      status: 'not_started',
      mode: recommendedMode,
      recommendedMode,
      judgeMode,
      caseCount: stableCasesCount,
      stale: false,
      running: false,
      canTriggerBasic: basicReady,
      canTriggerAdvanced,
      canPublishBasic: basicReady,
      canPublishAdvanced: false,
      jobId: null,
      judgeId: null,
      assetFingerprint: fingerprint,
      checkedAt: null,
      stages: defaultStages(recommendedMode, false),
      failures: [],
      report: null,
    }
  }

  const snapshot = latestRow.inputSnapshot as unknown as ReleaseQualitySnapshot
  const mode: ReleaseQualityMode = snapshot.checkMode || recommendedMode

  if (latestRow.status === 'queued' || latestRow.status === 'running') {
    return {
      status: 'running',
      mode,
      recommendedMode,
      judgeMode,
      caseCount: snapshot.caseCount || stableCasesCount,
      stale: false,
      running: true,
      canTriggerBasic: false,
      canTriggerAdvanced: false,
      canPublishBasic: basicReady,
      canPublishAdvanced: false,
      jobId: latestRow.id,
      judgeId: latestRow.judgeId,
      assetFingerprint: fingerprint,
      checkedAt: latestRow.updatedAt.toISOString(),
      stages: defaultStages(mode, true),
      failures: [],
      report: null,
    }
  }

  const stale = snapshot.assetFingerprint !== fingerprint
  const rawReport = (latestRow.report || null) as QualityEvaluationVerificationResult['report'] & { code?: string } | null
  const casesMeta = snapshot.casesMeta || []
  const metaByKey = new Map(casesMeta.map(item => [item.key, item]))
  const metaByInput = new Map(casesMeta.map(item => [item.inputName, item]))
  const failures: ReleaseQualityFailureItem[] = []
  const baseHref = `/problems/${problemId}/manage`

  // Stage 1: 资产完整性检查
  const staleDuringRun = rawReport?.code === 'HACK_QUALIFICATION_STALE' || rawReport?.code === 'HACK_DATA_STALE'
  const unreadableCases = (rawReport?.cases || []).filter(item => item.readable === false)
  const assetIntegrityPassed = Boolean(rawReport) && !staleDuringRun && unreadableCases.length === 0
  if (staleDuringRun) {
    failures.push({
      stageCode: 'asset_integrity',
      stageName: '资产完整性检查',
      caseIndex: null,
      inputName: null,
      outputName: null,
      verdict: null,
      timeMs: null,
      memoryKb: null,
      title: '检查期间数据或程序版本发生变化',
      detail: '评测机执行前检测到正式数据或程序版本已更新，本次检查已中止，请重新发起检查。',
      actionLabel: '重新检查',
      actionHref: `${baseHref}?section=publish`,
    })
  }
  for (const item of unreadableCases) {
    const meta = metaByKey.get(item.key)
    failures.push({
      stageCode: 'asset_integrity',
      stageName: '资产完整性检查',
      caseIndex: meta?.index ?? null,
      inputName: item.inputName || meta?.inputName || null,
      outputName: item.outputName || meta?.outputName || null,
      verdict: null,
      timeMs: null,
      memoryKb: null,
      title: `测试点${meta ? ` #${meta.index}` : ''} 数据文件无法读取`,
      detail: `评测机无法读取 ${item.inputName || meta?.inputName || item.key} 对应的输入或输出文件。`,
      actionLabel: '查看测试数据',
      actionHref: `${baseHref}?section=testdata&focus=cases`,
    })
  }

  // Stage 2: 程序编译检查
  const compileReport = rawReport?.compile
  const compileFailedTargets: Array<{ kind: 'standard' | 'validator' | 'classifier' | 'checker'; label: string; focus: string; section: string }> = []
  if (compileReport?.standard === 'failed' || rawReport?.standard?.verdict === 'Compilation Error') {
    compileFailedTargets.push({ kind: 'standard', label: '标准程序（STD）', section: 'testdata', focus: 'standard' })
  }
  if (compileReport?.validator === 'failed') {
    compileFailedTargets.push({ kind: 'validator', label: '输入检查程序（Validator）', section: 'testdata', focus: 'validator' })
  }
  if (compileReport?.classifier === 'failed') {
    compileFailedTargets.push({ kind: 'classifier', label: '分组判定程序（Classifier）', section: 'testdata', focus: 'classifier' })
  }
  if (compileReport?.checker === 'failed') {
    compileFailedTargets.push({ kind: 'checker', label: '自定义检查程序（Checker）', section: 'judge', focus: 'checker' })
  }
  const compilePassed = assetIntegrityPassed && compileFailedTargets.length === 0 && rawReport?.outcome !== 'not_ready'
  for (const target of compileFailedTargets) {
    failures.push({
      stageCode: 'program_compile',
      stageName: '程序编译检查',
      caseIndex: null,
      inputName: null,
      outputName: null,
      verdict: 'Compilation Error',
      timeMs: null,
      memoryKb: null,
      title: `${target.label}在评测机编译失败`,
      detail: compileReport?.message || rawReport?.standard?.message || rawReport?.checker?.message || '请检查程序源码与语言配置后重新编译。',
      actionLabel: '前往修改程序',
      actionHref: `${baseHref}?section=${target.section}&focus=${target.focus}`,
    })
  }

  // Stage 3: 输入数据检查 (Validator)
  const validatorExecuted = Boolean(snapshot.request.validator)
  const validatorFailedCases = validatorExecuted
    ? (rawReport?.cases || []).filter(item => item.validatorPassed === false)
    : []
  const validatorPassed = !validatorExecuted
    ? true
    : (compilePassed && (rawReport?.validator?.failed ?? 1) === 0 && validatorFailedCases.length === 0)
  for (const item of validatorFailedCases.slice(0, 20)) {
    const meta = metaByKey.get(item.key)
    failures.push({
      stageCode: 'input_validation',
      stageName: '输入数据检查',
      caseIndex: meta?.index ?? null,
      inputName: item.inputName || meta?.inputName || null,
      outputName: item.outputName || meta?.outputName || null,
      verdict: 'Validator Rejected',
      timeMs: null,
      memoryKb: null,
      title: `测试点${meta ? ` #${meta.index}` : ''} 输入未通过 Validator 校验`,
      detail: item.validatorMessage || '输入格式或数据范围不符合 Validator 约束，请检查测试点输入或 Validator 规则。',
      actionLabel: '查看测试点详情',
      actionHref: `${baseHref}?section=testdata&focus=cases`,
    })
  }

  // Stage 4: 标准答案检查 (STD)
  const standardExecuted = Boolean(snapshot.request.standard)
  const standardCases = rawReport?.standard?.cases || []
  const standardFailedCases = standardExecuted
    ? standardCases.filter(item => item.result !== 'Accepted' || item.outputFileMissing)
    : []
  const standardPassed = !standardExecuted
    ? true
    : (compilePassed && Boolean(rawReport?.standard?.passed))
  if (standardExecuted && !standardPassed) {
    if (standardFailedCases.length > 0) {
      for (const item of standardFailedCases.slice(0, 20)) {
        const meta = (item.inputName ? metaByInput.get(item.inputName) : undefined) || casesMeta[item.caseId - 1]
        const idx = meta?.index ?? item.caseId
        const isMismatch = item.result === 'Wrong Answer'
        failures.push({
          stageCode: 'standard_verification',
          stageName: '标准答案检查',
          caseIndex: idx,
          inputName: item.inputName || meta?.inputName || null,
          outputName: item.outputName || meta?.outputName || null,
          verdict: item.result,
          timeMs: item.timeMs ?? null,
          memoryKb: item.memoryKb ?? null,
          title: isMismatch
            ? `测试点 #${idx}：STD 输出与正式答案不一致`
            : item.outputFileMissing
              ? `测试点 #${idx}：STD 未生成预期输出文件`
              : `测试点 #${idx}：STD 运行未通过（${verdictLabel(item.result)}）`,
          detail: item.message || (isMismatch
            ? '建议检查输入数据、STD 程序及正式输出文件。'
            : `评测机判定为 ${verdictLabel(item.result)}${item.timeMs ? `，耗时 ${item.timeMs} ms` : ''}。`),
          actionLabel: '查看测试点详情',
          actionHref: `${baseHref}?section=testdata&focus=cases`,
        })
      }
    } else if (compileReport?.standard !== 'failed') {
      failures.push({
        stageCode: 'standard_verification',
        stageName: '标准答案检查',
        caseIndex: null,
        inputName: null,
        outputName: null,
        verdict: rawReport?.standard?.verdict || null,
        timeMs: null,
        memoryKb: null,
        title: `STD 未通过全量正式数据验证（${verdictLabel(rawReport?.standard?.verdict)}）`,
        detail: rawReport?.standard?.message || `当前 STD 得分 ${rawReport?.standard?.score ?? 0}，未能满分通过全部正式数据。`,
        actionLabel: '检查标准程序',
        actionHref: `${baseHref}?section=testdata&focus=standard`,
      })
    }
  }

  // Stage 5: 评测正确性检查 (Checker + 资源异常 + OI Classifier)
  const checkerPassed = compilePassed && Boolean(rawReport?.checker?.passed)
  const classifierExecuted = Boolean(snapshot.request.classifier)
  const classifierFailedCases = classifierExecuted
    ? (rawReport?.cases || []).filter(item => item.classifierPassed === false)
    : []
  const classifierPassed = !classifierExecuted
    ? true
    : (compilePassed && (rawReport?.classifier?.failed ?? 1) === 0 && classifierFailedCases.length === 0)
  const runtimeAnomalyCases = standardExecuted
    ? standardCases.filter(item => ['Time Limit Exceeded', 'Memory Limit Exceeded', 'Runtime Error', 'Output Limit Exceeded'].includes(item.result))
    : []
  const judgeCorrectnessPassed = checkerPassed && classifierPassed && runtimeAnomalyCases.length === 0

  if (compilePassed && !checkerPassed) {
    failures.push({
      stageCode: 'judge_correctness',
      stageName: '评测正确性检查',
      caseIndex: null,
      inputName: null,
      outputName: null,
      verdict: 'Checker Failed',
      timeMs: null,
      memoryKb: null,
      title: '答案检查程序（Checker）未通过负向探针检验',
      detail: rawReport?.checker?.message || 'Checker 接受了确定错误的输出，请检查 Checker 逻辑是否误判。',
      actionLabel: '配置检查程序',
      actionHref: `${baseHref}?section=judge&focus=checker`,
    })
  }
  for (const item of classifierFailedCases.slice(0, 20)) {
    const meta = metaByKey.get(item.key)
    failures.push({
      stageCode: 'judge_correctness',
      stageName: '评测正确性检查',
      caseIndex: meta?.index ?? null,
      inputName: item.inputName || meta?.inputName || null,
      outputName: item.outputName || meta?.outputName || null,
      verdict: 'Subtask Mismatch',
      timeMs: null,
      memoryKb: null,
      title: `测试点${meta ? ` #${meta.index}` : ''} OI 子任务分组不匹配`,
      detail: item.classifierMessage || 'Classifier 判定归属的子任务与正式数据分组配置不一致。',
      actionLabel: '查看分组配置',
      actionHref: `${baseHref}?section=testdata&focus=groups`,
    })
  }

  const allBlockingPassed = Boolean(
    rawReport
    && semanticReportPassed(snapshot.request, rawReport)
    && assetIntegrityPassed
    && compilePassed
    && validatorPassed
    && standardPassed
    && judgeCorrectnessPassed,
  )

  const stageStatus = (passed: boolean, executed = true): ReleaseQualityStageStatus => {
    if (!executed) return 'skipped'
    if (stale) return 'stale'
    return passed ? 'passed' : 'failed'
  }

  const stages: ReleaseQualityStageItem[] = [
    {
      step: 1,
      code: 'asset_integrity',
      name: '资产完整性检查',
      description: '正式测试数据配对、文件可读性、评测配置与程序版本固定',
      status: stageStatus(assetIntegrityPassed),
      summary: assetIntegrityPassed ? `已核验 ${snapshot.caseCount} 个正式测试点及固定版本指纹` : '存在文件不可读或检查期间版本变更',
    },
    {
      step: 2,
      code: 'program_compile',
      name: '程序编译检查',
      description: mode === 'advanced' ? '在评测机编译验证 STD、Validator、Classifier 与 Checker' : '在评测机编译验证 Checker 与已配置程序',
      status: stageStatus(compilePassed),
      summary: compilePassed ? '评测机编译检查全部通过' : '部分评测程序在评测机编译失败',
    },
    {
      step: 3,
      code: 'input_validation',
      name: '输入数据检查',
      description: '将全部正式输入交给评测机 Validator 检查格式与范围',
      status: stageStatus(validatorPassed, validatorExecuted),
      summary: !validatorExecuted
        ? '基础模式不要求 Validator'
        : validatorPassed
          ? `全部 ${rawReport?.validator?.passed ?? snapshot.caseCount} 个输入通过 Validator`
          : `${rawReport?.validator?.failed ?? validatorFailedCases.length} 个测试点输入未通过 Validator`,
    },
    {
      step: 4,
      code: 'standard_verification',
      name: '标准答案检查',
      description: '在评测机运行 STD 并逐点比对正式输出',
      status: stageStatus(standardPassed, standardExecuted),
      summary: !standardExecuted
        ? '未配置 STD，基础模式不阻断'
        : standardPassed
          ? `STD 通过全部 ${snapshot.caseCount} 个测试点（${rawReport?.standard?.score ?? 100} 分）`
          : `STD 未通过（${verdictLabel(rawReport?.standard?.verdict)}，${standardFailedCases.length || 1} 处失败）`,
    },
    {
      step: 5,
      code: 'judge_correctness',
      name: '评测正确性检查',
      description: '验证 Checker 拒判非法输出、时空限制与赛制规则',
      status: stageStatus(judgeCorrectnessPassed),
      summary: judgeCorrectnessPassed
        ? (classifierExecuted ? 'Checker 验活与 OI 子任务分组判定均通过' : 'Checker 拒判非法输出且运行限制正常')
        : !checkerPassed
          ? 'Checker 校验未通过'
          : runtimeAnomalyCases.length > 0
            ? `STD 存在 ${runtimeAnomalyCases.length} 个超时/超内存/运行异常点`
            : `${classifierFailedCases.length} 个测试点 OI 分组判定不匹配`,
    },
    {
      step: 6,
      code: 'quality_report',
      name: '生成质量报告',
      description: '汇总各阶段检查结果、固定版本指纹并输出发布许可',
      status: stale ? 'stale' : allBlockingPassed ? 'passed' : 'failed',
      summary: stale
        ? '数据或程序已更新，历史质量报告已失效，请重新检查'
        : allBlockingPassed
          ? (mode === 'advanced' ? '高级质量检查全部通过，允许高级发布与启用 Hack' : '基础质量检查全部通过，允许普通发布与评测')
          : `发现 ${failures.length} 项阻断问题，当前检查结果不允许发布`,
    },
  ]

  const coreStages = stages.slice(0, 5)
  const executedStages = coreStages.filter(item => item.status !== 'skipped').length
  const passedStages = coreStages.filter(item => item.status === 'passed').length
  const failedStages = coreStages.filter(item => item.status === 'failed').length
  const skippedStages = coreStages.filter(item => item.status === 'skipped').length

  const stdConsistencyNote = !standardExecuted
    ? '本次为基础质量检查，未运行 STD 答案比对；如需强验证标程与数据一致性，请配置 STD 与 Validator 后执行高级质量检查。'
    : standardPassed
      ? snapshot.hasReferenceEvidence
        ? `STD 已在评测机通过全部 ${snapshot.caseCount} 个正式测试点，与正式答案一致，且存在独立参考解/已通过提交佐证。`
        : `STD 已在评测机通过全部 ${snapshot.caseCount} 个正式测试点，与当前正式答案一致；尚无独立参考解交叉验证证据，请注意避免 STD 与 .out 同源出错。`
      : 'STD 与当前正式答案存在不一致或运行异常，请根据下方失败详情排查。'

  const allowPublish = allBlockingPassed && !stale
  const executedJudgeId = latestRow.judgeId
    || (latestRow.homeIdentity && typeof latestRow.homeIdentity === 'object' && !Array.isArray(latestRow.homeIdentity)
      ? String((latestRow.homeIdentity as Record<string, unknown>).homeJudgeId || '') || null
      : null)

  return {
    status: stale ? 'stale' : allBlockingPassed ? 'passed' : 'failed',
    mode,
    recommendedMode,
    judgeMode,
    caseCount: snapshot.caseCount || stableCasesCount,
    stale,
    running: false,
    canTriggerBasic: basicReady,
    canTriggerAdvanced,
    canPublishBasic: basicReady && allowPublish,
    canPublishAdvanced: allowPublish && mode === 'advanced',
    jobId: latestRow.id,
    judgeId: executedJudgeId,
    assetFingerprint: fingerprint,
    checkedAt: latestRow.updatedAt.toISOString(),
    stages,
    failures,
    report: {
      executedStages,
      passedStages,
      failedStages,
      skippedStages,
      allowPublish,
      stdConsistencyNote,
      hasReferenceEvidence: snapshot.hasReferenceEvidence,
      summary: stale
        ? '数据或程序已变动，历史检查报告已失效，请重新执行质量检查。'
        : allowPublish
          ? '本次发布前质量检查已通过，当前资产指纹已固定，允许发布。'
          : `本次质量检查未通过（${passedStages}/${executedStages} 阶段通过），请修复下方失败项后重新检查。`,
    },
  }
}
