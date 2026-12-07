import crypto from 'crypto'
import { captureCrossStandards } from './problem-cross-standard.service'
import { crossStandardEvidenceComplete } from './problem-cross-standard-policy'
import { canExecuteContributorJob, contributorExecutionAuthority } from './problem-contributor-background'
import { resolveProblemContributorAccess } from './problem-contributor-access'
import { Prisma } from '@prisma/client'
import { executionQueueCandidates, captureExecutionHome, executionHomePredicate, executionHomeJson, executionResultOwned, executionSessionWhere, type JudgeExecutionSession } from '../judge/application/judge-home-execution.service'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { acquireTestSetReaderTx, ensureInitialTestSetSlots, ingestTestdataObject, loadTestSetSlotSpec, hashTestSetSpec, releaseTestSetReader, releaseTestSetReaderTx, replaceTestSetSlot, TestSetSlotFenceConflict, type SlotCaseSpec } from './problem.testset-slot.service'
import { judgeLocalDataMode } from '../judge/application/judge-data-replica.service'
import { ensureJudgeLocalUploadHome, uploadJudgeLocalTestdataBytes } from '../judge/application/judge-local-data-relay.service'
import { reserveNumericTestdataBatch, recordJudgeLocalTestdata } from '../testdata/application/testdata.service'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { loadProgramProblemConfig, requireProgramProblem } from './problem.judge-program.service'
import yaml from 'js-yaml'
import { canModifyProblem } from './problem.access'
import { createAdmittedCandidate } from './problem.testcase-candidate.service'
import { EVALUATION_LIMITS, releaseEvaluationCreditsInTransaction, reserveEvaluationCreditsInTransaction, settleEvaluationCreditsInTransaction, usageCredits } from './problem.evaluation-budget.service'
import { requireContributionReady, resolveActiveProgramVersion } from './problem.contribution-readiness.service'
import { resolveSubtaskReadiness } from './problem.subtask-readiness.service'
import { OI_CANDIDATE_LIMITS, uniqueSubtaskCases, validateOiFormalLimits } from './problem.oi-candidate-policy'
import { queueCandidateEvaluation } from './problem.candidate-evaluation.service'
import { standardProgramFileIo } from '../judge/domain/submission-io'

const MAX_CASES = Number(process.env.DATA_GENERATION_MAX_CASES || 50)
const ACTIVE = ['queued', 'running', 'finalizing']
export class DataGenerationError extends Error { constructor(public statusCode: number, public code: string, message: string, public data?: unknown) { super(message) } }
function fail(statusCode: number, code: string, message: string, data?: unknown): never { throw new DataGenerationError(statusCode, code, message, data) }

async function loadVersion(problemId: number, versionId: string, expectedKind: string) {
  const version = await prisma.problemJudgeProgramVersion.findFirst({ where: { id: Number(versionId), problemId: String(problemId), compileStatus: 'passed', lifecycleStatus: 'active' } })
  if (!version) fail(409, 'PROGRAM_VERSION_NOT_ACTIVE', '正式数据任务只能使用已完成预检并显式激活的评测程序版本')
  const program = await prisma.problemJudgeProgram.findFirst({ where: { id: version.programId, problemId, kind: expectedKind, status: 'active' } })
  if (!program) fail(400, 'PROGRAM_KIND_INVALID', `需要 ${expectedKind} 程序版本`)
  return { version, program }
}

type GenerationCaseInput = { name: string; args: string[]; seed: string | null; inputData?: string; profile?: string; params?: Record<string, unknown> }
function normalizeCases(body: any): GenerationCaseInput[] {
  const cases = Array.isArray(body?.cases) ? body.cases : []
  if (!cases.length || cases.length > MAX_CASES) fail(400, 'GENERATION_CASES_INVALID', `每个任务需要 1～${MAX_CASES} 个参数项`)
  return cases.map((item: any, index: number) => {
    const name = String(item?.name || `case-${index + 1}`).trim()
    const args = Array.isArray(item?.args) ? item.args.map(String) : []
    const seed = item?.seed == null ? null : String(item.seed)
    const inputData = body?.sourceMode === 'input' ? String(item?.inputData || '') : undefined
    if (!name || name.length > 80 || args.length > 64 || args.some((arg: string) => Buffer.byteLength(arg) > 4096)) fail(400, 'GENERATION_PARAMETER_INVALID', `参数项 #${index + 1} 无效`)
    const maxInputBytes = body?.contribution === true ? EVALUATION_LIMITS.maxCandidateBytes : 1024 * 1024
    if (body?.sourceMode === 'input' && (!inputData?.trim() || Buffer.byteLength(inputData) > maxInputBytes)) fail(400, 'GENERATION_INPUT_INVALID', `输入 #${index + 1} 为空或超过 ${body?.contribution === true ? '16 MiB' : '1 MiB'}`)
    return { name, args, seed, inputData, profile: typeof item?.profile === 'string' ? item.profile : undefined, params: item?.params && typeof item.params === 'object' ? item.params : undefined }
  })
}

function secureSeed() { return BigInt(`0x${crypto.randomBytes(8).toString('hex')}`).toString(10) }

function normalizeGeneratorV1Cases(cases: GenerationCaseInput[], protocolConfig: unknown): GenerationCaseInput[] {
  const config = protocolConfig && typeof protocolConfig === 'object' ? protocolConfig as any : null
  const profiles = new Map<string, any>((Array.isArray(config?.profiles) ? config.profiles : []).map((item: any) => [String(item.id), item]))
  const schema = config?.parameterSchema && typeof config.parameterSchema === 'object' && !Array.isArray(config.parameterSchema) ? config.parameterSchema as Record<string, any> : {}
  return cases.map((item, index) => {
    const profile = String(item.profile || '')
    const profileConfig = profiles.get(profile)
    if (!profileConfig) fail(422, 'GENERATOR_PROFILE_INVALID', `参数项 #${index + 1} 使用了不存在的 Profile`)
    const merged: Record<string, unknown> = { ...(profileConfig.params || {}), ...(item.params || {}) }
    for (const key of Object.keys(merged)) if (!Object.prototype.hasOwnProperty.call(schema, key)) fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 未在 Parameter Schema 中声明`)
    for (const [key, rule] of Object.entries(schema)) {
      let value = merged[key]
      if (value === undefined && Object.prototype.hasOwnProperty.call(rule, 'default')) value = rule.default
      if (value === undefined) fail(422, 'GENERATOR_PARAMETER_REQUIRED', `参数 ${key} 缺失`)
      if (rule.type === 'integer' && (!Number.isSafeInteger(value) || typeof value !== 'number')) fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 必须是安全整数`)
      if (rule.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 必须是有限数字`)
      if (rule.type === 'string' && typeof value !== 'string') fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 必须是字符串`)
      if (rule.type === 'boolean' && typeof value !== 'boolean') fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 必须是布尔值`)
      if (typeof value === 'number' && (typeof rule.minimum === 'number' && value < rule.minimum || typeof rule.maximum === 'number' && value > rule.maximum)) fail(422, 'GENERATOR_PARAMETER_OUT_OF_RANGE', `参数 ${key} 超出允许范围`)
      if (Array.isArray(rule.enum) && !rule.enum.some((candidate: unknown) => Object.is(candidate, value))) fail(422, 'GENERATOR_PARAMETER_INVALID', `参数 ${key} 不在允许选项中`)
      merged[key] = value
    }
    return { ...item, args: [], seed: secureSeed(), profile, params: merged }
  })
}

export async function createDataGenerationJob(input: { user: JwtPayload; problemId: number; body: any }) {
  const contribution = input.body?.contribution === true
  const readiness = contribution ? await requireContributionReady(input.user, String(input.problemId)) : null
  const problem = readiness?.problem || await requireProgramProblem(input.user, String(input.problemId))
  if ((await loadProgramProblemConfig(prisma, problem.id)).config.type === 'interactive') {
    fail(409, 'INTERACTIVE_STATIC_ANSWERS_UNSUPPORTED', '交互题由交互器判定，请上传符合交互协议的测例')
  }
  const manager = canModifyProblem(input.user, problem)
  const grantedOrganizationId = readiness?.grant?.attributionOrganizationId ?? null
  const requestedOrganizationId = input.body?.contributionOrganizationId == null || input.body?.contributionOrganizationId === ''
    ? null
    : Number(input.body.contributionOrganizationId)
  if (contribution && grantedOrganizationId !== null && requestedOrganizationId !== null && requestedOrganizationId !== grantedOrganizationId) {
    fail(409, 'CONTRIBUTION_ORGANIZATION_CONFLICT', '贡献归因组织必须使用服务端授权中的组织')
  }
  const contributionOrganizationId = contribution
    ? (grantedOrganizationId ?? (manager ? requestedOrganizationId : null))
    : null
  const sourceMode = input.body?.sourceMode === 'input' ? 'input' : 'generator'
  let cases = normalizeCases({ ...input.body, sourceMode, contribution })
  if (contribution && cases.length > (sourceMode === 'input' ? 1 : 8)) fail(400, 'CONTRIBUTION_CASE_LIMIT', '普通贡献每次最多提交 1 个直接数据或 8 个生成参数')
  const ephemeralGenerator = contribution && sourceMode === 'generator' && typeof input.body?.generatorSource === 'string'
    ? { language: input.body?.generatorLanguage === 'python3' ? 'python3' as const : 'cpp17' as const, source: String(input.body.generatorSource), protocol: 'oj.generator/v1' as const, protocolConfig: input.body?.generatorManifest }
    : null
  const [standard, validator, generator] = await Promise.all([
    contribution ? Promise.resolve(readiness!.standardProgram!) : loadVersion(problem.id, String(input.body?.standardVersionId || ''), 'standard'),
    contribution ? Promise.resolve(readiness!.validatorProgram!) : loadVersion(problem.id, String(input.body?.validatorVersionId || ''), 'validator'),
    sourceMode === 'generator' && !ephemeralGenerator ? (contribution ? resolveActiveProgramVersion(problem.id, 'generator').then(value => value || fail(409, 'GENERATOR_NOT_ACTIVE', '该题尚未配置已激活的 Generator')) : loadVersion(problem.id, String(input.body?.generatorVersionId || ''), 'generator')) : null,
  ])
  if (sourceMode === 'generator' && ephemeralGenerator) cases = normalizeGeneratorV1Cases(cases, ephemeralGenerator.protocolConfig)
  if (sourceMode === 'generator' && !ephemeralGenerator && generator?.version.protocol === 'oj.generator/v1') cases = normalizeGeneratorV1Cases(cases, generator.version.protocolConfig)
  if (sourceMode === 'generator' && !ephemeralGenerator && generator?.version.protocol !== 'oj.generator/v1' && cases.some(item => item.profile || item.params)) fail(422, 'GENERATOR_PROTOCOL_MISMATCH', '历史 Generator 只能使用旧参数协议；请新建 Generator V1')
  // Official generation is also the bootstrap path for imported problems
  // whose judgeConfig/slots were never materialized.  Create an empty ACM
  // STABLE + EVOLVING container first; the first validated job will populate
  // it.  Existing non-empty configurations keep the normal validation path.
  if (!contribution) await ensureInitialTestSetSlots(problem.id, String(input.user.userId), { requireEvolving: true, allowEmptyConfig: true })
  // In fixed-home mode the strict execution gate requires a home before a
  // Judge can claim the job.  Bootstrap problems intentionally start with
  // empty ACM slots, so reserve their parity-assigned home at queue time.
  // Existing homes are left untouched; occupied homes still fail through the
  // same inventory-import guard used by the upload path.
  if (!contribution && judgeLocalDataMode()) {
    const existingHome = await prisma.problemJudgeHome.findUnique({ where: { problemId: problem.id }, select: { problemId: true } })
    if (!existingHome) await ensureJudgeLocalUploadHome(problem.id, String(input.user.userId))
  }
  let evolving = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })
  if (!evolving && !contribution) {
    const stable = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    const spec = await loadTestSetSlotSpec(problem.id, 'STABLE')
    if (stable && spec) {
      const initial = await replaceTestSetSlot({ problemId: problem.id, slot: 'EVOLVING', source: 'initial', requestedBy: String(input.user.userId), baseConfigText: stable.judgeConfig, spec, expectedFencingToken: 0 })
      if (initial.status !== 'SUCCEEDED') fail(409, 'EVOLVING_INITIALIZATION_PENDING', '演进数据正在准备，请核对更新状态后创建任务')
      evolving = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } })
    }
  }
  if (!evolving) fail(409, 'EVOLVING_TEST_SET_REQUIRED', '请先应用评测配置，再生成测试数据')
  const requestedJobId = Number.isInteger(Number(input.body?.requestId)) ? Number(input.body.requestId) : null
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ ...input.body, requestId: undefined })).digest('hex')
  const privateGeneration = problem.libraryScope === 'personal'
  const reservedCredits = contribution || privateGeneration ? (sourceMode === 'generator' ? 4_000 : 400) : 0
  const authority = contributorExecutionAuthority(await resolveProblemContributorAccess(input.user, String(problem.id)), input.user)
  const config: any = { executionAuthority: authority, requestHash, sourceMode, cases, generator: ephemeralGenerator, generatorManifest: ephemeralGenerator?.protocolConfig || null, mode: readiness?.mode, classifierVersionId: readiness?.classifierProgram?.version.id == null ? null : String(readiness.classifierProgram.version.id) }
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-generation:${problem.id}`}, 0)) IS NULL AS locked`
    config.crossStandards = await captureCrossStandards(problem.id, tx)
    const original = requestedJobId ? await tx.problemDataGenerationJob.findUnique({ where: { id: requestedJobId } }) : null
    if (original) {
      if (original.problemId !== problem.id || original.createdBy !== String(input.user.userId)) fail(404, 'GENERATION_JOB_NOT_FOUND', '生成任务不存在')
      if ((original.config as any)?.requestHash !== requestHash) fail(409, 'GENERATION_REQUEST_CONFLICT', '原请求已使用其他参数，请先核对原任务')
      return generationJobView(original)
    }
    const activeCount = await tx.problemDataGenerationJob.count({
      where: { problemId: problem.id, status: { in: ACTIVE } },
    })
    if (activeCount > 0) fail(409, 'GENERATION_JOB_ACTIVE', '该题已有数据生成任务正在执行')
    if (contribution) {
      const userActive = await tx.problemDataGenerationJob.count({ where: { createdBy: String(input.user.userId), contribution: true, status: { in: ACTIVE } } })
      if (userActive > 0) fail(409, 'CONTRIBUTION_TASK_ACTIVE', '每位用户同时只能执行一个 Candidate 贡献任务')
    }
    const job = await tx.problemDataGenerationJob.create({ data: {
      problemId: problem.id, createdBy: String(input.user.userId), baseTestSetGraphHash: evolving.graphHash,
      baseTestSetFencingToken: evolving.fencingToken, expectedEvolvingFence: evolving.fencingToken, generatorVersionId: generator?.version.id == null ? null : String(generator.version.id),
      standardVersionId: String(standard.version.id), validatorVersionId: String(validator.version.id), config,
      contribution, contributionOrganizationId,
      targetRole: manager && input.body?.targetRole === 'official' ? 'official' : 'hack_gate', reservedCredits,
    } })
    // 预占和任务创建同事务，以真实任务编号隔离额度；失败会一并回滚。
    if (reservedCredits) await reserveEvaluationCreditsInTransaction(tx, { userId: input.user.userId, manager: manager && !privateGeneration, freeOnly: privateGeneration, taskType: 'candidate_generation', taskId: String(job.id), credits: reservedCredits, metadata: { problemId: problem.id, sourceMode } })
    await tx.problemDataGenerationCase.createMany({ data: cases.map((item, orderIndex) => ({ id: crypto.randomUUID(), jobId: job.id, problemId: String(problem.id), orderIndex, name: item.name, args: item.args, seed: item.seed })) })
    return generationJobView(job)
  })
}

function generationJobView(job: { id: number; status: string; expectedEvolvingFence: number | null; promotedGraphHash: string | null; createdAt: Date; config: unknown }) {
  return { id: String(job.id), status: job.status, expectedEvolvingFencingToken: job.expectedEvolvingFence, promotedGraphHash: job.promotedGraphHash, createdAt: job.createdAt }
}

export async function listDataGenerationJobs(user: JwtPayload, problemId: number) {
  await requireProgramProblem(user, String(problemId))
  const jobs = await prisma.problemDataGenerationJob.findMany({ where: { problemId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 })
  return jobs.map(generationJobView)
}

export async function getDataGenerationJob(user: JwtPayload, problemId: number, jobId: string) {
  await requireProgramProblem(user, String(problemId))
  const job = await prisma.problemDataGenerationJob.findFirst({ where: { id: Number(jobId), problemId } })
  if (!job) fail(404, 'GENERATION_JOB_NOT_FOUND', '数据生成任务不存在')
  const cases = await prisma.problemDataGenerationCase.findMany({ where: { jobId: job.id }, orderBy: { orderIndex: 'asc' } })
  const config = job.config as any
  const adoption = config?.adoption
  const writer = typeof adoption?.writerId === 'string' ? await prisma.problemTestSetWriter.findFirst({ where: { id: adoption.writerId, problemId, sourceId: String(job.id) } }) : null
  const failedCases = cases.filter(item => ['failed', 'rejected'].includes(item.status))
  return { ...generationJobView(job), cases,
    adoption: writer ? { operationId: writer.id, status: writer.status, selectedCaseIds: Array.isArray(adoption.caseIds) ? adoption.caseIds : [] } : null,
    retry: !job.contribution && failedCases.length && !ACTIVE.includes(job.status) ? { sourceMode: config.sourceMode === 'input' ? 'input' : 'generator', generatorVersionId: job.generatorVersionId || undefined, standardVersionId: job.standardVersionId, validatorVersionId: job.validatorVersionId, cases: failedCases.map(item => config.cases[item.orderIndex]) } : null,
  }
}

export async function cancelDataGenerationJob(user: JwtPayload, problemId: number, jobId: string) {
  await requireProgramProblem(user, String(problemId))
  return prisma.$transaction(async tx => {
    const job = await tx.problemDataGenerationJob.findFirst({ where: { id: Number(jobId), problemId } })
    if (!job || job.status !== 'queued') fail(409, 'GENERATION_JOB_NOT_CANCELLABLE', '任务已开始或已经结束')
    const changed = await tx.problemDataGenerationJob.updateMany({ where: { id: Number(jobId), problemId, status: 'queued' }, data: { status: 'cancelled', finishedAt: new Date() } })
    if (!changed.count) fail(409, 'GENERATION_JOB_NOT_CANCELLABLE', '任务已开始或已经结束')
    if (job.reservedCredits) await releaseEvaluationCreditsInTransaction(tx, { taskType: 'candidate_generation', taskId: String(job.id), reserved: job.reservedCredits, reason: '用户取消排队任务' })
    return { cancelled: true }
  })
}

export async function claimDataGenerationJob(judgeId: string, session?: JudgeExecutionSession) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('candidate-evaluation-global-lane', 0)) IS NULL AS locked`
    const contributionRunning = await tx.problemDataGenerationJob.count({ where: { contribution: true, status: { in: ['running', 'finalizing'] } } })
    const evaluationRunning = await tx.candidateEvaluationRun.count({ where: { status: 'running' } })
    if (contributionRunning >= 1 || evaluationRunning >= 1) return null
    for await (const row of executionQueueCandidates<{ id: number; queueId: number; queueTime: Date }>(tx, Prisma.sql`
      SELECT job.id, job.id AS "queueId", job."createdAt" AS "queueTime" FROM "ProblemDataGenerationJob" job WHERE job.status = 'queued'
      ${executionHomePredicate({ problem: Prisma.sql`job."problemId"`, judgeId, session, allowPendingHome: true })}
    `, { time: Prisma.sql`job."createdAt"`, id: Prisma.sql`job.id`, lock: Prisma.sql`job` })) {
    const job = await tx.problemDataGenerationJob.findUniqueOrThrow({ where: { id: row.id } })
    const classifierId = Number((job.config as any)?.classifierVersionId)
    const classifierVersionId = Number.isSafeInteger(classifierId) && classifierId > 0
      ? String(classifierId)
      : null
    const [generator, standard, validator, classifier, cases, candidateHashes, slotObjects, problem] = await Promise.all([
      job.generatorVersionId ? tx.problemJudgeProgramVersion.findUnique({ where: { id: Number(job.generatorVersionId) }, include: { Program: true } }) : null,
      tx.problemJudgeProgramVersion.findUnique({ where: { id: Number(job.standardVersionId) }, include: { Program: true } }),
      tx.problemJudgeProgramVersion.findUnique({ where: { id: Number(job.validatorVersionId) }, include: { Program: true } }),
      classifierVersionId ? tx.problemJudgeProgramVersion.findUnique({ where: { id: Number(classifierVersionId) }, include: { Program: true } }) : null,
      tx.problemDataGenerationCase.findMany({ where: { jobId: job.id }, orderBy: { orderIndex: 'asc' } }),
      tx.testcaseCandidate.findMany({ where: { problemId: job.problemId }, select: { inputSha256: true } }),
      tx.testdataObject.findMany({
        where: {
          problemId: job.problemId,
          OR: [
            { SlotCaseInputs: { some: { problemId: job.problemId, slot: 'EVOLVING' } } },
            { SlotGroupInputs: { some: { problemId: job.problemId, slot: 'EVOLVING' } } },
          ],
        },
        select: { sha256: true },
      }),
      tx.problem.findUnique({ where: { id: job.problemId } }),
    ])
    const config = job.config as any
    const isExecutable = (version: typeof standard, kind: string) => Boolean(
      version
      && version.problemId === String(job.problemId)
      && version.compileStatus === 'passed'
      && version.lifecycleStatus === 'active'
      && version.Program.kind === kind
      && version.Program.status === 'active'
      && version.Program.currentVersionId === String(version.id),
    )
    const assetsValid = isExecutable(standard, 'standard')
      && isExecutable(validator, 'validator')
      && (!generator || isExecutable(generator, 'generator'))
      && (!classifierVersionId || isExecutable(classifier, 'classifier'))
    const accessValid = await canExecuteContributorJob(tx, Number(job.createdBy), job.problemId, 'data.submit', config.executionAuthority)
    if (!problem || !assetsValid || !accessValid) {
      const message = !accessValid ? '贡献权限已失效，请重新获取授权后提交' : !problem ? '题目已不存在' : '任务固定的评测程序版本已停用；请使用当前激活版本重新创建任务'
      await tx.problemDataGenerationJob.update({
        where: { id: job.id },
        data: { status: 'failed', errorCode: accessValid ? 'PROGRAM_VERSION_NOT_ACTIVE' : 'CONTRIBUTOR_ACCESS_REVOKED', errorMessage: message, finishedAt: new Date() },
      })
      await tx.problemDataGenerationCase.updateMany({
        where: { jobId: job.id, status: 'queued' },
        data: { status: 'failed', failureStage: 'assets', message },
      })
      if (job.reservedCredits) {
        await releaseEvaluationCreditsInTransaction(tx, {
          taskType: 'candidate_generation',
          taskId: String(job.id),
          reserved: job.reservedCredits,
          reason: '固定的评测程序版本已停用',
        })
      }
      return null
    }

    const generatorConfig = config.generator || (generator
      ? { language: generator.language, source: generator.source, protocol: generator.protocol || 'legacy-args-v1' }
      : null)
    if (config.crossStandards?.length
      && !(await tx.judgeNode.findUnique({ where: { judgeId }, select: { capabilities: true } }))?.capabilities.includes('cross_standard_v1')) continue
    const home = await captureExecutionHome(tx, {
      problemId: String(job.problemId), judgeId, session,
      allowPendingHome: true,
      languages: [standard!.language, validator!.language, ...[generatorConfig?.language, classifier?.language].filter((language): language is string => Boolean(language)), ...(config.crossStandards || []).map((item: { language: string }) => item.language)],
    })
    if (home === null) continue
    const acquired = await acquireTestSetReaderTx(tx, {
      problemId: job.problemId,
      slot: 'EVOLVING',
      ownerType: 'DATA_GENERATION',
      ownerId: String(job.id),
    })
    const fencingToken = crypto.randomUUID()
    const leaseExpiresAt = new Date(Date.now() + Number(process.env.DATA_GENERATION_LEASE_MS || 60 * 60_000))
    const changed = await tx.problemDataGenerationJob.updateMany({
      where: { id: job.id, status: 'queued' },
      data: {
        status: 'running',
        homeIdentity: executionHomeJson(home), executionDeadlineAt: null,
        judgeId,
        fencingToken,
        testSetReaderId: acquired.reader.id,
        baseTestSetGraphHash: acquired.slot.graphHash,
        baseTestSetFencingToken: acquired.slot.fencingToken,
        expectedEvolvingFence: acquired.slot.fencingToken,
        leaseExpiresAt,
        startedAt: new Date(),
      },
    })
    if (!changed.count) return null

    return {
      home,
      taskType: 'data_generation' as const,
      // The judge protocol carries task identifiers as strings.  The database
      // id is numeric, but sending it as a number makes the Judge client reject
      // the leased task before the generator starts (the execution lease
      // validator deliberately requires a string task id).  Keep the DB id
      // numeric internally and stringify only at the protocol boundary.
      jobId: String(job.id),
      problemId: String(job.problemId),
      fencingToken,
      sourceMode: config.sourceMode,
      maxDataBytes: job.contribution ? EVALUATION_LIMITS.maxCandidateBytes : 1024 * 1024,
      problemConfig: yaml.load(acquired.slot.judgeConfig || '{}'),
      knownInputSha256: [...new Set([
        ...candidateHashes.map(item => item.inputSha256),
        ...slotObjects.map(item => item.sha256),
      ])],
      generator: generatorConfig,
      standard: { language: standard!.language as any, source: standard!.source, fileIo: standardProgramFileIo(standard!.protocolConfig) },
      crossStandards: config.crossStandards || [],
      validator: { language: validator!.language, source: validator!.source, protocol: validator!.protocol },
      classifier: classifier ? { language: classifier.language, source: classifier.source, protocol: classifier.protocol } : null,
      cases: cases.map((item, index) => ({
        id: item.id,
        name: item.name,
        args: item.args,
        seed: item.seed,
        inputData: config.cases?.[index]?.inputData,
        profile: config.cases?.[index]?.profile,
        params: config.cases?.[index]?.params,
      })),
    }
    }
    return null
  }, { timeout: 30_000 })
}

/**
 * Judge 连接断开后重新排队生成任务。
 *
 * 执行 Reader 属于本次尝试；只清理任务租约而保留 ACTIVE Reader 会让下一次领取误报槽位繁忙。
 * 这里在同一所有权校验事务中恢复任务并释放 Reader。
 */
export async function recoverDataGenerationJob(judgeId: string, jobId: string, fencingToken: string | undefined, session?: JudgeExecutionSession) {
  const released = await prisma.$transaction(async tx => {
    const job = await tx.problemDataGenerationJob.findFirst({
      where: {
        id: Number(jobId), judgeId, fencingToken: fencingToken || undefined,
        status: { in: ['running', 'finalizing'] }, ...executionSessionWhere(session),
      },
      select: { id: true, testSetReaderId: true, fencingToken: true },
    })
    if (!job) return null
    const changed = await tx.problemDataGenerationJob.updateMany({
      where: { id: job.id, judgeId, fencingToken: job.fencingToken, status: { in: ['running', 'finalizing'] }, ...executionSessionWhere(session) },
      data: {
        status: 'queued', judgeId: null, fencingToken: null, testSetReaderId: null,
        leaseExpiresAt: null, executionDeadlineAt: null, startedAt: null, homeIdentity: Prisma.DbNull,
        finishedAt: null, errorCode: null, errorMessage: null,
      },
    })
    if (changed.count !== 1 || !job.testSetReaderId) return null
    return releaseTestSetReaderTx(tx, job.testSetReaderId)
  })
  return { recovered: Boolean(released) }
}

export async function finalizeDataGenerationJob(judgeId: string, payload: any, session?: JudgeExecutionSession) {
  const job = await prisma.$transaction(async tx => {
    const job = await tx.problemDataGenerationJob.findFirst({ where: { id: Number(payload?.jobId || 0), status: 'running', judgeId, fencingToken: String(payload?.fencingToken || '') } })
    if (!job || !await executionResultOwned(tx, {
      problemId: String(job.problemId), judgeId, storedHome: job.homeIdentity, executionDeadlineAt: job.executionDeadlineAt, executionLeaseUntil: job.leaseExpiresAt, resultHome: payload?.home, session,
    })) return null
    const claimed = await tx.problemDataGenerationJob.updateMany({
      where: { id: job.id, status: 'running', judgeId, fencingToken: job.fencingToken },
      data: { status: 'finalizing', leaseExpiresAt: new Date(Date.now() + 15 * 60_000) },
    })
    return claimed.count === 1 ? job : null
  })
  if (!job) return { stale: true }
  if (payload?.retryable === true) {
    const changed = await prisma.$transaction(async tx => {
      const current = await tx.problemDataGenerationJob.findFirst({ where: { id: job.id, status: 'finalizing', judgeId, fencingToken: job.fencingToken } })
      if (!current || !await executionResultOwned(tx, {
        problemId: String(job.problemId), judgeId, storedHome: current.homeIdentity,
        resultHome: payload?.home, session,
      })) return { count: 0 }
      const changed = await tx.problemDataGenerationJob.updateMany({
        where: { id: job.id, status: 'finalizing', judgeId, fencingToken: job.fencingToken, ...executionSessionWhere(session) },
        data: {
          status: 'queued', judgeId: null, fencingToken: null, testSetReaderId: null,
          leaseExpiresAt: null, executionDeadlineAt: null, startedAt: null, homeIdentity: Prisma.DbNull,
          finishedAt: null, errorCode: null, errorMessage: null,
        },
      })
      if (changed.count && current.testSetReaderId) await releaseTestSetReaderTx(tx, current.testSetReaderId)
      return changed
    })
    return changed.count === 1 ? { stale: false, retryable: true } : { stale: true }
  }
  const assertOwned = async (tx: Prisma.TransactionClient) => {
    const current = await tx.problemDataGenerationJob.findFirst({ where: { id: job.id, status: 'finalizing', fencingToken: job.fencingToken } })
    if (!current || !await executionResultOwned(tx, { problemId: String(job.problemId), judgeId, storedHome: current.homeIdentity, resultHome: payload?.home, session })) {
      throw new Error('JUDGE_TASK_SESSION_STALE')
    }
  }
  const candidatesToEvaluate: string[] = []
  try {
    const expectedCases = await prisma.problemDataGenerationCase.findMany({ where: { jobId: job.id }, select: { id: true } })
    const results = Array.isArray(payload?.cases) ? payload.cases : []
    const expectedIds = new Set(expectedCases.map(item => item.id))
    const seen = new Set<string>()
    if (results.length !== expectedIds.size) throw new Error('GENERATION_RESULT_INCOMPLETE')
    for (const result of results) {
      if (typeof result?.id !== 'string' || seen.has(result.id) || !expectedIds.has(result.id)) {
        throw new Error('GENERATION_RESULT_INCOMPLETE')
      }
      seen.add(result.id)
    }
    if (seen.size !== expectedIds.size) {
      throw new Error('GENERATION_RESULT_INCOMPLETE')
    }
    for (const result of results) {
      const current = await prisma.problemDataGenerationCase.findFirst({ where: { id: String(result.id), jobId: job.id } })
      if (!current) continue
      const crossEvidence = Array.isArray(result.crossStandards) ? result.crossStandards : []
      if (result.status === 'validated' && !crossStandardEvidenceComplete((job.config as any)?.crossStandards || [], [current.id], crossEvidence)) {
        result.status = 'failed'
        result.failureStage = 'cross_standard'
        result.message = '交叉 Standard 验证存在冲突或缺少完整证据'
      }
      await prisma.$transaction(async tx => {
        await assertOwned(tx)
        await tx.problemDataGenerationCase.update({ where: { id: current.id }, data: { evidence: { crossStandards: crossEvidence } as Prisma.InputJsonValue } })
      })
      if (result.status !== 'validated') {
        await prisma.$transaction(async tx => {
          await assertOwned(tx)
      await tx.problemDataGenerationCase.update({ where: { id: current.id }, data: { status: result.failureStage === 'deduplication' ? 'duplicate' : 'failed', failureStage: result.failureStage || 'unknown', message: String(result.message || '').slice(0, 4000), generatorTimeMs: result.generatorTimeMs, validatorTimeMs: result.validatorTimeMs, standardTimeMs: result.standardTimeMs, inputSha256: result.failureStage === 'deduplication' && result.inputData ? crypto.createHash('sha256').update(String(result.inputData)).digest('hex') : null } })
        })
        continue
      }
      const input = Buffer.from(String(result.inputData || '')), output = Buffer.from(String(result.outputData || ''))
      const maxDataBytes = job.contribution ? EVALUATION_LIMITS.maxCandidateBytes : 1024 * 1024
      if (!input.length || input.length > maxDataBytes || output.length > maxDataBytes) throw new Error(`Judge 返回的测试数据为空或超过 ${Math.ceil(maxDataBytes / (1024 * 1024))} MiB`)
      const [inputObject, outputObject] = await Promise.all([ingestTestdataObject(job.problemId, input), ingestTestdataObject(job.problemId, output)])
      let candidateId: string | null = null, duplicateCandidate = false
      if (job.contribution) {
        const mode = (job.config as any)?.mode === 'oi' ? 'oi' : 'acm'
        const affectedSubtaskIds = Array.isArray(result.affectedSubtaskIds) ? result.affectedSubtaskIds.map(Number).filter(Number.isInteger) : []
        const subtaskReadiness = mode === 'oi' ? await resolveSubtaskReadiness(Number(job.problemId), 'EVOLVING') : []
        const eligibleSubtask = mode !== 'oi' || subtaskReadiness.some(item => affectedSubtaskIds.includes(item.subtaskId) && item.contributionMode !== 'closed')
        const bootstrapReady = mode === 'oi' && job.targetRole === 'official' && subtaskReadiness.some(item => affectedSubtaskIds.includes(item.subtaskId) && item.bootstrapAvailable)
        const evaluationStage = mode === 'oi' && (!result.classificationStatus || result.classificationStatus !== 'classified' || !affectedSubtaskIds.length)
          ? 'awaiting_classifier'
          : bootstrapReady
            ? 'bootstrap_ready'
            : !eligibleSubtask
            ? 'awaiting_corpus'
            : 'awaiting_evaluator'
        const admitted = await createAdmittedCandidate({ beforeCreate: assertOwned, problemId: job.problemId, createdBy: job.createdBy, contributionOrganizationId: job.contributionOrganizationId, source: (job.config as any)?.sourceMode === 'generator' ? 'generator' : 'direct_data', targetRole: job.targetRole as 'official' | 'hack_gate', baseSlot: 'EVOLVING', baseGraphHash: job.baseTestSetGraphHash, baseFencingToken: job.baseTestSetFencingToken, input, output, inputFileName: `candidate_${current.id}.in`, outputFileName: `candidate_${current.id}.out`, standardVersionId: job.standardVersionId, validatorVersionId: job.validatorVersionId, classifierVersionId: (job.config as any)?.classifierVersionId || null, generatorVersionId: job.generatorVersionId, affectedSubtaskIds, status: 'ADMITTED', evaluationStage, provenance: { protocol: (job.config as any)?.generator?.protocol || null, context: (job.config as any)?.cases?.[current.orderIndex] || null, standardVersionId: job.standardVersionId, validatorVersionId: job.validatorVersionId, classifierVersionId: (job.config as any)?.classifierVersionId || null, generatorVersionId: job.generatorVersionId, timings: { generatorMs: result.generatorTimeMs || 0, validatorMs: result.validatorTimeMs || 0, standardMs: result.standardTimeMs || 0 }, inputSha256: inputObject.sha256, outputSha256: outputObject.sha256 } })
        duplicateCandidate = admitted.duplicate
        candidateId = admitted.duplicate ? null : admitted.candidate.id
        if (candidateId && evaluationStage === 'awaiting_evaluator') candidatesToEvaluate.push(candidateId)
      }
      await prisma.$transaction(async tx => {
        await assertOwned(tx)
        return tx.problemDataGenerationCase.update({ where: { id: current.id }, data: {
        status: duplicateCandidate ? 'duplicate' : 'validated', inputObjectId: String(inputObject.id), outputObjectId: String(outputObject.id),
        inputSha256: inputObject.sha256, outputSha256: outputObject.sha256, inputSize: input.length, outputSize: output.length,
        inputPreview: input.toString('utf8').slice(0, 8192), outputPreview: output.toString('utf8').slice(0, 8192),
        generatorTimeMs: result.generatorTimeMs, validatorTimeMs: result.validatorTimeMs, standardTimeMs: result.standardTimeMs,
        candidateId, failureStage: duplicateCandidate ? 'deduplication' : null, message: duplicateCandidate ? '与现有候选或正式测试数据完全重复' : (result.classificationMessage || null),
      } })
      })
    }
    const cases = await prisma.problemDataGenerationCase.findMany({ where: { jobId: job.id } })
    const actual = job.reservedCredits ? usageCredits({ executions: cases.length * 4, cpuMs: cases.reduce((sum, item) => sum + (item.generatorTimeMs || 0) + (item.validatorTimeMs || 0) + (item.standardTimeMs || 0), 0), generatedBytes: cases.reduce((sum, item) => sum + (item.inputSize || 0) + (item.outputSize || 0), 0) }) : 0
    await prisma.$transaction(async tx => {
      await assertOwned(tx)
      const changed = await tx.problemDataGenerationJob.updateMany({ where: { id: job.id, status: 'finalizing', fencingToken: job.fencingToken }, data: { status: 'completed', judgeId: null, testSetReaderId: null, leaseExpiresAt: null, finishedAt: new Date() } })
      if (!changed.count) throw new Error('数据生成任务终态已变化')
      if (job.reservedCredits) await settleEvaluationCreditsInTransaction(tx, { taskType: 'candidate_generation', taskId: String(job.id), reserved: job.reservedCredits, actual, metadata: { status: 'completed' } })
    })
    if (job.testSetReaderId) await releaseTestSetReader(job.testSetReaderId).catch(() => undefined)
    for (const candidateId of candidatesToEvaluate) await queueCandidateEvaluation(candidateId).catch(() => undefined)
    return { stale: false }
  } catch (error) {
    if (error instanceof Error && error.message === 'JUDGE_TASK_SESSION_STALE') return { stale: true }
    await prisma.$transaction(async tx => {
      await assertOwned(tx)
      const changed = await tx.problemDataGenerationJob.updateMany({ where: { id: job.id, status: 'finalizing', fencingToken: job.fencingToken }, data: { status: 'failed', errorCode: 'GENERATION_PERSIST_FAILED', errorMessage: String((error as Error).message).slice(0, 4000), judgeId: null, testSetReaderId: null, leaseExpiresAt: null, finishedAt: new Date() } })
      if (changed.count && job.reservedCredits) await settleEvaluationCreditsInTransaction(tx, { taskType: 'candidate_generation', taskId: String(job.id), reserved: job.reservedCredits, actual: Math.min(job.reservedCredits, 1), metadata: { status: 'failed' } })
    })
    if (job.testSetReaderId) await releaseTestSetReader(job.testSetReaderId).catch(() => undefined)
    throw error
  }
}

export async function reconcileDataGenerationWriters(limit = 100) {
  const jobs = await prisma.problemDataGenerationJob.findMany({
    where: { status: 'promotion_pending' },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })
  let completed = 0
  for (const job of jobs) {
    const adoption = (job.config as any)?.adoption
    if (typeof adoption?.writerId !== 'string' || !Array.isArray(adoption.caseIds) || !adoption.caseIds.length) continue
    const writer = await prisma.problemTestSetWriter.findFirst({
      where: { id: adoption.writerId, problemId: job.problemId, slot: 'EVOLVING', sourceId: String(job.id) },
    })
    if (!writer) continue
    if (writer.status === 'SUCCEEDED') {
      const slot = await prisma.problemTestSetSlot.findUnique({
        where: { problemId_slot: { problemId: job.problemId, slot: 'EVOLVING' } },
      })
      if (!slot) continue
      await prisma.$transaction(async tx => {
        await tx.problemDataGenerationJob.updateMany({
          where: { id: job.id, status: 'promotion_pending' },
          data: { status: 'promoted', promotedGraphHash: adoption.targetGraphHash || null },
        })
        await tx.problemDataGenerationCase.updateMany({
          where: { jobId: job.id, id: { in: adoption.caseIds }, status: 'validated' },
          data: { status: 'promoted' },
        })
      })
      completed++
    } else if (writer.status === 'FAILED' || writer.status === 'CANCELLED') {
      await prisma.problemDataGenerationJob.updateMany({
        where: { id: job.id, status: 'promotion_pending' },
        data: { status: 'completed', errorCode: 'EVOLVING_WRITE_FAILED', errorMessage: writer.errorMessage },
      })
    }
  }
  return { checked: jobs.length, completed }
}

type GeneratedLocalFile = { id: number; filename: string }
type GeneratedLocalFileMap = Record<string, { input: GeneratedLocalFile; output: GeneratedLocalFile }>

/**
 * In single-home mode a generated object is initially stored in the
 * content-addressed blob store, while the Judge executes from its own
 * problem directory.  Reserve the append-only logical names once per job so
 * retries can safely re-upload the same bytes and never create a second pair.
 */
async function ensureGeneratedLocalFileReservations(job: { id: number; problemId: number; config: unknown; createdBy?: string | null }, selected: Array<{ id: string; orderIndex: number }>) {
  const config = (job.config && typeof job.config === 'object' && !Array.isArray(job.config)) ? job.config as Record<string, any> : {}
  const current: GeneratedLocalFileMap = (config.generatedLocalFiles && typeof config.generatedLocalFiles === 'object' && !Array.isArray(config.generatedLocalFiles))
    ? config.generatedLocalFiles as GeneratedLocalFileMap : {}
  const missing = selected.filter(item => {
    const value = current[item.id]
    return !value || !Number.isSafeInteger(Number(value.input?.id)) || !Number.isSafeInteger(Number(value.output?.id))
      || !value.input.filename || !value.output.filename
  })
  if (!missing.length) return current
  const requested = missing.flatMap(item => [`generated_${job.id}_${String(item.orderIndex + 1).padStart(3, '0')}.in`, `generated_${job.id}_${String(item.orderIndex + 1).padStart(3, '0')}.out`])
  const reservations = await reserveNumericTestdataBatch(String(job.problemId), requested, undefined, job.createdBy)
  const next: GeneratedLocalFileMap = { ...current }
  for (let index = 0; index < missing.length; index++) {
    const item = missing[index]
    const input = reservations[index * 2], output = reservations[index * 2 + 1]
    next[item.id] = { input: { id: input.id, filename: input.filename }, output: { id: output.id, filename: output.filename } }
  }
  await prisma.problemDataGenerationJob.update({ where: { id: job.id }, data: { config: { ...config, generatedLocalFiles: next } } })
  return next
}

async function publishGeneratedLocalFiles(problemId: number, selected: Array<{ id: string; inputObjectId: string | null; outputObjectId: string | null; orderIndex: number }>, files: GeneratedLocalFileMap, actorUserId?: number | string | null) {
  const objectIds = selected.flatMap(item => [Number(item.inputObjectId), Number(item.outputObjectId)]).filter(Number.isSafeInteger)
  const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: objectIds } } })
  const byId = new Map(objects.map(item => [item.id, item]))
  for (const item of selected) {
    const names = files[item.id]
    if (!names || !item.inputObjectId || !item.outputObjectId) throw new Error('GENERATION_LOCAL_RESERVATION_MISSING')
    const inputObject = byId.get(Number(item.inputObjectId)), outputObject = byId.get(Number(item.outputObjectId))
    if (!inputObject || !outputObject) throw new Error('GENERATION_OBJECT_MISSING')
    const [input, output] = await Promise.all([
      getTestdataBlobStore().get(problemBlobKey(String(problemId), inputObject.storageKey), { maxBytes: inputObject.size }),
      getTestdataBlobStore().get(problemBlobKey(String(problemId), outputObject.storageKey), { maxBytes: outputObject.size }),
    ])
    const [inputReceipt, outputReceipt] = await Promise.all([
      uploadJudgeLocalTestdataBytes(problemId, names.input.filename, input),
      uploadJudgeLocalTestdataBytes(problemId, names.output.filename, output),
    ])
    await recordJudgeLocalTestdata(String(problemId), [inputReceipt], false, 'official', names.input.id, { keepReservedOnDuplicate: true, preserveReservedIdentity: true, actorUserId })
    await recordJudgeLocalTestdata(String(problemId), [outputReceipt], false, 'official', names.output.id, { keepReservedOnDuplicate: true, preserveReservedIdentity: true, actorUserId })
  }
}

export async function promoteDataGenerationJob(input: {
  user: JwtPayload
  problemId: string
  jobId: string
  expectedEvolvingFencingToken: number
  caseIds?: string[]
  assignments?: Array<{ caseId: string; subtaskId: number; groupKey: string }>
  overrideReason?: string
}) {
  const problem = await requireProgramProblem(input.user, String(input.problemId))
  await ensureInitialTestSetSlots(problem.id, String(input.user.userId))
  const [job, evolving] = await Promise.all([
    prisma.problemDataGenerationJob.findFirst({ where: { id: Number(input.jobId), problemId: problem.id, status: 'completed' } }),
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } } }),
  ])
  if (!job) fail(409, 'GENERATION_JOB_NOT_READY', '数据生成任务尚未完成或已经发布')
  if (job.contribution) fail(409, 'CONTRIBUTION_PROMOTION_MANAGED_BY_SELECTOR', '用户贡献数据只能由 Candidate Selector 写入 Evolving')
  if (!evolving) fail(409, 'EVOLVING_TEST_SET_REQUIRED', '题目尚无 Evolving 测试数据')
  if (evolving.fencingToken !== input.expectedEvolvingFencingToken) {
    fail(409, 'EVOLVING_FENCE_CONFLICT', 'Evolving 数据已变化，请刷新后重试')
  }

  const selected = await prisma.problemDataGenerationCase.findMany({
    where: {
      jobId: job.id,
      status: 'validated',
      ...(input.caseIds?.length ? { id: { in: input.caseIds } } : {}),
    },
    orderBy: { orderIndex: 'asc' },
  })
  if (input.caseIds && (!input.caseIds.length || new Set(input.caseIds).size !== input.caseIds.length || selected.length !== input.caseIds.length)) fail(422, 'GENERATION_CASE_SELECTION_INVALID', '只允许选择本任务已检查通过且未重复的测试点')
  if (!selected.length) fail(400, 'GENERATION_CASES_EMPTY', '没有选择可写入的候选测试点')
  const selectedHashes = selected.map(item => item.inputSha256!)
  if (new Set(selectedHashes).size !== selectedHashes.length) {
    fail(409, 'GENERATION_INPUT_DUPLICATE', '所选候选测试点中存在重复输入')
  }
  const duplicate = await prisma.testdataObject.findFirst({
    where: {
      problemId: problem.id,
      sha256: { in: selectedHashes },
      OR: [
        { SlotCaseInputs: { some: { problemId: problem.id, slot: 'EVOLVING' } } },
        { SlotGroupInputs: { some: { problemId: problem.id, slot: 'EVOLVING' } } },
      ],
    },
  })
  if (duplicate) fail(409, 'GENERATION_INPUT_DUPLICATE', '候选输入与当前 Evolving 数据重复')

  const generatedLocalFiles = judgeLocalDataMode()
    ? await ensureGeneratedLocalFileReservations(job, selected)
    : null
  if (generatedLocalFiles) {
    await publishGeneratedLocalFiles(problem.id, selected, generatedLocalFiles, job.createdBy || input.user.userId)
  }

  const objects = await prisma.testdataObject.findMany({
    where: {
      id: { in: selected.flatMap(item => [Number(item.inputObjectId), Number(item.outputObjectId)]) },
      problemId: problem.id,
    },
  })
  const byId = new Map(objects.map(item => [item.id, item]))
  const candidateCases: Array<SlotCaseSpec & { caseId: string }> = selected.map(item => {
    const stem = 'generated_' + String(job.id).slice(0, 8) + '_' + String(item.orderIndex + 1).padStart(3, '0')
    const inputObject = byId.get(Number(item.inputObjectId))
    const outputObject = byId.get(Number(item.outputObjectId))
    if (!inputObject || !outputObject) fail(409, 'GENERATION_OBJECT_MISSING', '生成数据对象不完整')
    const local = generatedLocalFiles?.[item.id]
    return {
      caseId: item.id,
      testcaseId: null,
      inputName: local?.input.filename || `${stem}.in`,
      outputName: local?.output.filename || `${stem}.out`,
      inputObjectId: inputObject.id,
      outputObjectId: outputObject.id,
      source: 'generated',
      score: null,
    }
  })

  const spec = await loadTestSetSlotSpec(problem.id, 'EVOLVING')
  if (!spec) fail(409, 'EVOLVING_TEST_SET_REQUIRED', '题目尚无 Evolving 测试数据')
  if (spec.mode === 'acm') {
    spec.cases = [...(spec.cases || []), ...candidateCases]
  } else {
    const assignments = input.assignments || []
    for (const candidate of candidateCases) {
      const links = assignments.filter(item => item.caseId === candidate.caseId)
      if (!links.length) fail(422, 'GENERATION_GROUP_REQUIRED', `${candidate.inputName} 尚未分配 Official Group`)
      for (const link of links) {
        const subtask = spec.subtasks?.find(item => item.id === Number(link.subtaskId))
        const group = subtask?.groups.find(item => item.key === link.groupKey)
        if (!group || group.kind !== 'official') {
          fail(422, 'GENERATION_GROUP_INVALID', '候选测试点只能加入当前题目的 Official Group')
        }
        group.cases.push(candidate)
      }
    }
    const limitIssues = validateOiFormalLimits(spec)
    if (limitIssues.length) fail(409, limitIssues[0].code, limitIssues[0].message, { issues: limitIssues })
    const readiness = await resolveSubtaskReadiness(Number(problem.id), 'EVOLVING')
    const assignedSubtasks = [...new Set(assignments.map(item => Number(item.subtaskId)).filter(Number.isInteger))]
    const overrideReason = String(input.overrideReason || '').trim()
    for (const subtaskId of assignedSubtasks) {
      const state = readiness.find(item => item.subtaskId === subtaskId)
      const next = spec.subtasks?.find(item => item.id === subtaskId)
      if (!state || !next || state.contributionMode !== 'closed') continue
      const nextCount = uniqueSubtaskCases(next).length
      if (state.caseCount < OI_CANDIDATE_LIMITS.MIN_BOOTSTRAP_CASES && nextCount <= OI_CANDIDATE_LIMITS.MIN_BOOTSTRAP_CASES) continue
      if (overrideReason.length < 10) {
        fail(409, 'WRONG_CORPUS_REQUIRED', `Subtask ${subtaskId} 尚无可用于价值评估的错误程序；管理员强制写入需填写至少 10 字原因`)
      }
    }
  }

  try {
    const writer = await replaceTestSetSlot({
      problemId: problem.id,
      slot: 'EVOLVING',
      source: 'admin_edit',
      sourceId: String(job.id),
      requestedBy: String(input.user.userId),
      baseConfigText: evolving.judgeConfig,
      spec,
      expectedFencingToken: input.expectedEvolvingFencingToken,
    })
    const adoption = { writerId: writer.id, caseIds: candidateCases.map(item => item.caseId), targetGraphHash: hashTestSetSpec(spec) }
    await prisma.problemDataGenerationJob.update({ where: { id: job.id }, data: { config: { ...(job.config as any), adoption } } })
    if (writer.status === 'SUCCEEDED') {
      const current = await prisma.problemTestSetSlot.findUniqueOrThrow({
        where: { problemId_slot: { problemId: problem.id, slot: 'EVOLVING' } },
      })
      await prisma.$transaction(async tx => {
        await tx.problemDataGenerationJob.update({
          where: { id: job.id },
          data: { status: 'promoted', promotedGraphHash: adoption.targetGraphHash },
        })
        await tx.problemDataGenerationCase.updateMany({
          where: { id: { in: candidateCases.map(item => item.caseId) } },
          data: { status: 'promoted' },
        })
        if (String(input.overrideReason || '').trim()) {
          await tx.platformAuditLog.create({
            data: {
              actorUserId: input.user.userId,
              action: 'candidate_force_promoted',
              targetType: 'problem',
              targetId: String(problem.id),
              metadata: {
                reason: String(input.overrideReason).trim().slice(0, 1000),
                slot: 'EVOLVING',
                fromGraphHash: evolving.graphHash,
                toGraphHash: current.graphHash,
                caseIds: candidateCases.map(item => item.caseId),
              },
            },
          })
        }
      })
    } else if (!['FAILED', 'CANCELLED'].includes(writer.status)) {
      await prisma.problemDataGenerationJob.update({
        where: { id: job.id },
        data: { status: 'promotion_pending' },
      })
    }
    return writer
  } catch (error) {
    if (error instanceof TestSetSlotFenceConflict || (error as any)?.code === 'TEST_SET_SLOT_FENCE_CONFLICT') {
      fail(409, 'EVOLVING_FENCE_CONFLICT', 'Evolving 数据已变化，请刷新后重试')
    }
    throw error
  }
}
