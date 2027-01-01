import { canManageTransferAssets } from './problem-transfer-candidate'
import { verificationFilter } from './problem.verification-filter'
import { pollVerificationQueue, type VerificationPoll } from './problem.verification-claim'
import { recoverVerificationTasks, verificationClaimLimit } from './problem.verification-recovery'
import { canExecuteContributorJob, contributorExecutionAuthority } from './problem-contributor-background'
import crypto from 'crypto'
import path from 'node:path'
import yaml from 'js-yaml'
import { Prisma } from '@prisma/client'
import { INTERACTIVE_STD_PREFLIGHT_CAPABILITY, STD_FIXTURE_CHECKER_CAPABILITY, type ProblemConfig } from '@carits/oi-manager-judge-protocol'
import { verificationHomeRequired, verificationAdmissionRequired, captureFixtureSession, verificationResultOwned, type VerificationScan, executionQueueCandidates, captureExecutionHome, executionHomeJson, executionSessionWhere, type JudgeExecutionSession } from '../judge/application/judge-home-execution.service'
import { portableProblemConfig } from '../judge/application/judge-portable-config'
import type { JwtPayload, JudgeProgramKind, JudgeProgramLanguage, JudgeProgramProtocol, LocalJudgeLanguage } from '@oi-manager/shared'
import {
  defaultProtocolFor, getJudgeProgramTemplate, isJudgeProgramCombinationAllowed,
  CLASSIFIER_OUTPUT_V1_SCHEMA, GENERATOR_CONTEXT_V1_SCHEMA,
  JUDGE_PROGRAM_CAPABILITIES, JUDGE_PROGRAM_KINDS, JUDGE_PROGRAM_TEMPLATES, LOCAL_JUDGE_LANGUAGES,
  OJ_GENERATOR_CPP_HEADER, parseClassifierOutput,
} from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { logger } from '../../lib/logger'
import { reserveEvaluationCreditsInTransaction } from './problem.evaluation-budget.service'
import { canModifyProblem } from './problem.access'
import { ProblemContributorAccessError, isOwnedProblemProgram, requireProblemCapability } from './problem-contributor-access'
import { parseJudgeConfig, resolveJudgeMode, validateHackNativeSource } from './problem.hack.service'
import { testSetSlotAbsolutePath } from './problem.testset-slot.service'
import { resolveCheckerDownload } from './infrastructure/problem-checker-storage'
import { refreshAdmittedCandidateStages } from './problem.contribution-readiness.service'
import { queueAwaitingCandidateEvaluations } from './problem.candidate-evaluation.service'
import { recordActivatedProgramContribution } from '../contribution/application/contribution-reward.service'
import { programActivationPolicy } from './problem.judge-program-policy'
import { invalidateProblemDataStatusProjection } from './problem-data-status-projection.service'
import { normalizeSubmissionIo, standardProgramFileIo, SubmissionIoError } from '../judge/domain/submission-io'

export { JUDGE_PROGRAM_KINDS }
export class JudgeProgramError extends Error { constructor(public statusCode: number, public code: string, message: string, public data?: unknown) { super(message) } }

export async function requireProgramProblem(user: JwtPayload, problemId: string) {
  const numericProblemId = Number(problemId)
  const problem = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!problem || (!canModifyProblem(user, problem) && !await canManageTransferAssets(user,problem))) throw new JudgeProgramError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  return problem
}

async function requireProgramAction(user: JwtPayload, problemId: string, capability: Parameters<typeof requireProblemCapability>[2]) {
  try { return await requireProblemCapability(user, problemId, capability) }
  catch (error) {
    if (error instanceof ProblemContributorAccessError) throw new JudgeProgramError(error.statusCode, error.code, error.message)
    throw error
  }
}

export async function requireProgramCapability(user: JwtPayload, problemId: string, capability: Parameters<typeof requireProblemCapability>[2]) {
  return requireProgramAction(user, problemId, capability)
}

async function requireProgramOwner(user: JwtPayload, problemId: string, programId: number) {
  const context = await requireProgramAction(user, problemId, 'program.version.create')
  if (context.manager) return context
  const program = await prisma.problemJudgeProgram.findFirst({ where: { id: programId, problemId: context.problem.id }, select: { problemId: true, createdBy: true } })
  if (!program || !isOwnedProblemProgram(program, context.problem.id, user.userId)) throw new JudgeProgramError(403, 'PROGRAM_OWNER_REQUIRED', '只能操作自己创建的评测程序')
  return context
}

function resolveProgramIdentity(kindValue: string, languageValue?: string, protocolValue?: string, allowLegacy = false) {
  if (!JUDGE_PROGRAM_KINDS.includes(kindValue as JudgeProgramKind)) throw new JudgeProgramError(400, 'PROGRAM_KIND_INVALID', '评测程序类型无效')
  const kind = kindValue as JudgeProgramKind
  const language = (languageValue || JUDGE_PROGRAM_CAPABILITIES[kind].defaultLanguage) as JudgeProgramLanguage
  if (language === 'validator-dsl') throw new JudgeProgramError(400, 'PROGRAM_LANGUAGE_INVALID', 'Validator DSL 请使用 Validator Spec 编辑器')
  const protocol = (protocolValue || defaultProtocolFor(kind, language)) as JudgeProgramProtocol | null
  if (!protocol || !isJudgeProgramCombinationAllowed(kind, language, protocol, allowLegacy)) throw new JudgeProgramError(400, 'PROGRAM_PROTOCOL_MISMATCH', `${kind} / ${language} 不支持协议 ${protocolValue || '默认协议'}`)
  return { kind, language, protocol }
}

function verifyTemplate(input: { templateId?: string; kind: JudgeProgramKind; language: JudgeProgramLanguage; protocol: JudgeProgramProtocol }) {
  if (!input.templateId) return null
  const template = getJudgeProgramTemplate(input.templateId)
  if (!template || template.kind !== input.kind || template.language !== input.language || template.protocol !== input.protocol) throw new JudgeProgramError(400, 'PROGRAM_TEMPLATE_MISMATCH', '模板与程序类型、语言或协议不匹配')
  return template
}

export async function compileJudgeProgram(source: string, language: string, label = '评测程序', options?: { protocol?: string; withTestlib?: boolean }) {
  if (!source.trim()) throw new JudgeProgramError(400, 'PROGRAM_SOURCE_EMPTY', `${label}源码不能为空`)
  if (Buffer.byteLength(source, 'utf8') > 256 * 1024) throw new JudgeProgramError(413, 'PROGRAM_SOURCE_TOO_LARGE', `${label}源码不能超过 256 KiB`)
  if (source.includes('\0')) throw new JudgeProgramError(400, 'PROGRAM_SOURCE_INVALID', '源码不能包含 NUL 字符')
  if (language !== 'python3' && LOCAL_JUDGE_LANGUAGES.includes(language as LocalJudgeLanguage)) {
    const compileSource = options?.protocol === 'oj.generator/v1'
      ? source.replace(/^\s*#include\s+["<]oj_generator\.hpp[">]\s*$/m, OJ_GENERATOR_CPP_HEADER)
      : source
    try { await validateHackNativeSource(compileSource, label, language as Exclude<LocalJudgeLanguage, 'python3'>, options?.withTestlib ?? true) }
    catch (error) { throw new JudgeProgramError(422, 'PROGRAM_COMPILE_ERROR', error instanceof Error ? error.message : `${label}编译失败`) }
    return
  }
  if (language !== 'python3') throw new JudgeProgramError(400, 'PROGRAM_LANGUAGE_INVALID', '不支持的程序语言')
  const response = await fetch(`${process.env.SANDBOX_HOST || 'http://127.0.0.1:5050'}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: [{
      args: ['python3', '-m', 'py_compile', 'main.py'], env: ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'PYTHONDONTWRITEBYTECODE=1'], copyIn: { 'main.py': { content: source } }, copyOut: ['stderr?'],
      cpuLimit: 10_000_000_000, clockLimit: 15_000_000_000, memoryLimit: 268_435_456, procLimit: 20,
    }] }),
  })
  if (!response.ok) throw new JudgeProgramError(503, 'SANDBOX_UNAVAILABLE', `沙箱返回 HTTP ${response.status}`)
  const result = (await response.json() as any[])?.[0]
  if (!result || result.status !== 'Accepted' || result.exitStatus !== 0) throw new JudgeProgramError(422, result?.status === 'Internal Error' ? 'PROGRAM_COMPILE_INFRA_ERROR' : 'PROGRAM_COMPILE_ERROR', String(result?.files?.stderr || result?.error || result?.status || 'Python 语法检查失败').slice(0, 4000))
}

export function listJudgeProgramTemplates() {
  return JUDGE_PROGRAM_TEMPLATES.map(({ source: _source, examples, protocolConfig, learningNotes, requiredChanges, ...template }) => ({
    ...template,
    fixtureCount: examples.length,
    profileCount: protocolConfig?.profiles.length || 0,
    hasProtocolConfig: Boolean(protocolConfig),
    learningNoteCount: learningNotes.length,
    requiredChangeCount: requiredChanges.length,
  }))
}
export function readJudgeProgramTemplate(id: string) {
  const template = getJudgeProgramTemplate(id)
  if (!template) throw new JudgeProgramError(404, 'PROGRAM_TEMPLATE_NOT_FOUND', '评测程序模板不存在')
  return template
}
export function getJudgeProgramCapabilities() { return { capabilities: JUDGE_PROGRAM_CAPABILITIES, schemas: { generatorContext: GENERATOR_CONTEXT_V1_SCHEMA, classifierOutput: CLASSIFIER_OUTPUT_V1_SCHEMA } } }

export async function listJudgePrograms(user: JwtPayload, problemId: string, query: { page?: number; pageSize?: number; programId?: number } = {}) {
  const context = await requireProgramAction(user, problemId, 'program.review.read.mine')
  const numericProblemId = Number(problemId)
  const programs = await prisma.problemJudgeProgram.findMany({
    where: { problemId: numericProblemId, ...(query.programId ? { id: query.programId } : {}), status: 'active', ...(context.manager ? {} : { OR: [{ createdBy: String(user.userId) }, { currentVersionId: { not: null } }] }) },
    orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
  })
  const page = query.page || 1, pageSize = query.pageSize || 20
  const histories = await Promise.all(programs.map(async program => {
    const where = { programId: program.id, ...(context.manager ? {} : { OR: [{ createdBy: String(user.userId) }, { lifecycleStatus: 'active' }] }) }
    const historyWhere = { ...where, ...(program.currentVersionId ? { id: { not: Number(program.currentVersionId) } } : {}) }
    const [history, total, current] = await Promise.all([
      prisma.problemJudgeProgramVersion.findMany({ where: historyWhere, orderBy: { versionNumber: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.problemJudgeProgramVersion.count({ where: historyWhere }),
      program.currentVersionId ? prisma.problemJudgeProgramVersion.findFirst({ where: { ...where, id: Number(program.currentVersionId) } }) : null,
    ])
    return { programId: program.id, versions: [...(current ? [current] : []), ...history], total }
  }))
  return programs.map(program => ({
    ...program, versionPage: page, versionPageSize: pageSize, versionTotal: histories.find(item => item.programId === program.id)!.total,
    versions: histories.find(item => item.programId === program.id)!.versions.map(version => context.manager || String(version.createdBy) === String(user.userId) ? version : ({
      id: version.id, programId: version.programId, problemId: version.problemId, versionNumber: version.versionNumber,
      language: version.language, source: '', sourceSha256: '', origin: version.origin,
      aiRequestId: null, compileStatus: version.compileStatus, compileMessage: null,
      protocol: version.protocol, protocolVersion: version.protocolVersion,
      templateId: null, templateVersion: null, lifecycleStatus: version.lifecycleStatus,
      runtimeMetadata: null, protocolConfig: null, preflightReport: null, fixtureSetId: null,
      verifiedAt: version.verifiedAt, activatedAt: version.activatedAt,
      createdBy: version.createdBy, createdAt: version.createdAt,
    })),
  }))
}

export async function listJudgeProgramAuditLogs(user: JwtPayload, problemId: string) {
  await requireProgramProblem(user, problemId)
  const numericProblemId = Number(problemId)
  return prisma.problemJudgeProgramAuditLog.findMany({
    where: { problemId: numericProblemId },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { id: true, programId: true, versionId: true, actorUserId: true, action: true, metadata: true, createdAt: true },
  })
}

type Fixture = { name?: string; stdin?: string; expectedExitCode?: number; expectedStdout?: string; expectedSubtasks?: number[] }
type CreateProgramInput = { requestId?: string; user: JwtPayload; problemId: string; kind: string; name?: string; language?: string; protocol?: string; templateId?: string; templateVersion?: number; source: string; protocolConfig?: unknown; fixtures?: Fixture[]; origin?: string; aiRequestId?: string }
const runtimeMetadata = (kind: JudgeProgramKind, language: JudgeProgramLanguage) => language === 'python3'
  ? { runtime: 'python3', standardLibraryOnly: true }
  : { runtime: language, usesTestlib: kind === 'validator' }

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  return JSON.stringify(value)
}

function normalizeFixtures(raw: unknown): Array<{ name: string; stdin: string; expectedExitCode?: number; expectedStdout?: string; expectedSubtasks?: number[] }> {
  const values = Array.isArray(raw) ? raw : []
  if (values.length > 50) throw new JudgeProgramError(422, 'PROGRAM_FIXTURES_INVALID', '每组最多 50 条 Fixture')
  let total = 0
  return values.map((item: any, index) => {
    const name = String(item?.name || `Fixture ${index + 1}`).trim().slice(0, 80)
    const stdin = String(item?.stdin || '')
    total += Buffer.byteLength(stdin)
    if (!name || Buffer.byteLength(stdin) > 1024 * 1024 || total > 8 * 1024 * 1024) throw new JudgeProgramError(422, 'PROGRAM_FIXTURES_INVALID', 'Fixture 名称无效、单条超过 1 MiB 或总量超过 8 MiB')
    const expectedSubtasks = Array.isArray(item?.expectedSubtasks) ? item.expectedSubtasks.map(Number) : undefined
    if (expectedSubtasks?.some((id: number) => !Number.isSafeInteger(id) || id <= 0) || (expectedSubtasks && new Set<number>(expectedSubtasks).size !== expectedSubtasks.length)) throw new JudgeProgramError(422, 'PROGRAM_FIXTURES_INVALID', `Fixture ${name} 的 Subtask 期望无效`)
    return {
      name, stdin,
      ...(Number.isInteger(item?.expectedExitCode) ? { expectedExitCode: Number(item.expectedExitCode) } : {}),
      ...(typeof item?.expectedStdout === 'string' ? { expectedStdout: item.expectedStdout } : {}),
      ...(expectedSubtasks ? { expectedSubtasks: expectedSubtasks.sort((a: number, b: number) => a - b) } : {}),
    }
  })
}

function validateProtocolConfig(kind: JudgeProgramKind, value: unknown): Prisma.InputJsonValue | undefined {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const io = kind === 'standard' && raw.io && typeof raw.io === 'object' && !Array.isArray(raw.io)
    ? (() => {
      try {
        const normalized = normalizeSubmissionIo({ inputFilename: (raw.io as any).inputFile, outputFilename: (raw.io as any).outputFile, problemType: 'standard' })
        return { inputFile: normalized.inputFilename, outputFile: normalized.outputFilename }
      } catch (error) {
        if (error instanceof SubmissionIoError) throw new JudgeProgramError(422, 'STANDARD_IO_INVALID', error.message)
        throw error
      }
    })()
    : undefined
  if (kind !== 'generator') return io ? { io } as Prisma.InputJsonValue : undefined
  const config = value && typeof value === 'object' && !Array.isArray(value) ? value as any : { profiles: [{ id: 'default', label: '默认', params: {} }], parameterSchema: {} }
  const profiles = Array.isArray(config.profiles) ? config.profiles : []
  const schema = config.parameterSchema && typeof config.parameterSchema === 'object' && !Array.isArray(config.parameterSchema) ? config.parameterSchema : {}
  if (!profiles.length || profiles.length > 64 || Object.keys(schema).length > 64) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', 'Generator 必须包含 1～64 个 Profile，参数最多 64 个')
  const seen = new Set<string>()
  const normalizedProfiles = profiles.map((profile: any) => {
    const id = String(profile?.id || '').trim(), label = String(profile?.label || id).trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id) || seen.has(id) || !label || label.length > 80 || !profile?.params || typeof profile.params !== 'object' || Array.isArray(profile.params)) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', 'Generator Profile 配置无效或重复')
    seen.add(id)
    return { id, label, params: profile.params }
  })
  const normalizedSchema: Record<string, unknown> = {}
  for (const [key, rule] of Object.entries(schema as Record<string, any>)) {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(key) || !rule || !['integer', 'number', 'string', 'boolean'].includes(rule.type)) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Generator 参数 ${key} 定义无效`)
    const normalizedRule: Record<string, unknown> = { type: rule.type }
    if (rule.minimum !== undefined) {
      if (typeof rule.minimum !== 'number' || !Number.isFinite(rule.minimum)) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Generator 参数 ${key} 的 minimum 无效`)
      normalizedRule.minimum = rule.minimum
    }
    if (rule.maximum !== undefined) {
      if (typeof rule.maximum !== 'number' || !Number.isFinite(rule.maximum) || typeof normalizedRule.minimum === 'number' && rule.maximum < normalizedRule.minimum) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Generator 参数 ${key} 的 maximum 无效`)
      normalizedRule.maximum = rule.maximum
    }
    if (rule.enum !== undefined) {
      if (!Array.isArray(rule.enum) || !rule.enum.length || rule.enum.length > 100) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Generator 参数 ${key} 的 enum 无效`)
      normalizedRule.enum = rule.enum
    }
    if (Object.prototype.hasOwnProperty.call(rule, 'default')) normalizedRule.default = rule.default
    const validateValue = (value: unknown) => {
      if (rule.type === 'integer' && (typeof value !== 'number' || !Number.isSafeInteger(value))) return false
      if (rule.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return false
      if (rule.type === 'string' && typeof value !== 'string') return false
      if (rule.type === 'boolean' && typeof value !== 'boolean') return false
      if (typeof value === 'number' && (typeof rule.minimum === 'number' && value < rule.minimum || typeof rule.maximum === 'number' && value > rule.maximum)) return false
      return !Array.isArray(rule.enum) || rule.enum.some((candidate: unknown) => Object.is(candidate, value))
    }
    if (Object.prototype.hasOwnProperty.call(normalizedRule, 'default') && !validateValue(normalizedRule.default)) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Generator 参数 ${key} 的默认值不符合定义`)
    normalizedSchema[key] = normalizedRule
  }
  for (const profile of normalizedProfiles) for (const [key, value] of Object.entries(profile.params as Record<string, unknown>)) {
    const rule = normalizedSchema[key] as Record<string, unknown> | undefined
    if (!rule) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Profile 参数 ${key} 未在 Parameter Schema 中声明`)
    const validType = rule.type === 'integer' ? typeof value === 'number' && Number.isSafeInteger(value)
      : rule.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
        : typeof value === rule.type
    if (!validType) throw new JudgeProgramError(422, 'GENERATOR_PROTOCOL_CONFIG_INVALID', `Profile 参数 ${key} 类型不匹配`)
  }
  return { profiles: normalizedProfiles, parameterSchema: normalizedSchema } as Prisma.InputJsonValue
}

async function createFixtureSet(tx: Prisma.TransactionClient, input: { problemId: number; programId: number; fixtures: unknown; createdBy: string }) {
  const fixtures = normalizeFixtures(input.fixtures)
  const fixtureHash = crypto.createHash('sha256').update(canonical(fixtures)).digest('hex')
  const existing = await tx.problemJudgeProgramFixtureSet.findFirst({ where: { programId: input.programId, fixtureHash } })
  if (existing) return existing
  const max = await tx.problemJudgeProgramFixtureSet.aggregate({ where: { programId: input.programId }, _max: { revision: true } })
  return tx.problemJudgeProgramFixtureSet.create({ data: { problemId: input.problemId, programId: input.programId, revision: (max._max.revision || 0) + 1, fixtures: fixtures as Prisma.InputJsonValue, fixtureHash, createdBy: input.createdBy } })
}

async function auditProgram(tx: Prisma.TransactionClient, input: { problemId: number; programId: number; versionId?: number | null; actorUserId: string; action: string; metadata?: Prisma.InputJsonValue }) {
  return tx.problemJudgeProgramAuditLog.create({ data: { problemId: input.problemId, programId: input.programId, versionId: input.versionId || null, actorUserId: input.actorUserId, action: input.action, metadata: input.metadata } })
}

export async function saveJudgeProgramDraft(input: CreateProgramInput & { draftId?: string; programId?: string; expectedRevision?: number }) {
  const access = await requireProgramAction(input.user, input.problemId, 'program.draft.create')
  if (input.programId && !access.manager) await requireProgramOwner(input.user, input.problemId, Number(input.programId))
  const numericProblemId = Number(input.problemId)
  const identity = resolveProgramIdentity(input.kind, input.language, input.protocol)
  const template = verifyTemplate({ templateId: input.templateId, ...identity })
  const name = String(input.name || JUDGE_PROGRAM_CAPABILITIES[identity.kind].title).trim()
  if (!name || name.length > 80) throw new JudgeProgramError(400, 'PROGRAM_NAME_INVALID', '程序名称长度必须为 1～80')
  if (!input.source.trim() || Buffer.byteLength(input.source) > 256 * 1024 || input.source.includes('\0')) throw new JudgeProgramError(422, 'PROGRAM_SOURCE_INVALID', '源码不能为空、不能包含 NUL 且最大 256 KiB')
  const fixtures = normalizeFixtures(input.fixtures)
  const protocolConfig = validateProtocolConfig(identity.kind, input.protocolConfig)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-program-draft:${input.problemId}:${input.user.userId}:${identity.kind}`}, 0)) IS NULL AS locked`
    const current = await tx.problemJudgeProgramDraft.findUnique({ where: { problemId_userId_kind: { problemId: numericProblemId, userId: String(input.user.userId), kind: identity.kind } } })
    if (!current && input.expectedRevision !== undefined && input.expectedRevision !== 0) throw new JudgeProgramError(409, 'PROGRAM_DRAFT_STALE', '原程序草稿已不存在，当前输入未覆盖服务端')
    if (current && input.expectedRevision === undefined) throw new JudgeProgramError(428, 'PROGRAM_DRAFT_BASELINE_REQUIRED', '请先读取原程序草稿，再保存修改')
    if (current && current.revision !== input.expectedRevision) throw new JudgeProgramError(409, 'PROGRAM_DRAFT_STALE', '评测程序草稿已在其他页面更新')
    return tx.problemJudgeProgramDraft.upsert({
      where: { problemId_userId_kind: { problemId: numericProblemId, userId: String(input.user.userId), kind: identity.kind } },
      create: { id: crypto.randomUUID(), problemId: numericProblemId, programId: input.programId ? Number(input.programId) : null, userId: String(input.user.userId), kind: identity.kind, name, language: identity.language, protocol: identity.protocol, templateId: template?.id || null, templateVersion: input.templateVersion || template?.version || null, source: input.source, protocolConfig, fixtures: fixtures as Prisma.InputJsonValue },
      update: { programId: input.programId ? Number(input.programId) : current?.programId || null, name, language: identity.language, protocol: identity.protocol, templateId: template?.id || null, templateVersion: input.templateVersion || template?.version || null, source: input.source, protocolConfig, fixtures: fixtures as Prisma.InputJsonValue, revision: { increment: 1 } },
    })
  })
}

export async function deleteJudgeProgramDraft(user: JwtPayload, problemId: string, draftId: string) {
  await requireProgramAction(user, problemId, 'program.draft.create')
  const changed = await prisma.problemJudgeProgramDraft.deleteMany({ where: { id: draftId, problemId: Number(problemId), userId: String(user.userId) } })
  if (!changed.count) throw new JudgeProgramError(404, 'PROGRAM_DRAFT_NOT_FOUND', '评测程序草稿不存在')
  return { deleted: true }
}

export async function listJudgeProgramDrafts(user: JwtPayload, problemId: string) {
  await requireProgramAction(user, problemId, 'program.draft.create')
  return prisma.problemJudgeProgramDraft.findMany({ where: { problemId: Number(problemId), userId: String(user.userId) }, orderBy: { updatedAt: 'desc' } })
}

async function enforceProgramVersionQuota(tx: Prisma.TransactionClient, problemId: number, programId: number | null, sourceBytes: number) {
  const limit = (name: string, fallback: number) => { const value = Number(process.env[name] || fallback); return Number.isSafeInteger(value) && value > 0 ? value : fallback }
  const maxPending = Math.min(3, limit('JUDGE_PROGRAM_MAX_UNFINISHED', 3))
  if (programId) {
    const pending = await tx.problemJudgeProgramVersion.count({ where: { programId,
      lifecycleStatus: { in: ['draft', 'compiled', 'verifying', 'verified'] }, compileStatus: { not: 'failed' }, Reviews: { none: { status: 'rejected' } } } })
    if (pending >= maxPending) throw new JudgeProgramError(429, 'PROGRAM_PENDING_LIMIT', `每个程序最多 ${maxPending} 个未终结版本，请先处理现有版本`)
  }
  const recent = await tx.problemJudgeProgramVersion.count({ where: { problemId: String(problemId), createdAt: { gte: new Date(Date.now() - 3600_000) } } })
  if (recent >= limit('JUDGE_PROGRAM_MAX_CREATIONS_PER_HOUR', 20)) throw new JudgeProgramError(429, 'PROGRAM_CREATION_RATE_LIMIT', '该题程序版本创建过于频繁，请稍后重试')
  const [storage] = await tx.$queryRaw<Array<{ bytes: bigint }>>`SELECT COALESCE(SUM(octet_length(source)), 0)::bigint AS bytes FROM "ProblemJudgeProgramVersion" WHERE "problemId" = ${String(problemId)}`
  if (BigInt(storage.bytes) + BigInt(sourceBytes) > BigInt(limit('JUDGE_PROGRAM_MAX_SOURCE_BYTES', 16777216))) throw new JudgeProgramError(429, 'PROGRAM_STORAGE_LIMIT', '该题程序源码已达到存储额度，请联系管理员调整额度')
}

export async function createJudgeProgram(input: CreateProgramInput) {
  await requireProgramAction(input.user, input.problemId, 'program.version.create')
  const numericProblemId = Number(input.problemId)
  const identity = resolveProgramIdentity(input.kind, input.language, input.protocol)
  const template = verifyTemplate({ templateId: input.templateId, ...identity })
  const name = String(input.name || JUDGE_PROGRAM_CAPABILITIES[identity.kind].title).trim()
  if (!name || name.length > 80) throw new JudgeProgramError(400, 'PROGRAM_NAME_INVALID', '程序名称长度必须为 1～80')
  if (!input.source.trim() || Buffer.byteLength(input.source) > 256 * 1024 || input.source.includes('\0')) throw new JudgeProgramError(422, 'PROGRAM_SOURCE_INVALID', '源码不能为空、不能包含 NUL 且最大 256 KiB')
  const sourceSha256 = crypto.createHash('sha256').update(input.source).digest('hex')
  const created = await prisma.$transaction(async tx => {
    const requestHash = crypto.createHash('sha256').update(canonical({
      identity, name, source: input.source, templateId: template?.id || null,
      templateVersion: input.templateVersion || template?.version || null,
      fixtures: normalizeFixtures(input.fixtures || template?.examples || []),
      protocolConfig: validateProtocolConfig(identity.kind, input.protocolConfig),
      origin: input.origin || 'manual', aiRequestId: input.aiRequestId || null,
    })).digest('hex')
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"judge-program-request:" + (input.requestId || requestHash)}, 0)) IS NULL AS locked`
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-program-quota:${numericProblemId}`}, 0)) IS NULL AS locked`
    const duplicate = await tx.problemJudgeProgramVersion.findFirst({ where: { problemId: String(numericProblemId), createdBy: String(input.user.userId),
      runtimeMetadata: { path: [input.requestId ? 'creationRequestId' : 'creationRequestHash'], equals: input.requestId || requestHash } }, include: { Program: true } })
    if (duplicate) {
      if ((duplicate.runtimeMetadata as any)?.creationRequestHash !== requestHash) throw new JudgeProgramError(409, 'PROGRAM_REQUEST_CONFLICT', '同一请求编号已用于其他程序内容')
      return { program: duplicate.Program, version: duplicate }
    }
    await enforceProgramVersionQuota(tx, numericProblemId, null, Buffer.byteLength(input.source))
    const program = await tx.problemJudgeProgram.create({
      data: {
        problemId: numericProblemId,
        kind: identity.kind,
        name,
        language: identity.language,
        currentVersionId: null,
        createdBy: String(input.user.userId),
      },
    })
    const fixtureSet = await createFixtureSet(tx, {
      problemId: numericProblemId,
      programId: program.id,
      fixtures: input.fixtures || template?.examples || [],
      createdBy: String(input.user.userId),
    })
    const version = await tx.problemJudgeProgramVersion.create({
      data: {
        programId: program.id,
        problemId: String(numericProblemId),
        versionNumber: 1,
        language: identity.language,
        source: input.source,
        sourceSha256,
        origin: input.origin || 'manual',
        aiRequestId: input.aiRequestId || null,
        compileStatus: 'pending',
        lifecycleStatus: 'draft',
        protocol: identity.protocol,
        protocolVersion: 1,
        templateId: template?.id || null,
        templateVersion: input.templateVersion || template?.version || null,
        runtimeMetadata: { ...runtimeMetadata(identity.kind, identity.language), creationRequestHash: requestHash, ...(input.requestId ? { creationRequestId: input.requestId } : {}) },
        protocolConfig: validateProtocolConfig(identity.kind, input.protocolConfig),
        fixtureSetId: fixtureSet.id,
        createdBy: String(input.user.userId),
      },
    })
    await auditProgram(tx, {
      problemId: numericProblemId,
      programId: program.id,
      versionId: version.id,
      actorUserId: String(input.user.userId),
      action: 'version_created',
      metadata: { kind: identity.kind, language: identity.language, protocol: identity.protocol, sourceSha256 },
    })
    return { program, version }
  }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' &&
      Array.isArray(error.meta?.target) && ['problemId', 'kind', 'name'].every(field => (error.meta!.target as string[]).includes(field))) {
      throw new JudgeProgramError(409, 'PROGRAM_NAME_CONFLICT', '该类型已有同名程序，请修改名称或为原程序创建新版本')
    }
    throw error
  })
  logger.audit('judge_program_version_created', {
    userId: String(input.user.userId),
    role: input.user.accountRole,
    problemId: input.problemId,
    programId: created.program.id,
    versionId: created.version.id,
    kind: identity.kind,
    language: identity.language,
    protocol: identity.protocol,
    sourceSha256,
  })
  return created
}

export async function createJudgeProgramVersion(input: Omit<CreateProgramInput, 'kind' | 'name'> & { programId: string }) {
  await requireProgramOwner(input.user, input.problemId, Number(input.programId))
  const numericProblemId = Number(input.problemId)
  const numericProgramId = Number(input.programId)
  const program = await prisma.problemJudgeProgram.findFirst({ where: { id: numericProgramId, problemId: numericProblemId, status: 'active' } })
  if (!program) throw new JudgeProgramError(404, 'PROGRAM_NOT_FOUND', '评测程序不存在')
  const identity = resolveProgramIdentity(program.kind, input.language || program.language, input.protocol)
  const template = verifyTemplate({ templateId: input.templateId, ...identity })
  if (!input.source.trim() || Buffer.byteLength(input.source) > 256 * 1024 || input.source.includes('\0')) throw new JudgeProgramError(422, 'PROGRAM_SOURCE_INVALID', '源码不能为空、不能包含 NUL 且最大 256 KiB')
  const sourceSha256 = crypto.createHash('sha256').update(input.source).digest('hex')
  const version = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-program-quota:${numericProblemId}`}, 0)) IS NULL AS locked`
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"judge-program:" + String(program.id)}, 0)) IS NULL AS locked`
    const requestHash = crypto.createHash('sha256').update(canonical({
      identity, name: program.name, source: input.source, templateId: template?.id || null,
      templateVersion: input.templateVersion || template?.version || null,
      fixtures: normalizeFixtures(input.fixtures || template?.examples || []),
      protocolConfig: validateProtocolConfig(identity.kind, input.protocolConfig),
      origin: input.origin || 'manual', aiRequestId: input.aiRequestId || null,
    })).digest('hex')
    const duplicate = await tx.problemJudgeProgramVersion.findFirst({ where: { programId: program.id, createdBy: String(input.user.userId),
      runtimeMetadata: { path: [input.requestId ? 'creationRequestId' : 'creationRequestHash'], equals: input.requestId || requestHash } } })
    if (duplicate) {
      if ((duplicate.runtimeMetadata as any)?.creationRequestHash !== requestHash) throw new JudgeProgramError(409, 'PROGRAM_REQUEST_CONFLICT', '同一请求编号已用于其他版本内容')
      return duplicate
    }
    await enforceProgramVersionQuota(tx, numericProblemId, program.id, Buffer.byteLength(input.source))
    const max = await tx.problemJudgeProgramVersion.aggregate({ where: { programId: program.id }, _max: { versionNumber: true } })
    const previous = await tx.problemJudgeProgramVersion.findFirst({
      where: { programId: program.id },
      orderBy: { versionNumber: 'desc' },
      include: { FixtureSet: true },
    })
    const fixtureSet = await createFixtureSet(tx, {
      problemId: numericProblemId,
      programId: program.id,
      fixtures: input.fixtures || previous?.FixtureSet?.fixtures || template?.examples || [],
      createdBy: String(input.user.userId),
    })
    const created = await tx.problemJudgeProgramVersion.create({
      data: {
        programId: program.id,
        problemId: String(numericProblemId),
        versionNumber: (max._max.versionNumber || 0) + 1,
        language: identity.language,
        source: input.source,
        sourceSha256,
        origin: input.origin || 'manual',
        aiRequestId: input.aiRequestId || null,
        compileStatus: 'pending',
        lifecycleStatus: 'draft',
        protocol: identity.protocol,
        protocolVersion: 1,
        templateId: template?.id || null,
        templateVersion: input.templateVersion || template?.version || null,
        runtimeMetadata: { ...runtimeMetadata(identity.kind, identity.language), creationRequestHash: requestHash, ...(input.requestId ? { creationRequestId: input.requestId } : {}) },
        protocolConfig: validateProtocolConfig(identity.kind, input.protocolConfig),
        fixtureSetId: fixtureSet.id,
        createdBy: String(input.user.userId),
      },
    })
    await auditProgram(tx, {
      problemId: numericProblemId,
      programId: program.id,
      versionId: created.id,
      actorUserId: String(input.user.userId),
      action: 'version_created',
      metadata: { kind: identity.kind, language: identity.language, protocol: identity.protocol, sourceSha256 },
    })
    return created
  })
  logger.audit('judge_program_version_created', {
    userId: String(input.user.userId),
    role: input.user.accountRole,
    problemId: input.problemId,
    programId: program.id,
    versionId: version.id,
    kind: identity.kind,
    language: identity.language,
    protocol: identity.protocol,
    sourceSha256,
  })
  return version
}


type VerificationVersionSnapshot = {
  programId: number
  versionId: number
  kind: string
  language: string
  protocol: string
  sourceSha256: string
}

type VerificationEvidenceSnapshot = {
  schemaVersion: 1
  fixtureSnapshot: {
    fixtureSetId: number
    revision: number
    fixtureHash: string
    fixtures: Array<{ name: string; stdin: string; expectedExitCode?: number; expectedStdout?: string; expectedSubtasks?: number[] }>
  }
  dependencySnapshot: {
    validator: VerificationVersionSnapshot | null
    standard: VerificationVersionSnapshot | null
  }
  interactiveConfigSha256?: string
  checkerConfigSha256?: string
}

export async function loadProgramProblemConfig(tx: Prisma.TransactionClient, problemId: number) {
  const problem = await tx.problem.findUnique({ where: { id: problemId }, select: {
    judgeConfig: true, problemType: true, TestSetSlots: {
      where: { slot: { in: ['EVOLVING', 'STABLE'] } },
      select: { slot: true, judgeConfig: true, materializedPath: true },
    },
  } })
  const slots = problem?.TestSetSlots || []
  const evolving = slots.find(slot => slot.slot === 'EVOLVING' && slot.judgeConfig)
  const stable = slots.find(slot => slot.slot === 'STABLE' && slot.judgeConfig)
  const active = evolving ?? stable
  const raw = active?.judgeConfig || problem?.judgeConfig || '{}'
  let config: ProblemConfig
  try {
    const parsed = yaml.load(raw)
    config = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as ProblemConfig : parseJudgeConfig(raw)
  } catch {
    config = parseJudgeConfig(raw)
  }
  if (problem?.problemType === 'interactive' && config.type === undefined) config.type = 'interactive'
  return { config, slot: active }
}

async function snapshotInteractiveConfig(problemId: number, { config, slot }: Awaited<ReturnType<typeof loadProgramProblemConfig>>) {
  if (config.type !== 'interactive') return null
  const interactor = config.interactor
  const usesFile = typeof interactor === 'string' || Boolean(interactor?.file)
  if (!interactor || (usesFile && !slot)) return null
  try {
    const portable = await portableProblemConfig({ type: 'interactive', interactor }, slot ? testSetSlotAbsolutePath(problemId, slot) : '')
    const taskConfig = { ...config, interactor: portable.interactor }
    return { config: taskConfig, sha256: crypto.createHash('sha256').update(canonical(taskConfig)).digest('hex') }
  } catch {
    return null
  }
}

function usesCustomChecker(config: ProblemConfig) {
  return !['default', 'strict'].includes(String(config.checker_type || 'default').toLowerCase())
}

async function snapshotCheckerConfig(problemId: number, { config, slot }: Awaited<ReturnType<typeof loadProgramProblemConfig>>) {
  if (!usesCustomChecker(config) || !config.checker) return null
  const checker = config.checker
  const filename = typeof checker === 'string' ? checker : checker.file
  const sourceConfig = { checker, checker_type: config.checker_type }
  try {
    const directory = slot ? testSetSlotAbsolutePath(problemId, slot) : null
    let portable: ProblemConfig | undefined
    if (directory || !filename) {
      try {
        portable = await portableProblemConfig(sourceConfig, directory || '')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !filename) throw error
      }
    }
    if (!portable && filename) {
      const uploaded = resolveCheckerDownload(String(problemId), filename)
      if (!uploaded || uploaded.fileName !== filename) return null
      portable = await portableProblemConfig(sourceConfig, path.dirname(uploaded.path))
    }
    if (!portable) return null
    const taskConfig = { ...config, checker: portable.checker }
    return { config: taskConfig, sha256: crypto.createHash('sha256').update(canonical(taskConfig)).digest('hex') }
  } catch {
    return null
  }
}

function snapshotVersion(version: { programId: number; id: number; language: string; protocol: string; sourceSha256: string }, kind: string): VerificationVersionSnapshot {
  return { programId: version.programId, versionId: version.id, kind, language: version.language, protocol: version.protocol, sourceSha256: version.sourceSha256 }
}

export function verificationDependencyKinds(programKind: string): Array<'validator' | 'standard'> {
  if (programKind === 'generator') return ['validator', 'standard']
  if (programKind === 'classifier') return ['validator']
  return []
}

async function captureVerificationDependencies(tx: Prisma.TransactionClient, problemId: number, programKind: string) {
  const required = verificationDependencyKinds(programKind)
  if (!required.length) return { validator: null, standard: null }
  // An interactive STD is a participant in the protocol. Generators of
  // hidden inputs can still be verified through the input Validator.
  const needsStaticAnswer = required.includes('standard')
    && (await loadProgramProblemConfig(tx, problemId)).config.type !== 'interactive'
  const validator = await activeVersionForKind(tx, problemId, 'validator')
  if (required.includes('validator') && !validator) throw new JudgeProgramError(422, 'PROGRAM_VERIFICATION_EVIDENCE_INSUFFICIENT', '验证证据不足：当前题目没有活动 Validator')
  const standard = needsStaticAnswer ? await activeVersionForKind(tx, problemId, 'standard') : null
  if (needsStaticAnswer && !standard) throw new JudgeProgramError(422, 'PROGRAM_VERIFICATION_EVIDENCE_INSUFFICIENT', '验证证据不足：当前题目没有活动 STD')
  return { validator: validator ? snapshotVersion(validator, 'validator') : null, standard: standard ? snapshotVersion(standard, 'standard') : null }
}

export async function cloneJudgeProgramVersionAsCandidate(input: { user: JwtPayload; problemId: string; programId: string; versionId: string; requestId?: string }) {
  const context = await requireProgramAction(input.user, input.problemId, 'program.version.create')
  const numericProblemId = Number(input.problemId)
  const sourceProgramId = Number(input.programId)
  const sourceVersionId = Number(input.versionId)
  const source = await prisma.problemJudgeProgramVersion.findFirst({
    where: { id: sourceVersionId, programId: sourceProgramId, problemId: String(numericProblemId) },
    include: { Program: true, FixtureSet: true },
  })
  if (!source || source.Program.status !== 'active') throw new JudgeProgramError(404, 'PROGRAM_VERSION_NOT_FOUND', '评测程序版本不存在')
  if (!context.manager && String(source.createdBy) !== String(input.user.userId)) {
    throw new JudgeProgramError(403, 'PROGRAM_OWNER_REQUIRED', '只能复制本人创建的程序，不能读取他人源码')
  }
  const created = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-program-quota:${numericProblemId}`}, 0)) IS NULL AS locked`
    await enforceProgramVersionQuota(tx, numericProblemId, null, Buffer.byteLength(source.source))
    const baseName = (source.Program.name + ' · 个人候选').slice(0, 80)
    let name = baseName
    for (let suffix = 2; await tx.problemJudgeProgram.findFirst({ where: { problemId: numericProblemId, kind: source.Program.kind, name }, select: { id: true } }); suffix += 1) {
      name = baseName.slice(0, Math.max(1, 80 - String(suffix).length - 3)) + ' (' + suffix + ')'
    }
    const program = await tx.problemJudgeProgram.create({
      data: { problemId: numericProblemId, kind: source.Program.kind, name, language: source.Program.language, currentVersionId: null, createdBy: String(input.user.userId) },
    })
    const fixtureSet = await createFixtureSet(tx, {
      problemId: numericProblemId,
      programId: program.id,
      fixtures: source.FixtureSet?.fixtures || [],
      createdBy: String(input.user.userId),
    })
    const version = await tx.problemJudgeProgramVersion.create({
      data: {
        programId: program.id,
        problemId: String(numericProblemId),
        versionNumber: 1,
        language: source.language,
        source: source.source,
        sourceSha256: source.sourceSha256,
        origin: 'candidate_clone',
        aiRequestId: null,
        compileStatus: 'pending',
        lifecycleStatus: 'draft',
        protocol: source.protocol,
        protocolVersion: source.protocolVersion,
        templateId: source.templateId,
        templateVersion: source.templateVersion,
        runtimeMetadata: {
          ...runtimeMetadata(source.Program.kind as JudgeProgramKind, source.language as JudgeProgramLanguage),
          candidate: {
            parentProgramId: source.Program.id,
            parentVersionId: source.id,
            parentSourceSha256: source.sourceSha256,
            baselineSha256: source.sourceSha256,
            parentFixtureSetId: source.FixtureSet?.id || null,
            parentFixtureHash: source.FixtureSet?.fixtureHash || null,
          },
        } as Prisma.InputJsonValue,
        protocolConfig: source.protocolConfig as Prisma.InputJsonValue | undefined,
        fixtureSetId: fixtureSet.id,
        createdBy: String(input.user.userId),
      },
    })
    await auditProgram(tx, {
      problemId: numericProblemId,
      programId: program.id,
      versionId: version.id,
      actorUserId: String(input.user.userId),
      action: 'candidate_cloned',
      metadata: { parentProgramId: source.Program.id, parentVersionId: source.id, baselineSha256: source.sourceSha256 },
    })
    return { program, version }
  })
  logger.audit('judge_program_candidate_cloned', {
    userId: String(input.user.userId),
    problemId: input.problemId,
    programId: created.program.id,
    versionId: created.version.id,
    parentProgramId: source.Program.id,
    parentVersionId: source.id,
    baselineSha256: source.sourceSha256,
  })
  return created
}

async function queueVerification(input: {
  user: JwtPayload
  problemId: string
  programId: string
  versionId: string
  mode: 'compile' | 'preflight'
  requestId?: string
  fixtureSetId?: string
  fixtures?: Fixture[]
}) {
  const context = await requireProgramAction(input.user, input.problemId, 'program.verify')
  const numericProblemId = Number(input.problemId)
  const numericProgramId = Number(input.programId)
  const numericVersionId = Number(input.versionId)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"judge-program:" + String(numericProgramId)}, 0)) IS NULL AS locked`
    const program = await tx.problemJudgeProgram.findFirst({
      where: { id: numericProgramId, problemId: numericProblemId, status: 'active' },
    })
    const version = program
      ? await tx.problemJudgeProgramVersion.findFirst({
          where: { id: numericVersionId, programId: program.id, problemId: String(numericProblemId) },
        })
      : null
    if (!program || !version) throw new JudgeProgramError(404, 'PROGRAM_VERSION_NOT_FOUND', '评测程序版本不存在')
    if (!context.manager && String(version.createdBy) !== String(input.user.userId)) throw new JudgeProgramError(403, 'PROGRAM_OWNER_REQUIRED', '只能验证自己创建的程序版本')
    if (input.mode === 'compile' && !(version.lifecycleStatus === 'draft' && ['pending', 'failed'].includes(version.compileStatus))) {
      throw new JudgeProgramError(409, 'PROGRAM_VERSION_STATE_CONFLICT', '只有尚未成功编译的草稿版本可以编译')
    }
    if (input.mode === 'preflight' && version.lifecycleStatus !== 'compiled') {
      throw new JudgeProgramError(409, 'PROGRAM_VERSION_STATE_CONFLICT', '只有已编译版本可以执行协议预检')
    }
    if (await tx.problemJudgeProgramVerificationJob.count({ where: { versionId: version.id, status: { in: ['queued', 'running'] } } })) {
      throw new JudgeProgramError(409, 'PROGRAM_VERIFICATION_ACTIVE', '该版本已有验证任务正在执行')
    }
    const fixtureSet = input.fixtureSetId
      ? await tx.problemJudgeProgramFixtureSet.findFirst({
          where: { id: Number(input.fixtureSetId), programId: program.id, problemId: numericProblemId },
        })
      : input.fixtures
        ? await createFixtureSet(tx, {
            problemId: numericProblemId,
            programId: program.id,
            fixtures: input.fixtures,
            createdBy: String(input.user.userId),
          })
        : version.fixtureSetId
          ? await tx.problemJudgeProgramFixtureSet.findFirst({ where: { id: version.fixtureSetId, programId: program.id } })
          : null
    if (!fixtureSet) throw new JudgeProgramError(422, 'PROGRAM_FIXTURES_REQUIRED', '请先保存 Fixture Set')
    const fixtures = normalizeFixtures(fixtureSet.fixtures)
    if (input.mode === 'preflight') {
      if (!fixtures.length) throw new JudgeProgramError(422, 'PROGRAM_FIXTURES_REQUIRED', '至少提供一条 Fixture')
      if (program.kind === 'validator' && (!fixtures.some(item => item.expectedExitCode === 0) || !fixtures.some(item => item.expectedExitCode !== undefined && item.expectedExitCode !== 0))) {
        throw new JudgeProgramError(422, 'VALIDATOR_FIXTURES_INCOMPLETE', 'Validator 必须同时包含应通过与应拒绝 Fixture')
      }
      if (program.kind === 'classifier' && fixtures.some(item => !item.expectedSubtasks?.length)) {
        throw new JudgeProgramError(422, 'CLASSIFIER_FIXTURES_INCOMPLETE', 'Classifier Fixture 必须填写预期全部 Subtask')
      }
    }
    const evidence: VerificationEvidenceSnapshot = {
      schemaVersion: 1,
      fixtureSnapshot: { fixtureSetId: fixtureSet.id, revision: fixtureSet.revision, fixtureHash: fixtureSet.fixtureHash, fixtures },
      dependencySnapshot: input.mode === 'preflight'
        ? await captureVerificationDependencies(tx, numericProblemId, program.kind)
        : { validator: null, standard: null },
    }
    if (input.mode === 'preflight' && program.kind === 'standard') {
      const selection = await loadProgramProblemConfig(tx, numericProblemId)
      if (selection.config.type === 'interactive') {
        const snapshot = await snapshotInteractiveConfig(numericProblemId, selection)
        if (!snapshot) throw new JudgeProgramError(422, 'INTERACTOR_REQUIRED', '交互 STD 预检需要可读取的交互器文件或评测配置中的交互器源码')
        if (fixtures.some(fixture => !fixture.stdin.trim() || (fixture.expectedExitCode ?? 0) !== 0)) {
          throw new JudgeProgramError(422, 'INTERACTIVE_FIXTURE_INVALID', '交互预检需要提供供交互器读取的测试数据')
        }
        evidence.interactiveConfigSha256 = snapshot.sha256
      } else if (usesCustomChecker(selection.config)) {
        const snapshot = await snapshotCheckerConfig(numericProblemId, selection)
        if (!snapshot) throw new JudgeProgramError(422, 'STANDARD_CHECKER_REQUIRED', 'STD 预检需要可读取的 Checker 源码')
        evidence.checkerConfigSha256 = snapshot.sha256
      } else if (fixtures.some(fixture => fixture.expectedStdout === undefined)) {
        throw new JudgeProgramError(422, 'STANDARD_EXPECTED_OUTPUT_REQUIRED', 'STD 预检需要提供样例预期输出')
      }
    }
    const job = await tx.problemJudgeProgramVerificationJob.create({
      data: {
        problemId: numericProblemId,
        programId: program.id,
        versionId: version.id,
        fixtureSetId: fixtureSet.id,
        mode: input.mode,
        report: { verificationEvidence: evidence, executionAuthority: contributorExecutionAuthority(context, input.user) } as Prisma.InputJsonValue,
        createdBy: String(input.user.userId),
      },
    })
    if (context.problem.libraryScope === 'personal') {
      // Charge for the bounded compile/fixture batch, including failed checks.
      const credits = input.mode === 'compile' ? 1 : Math.max(1, fixtures.length)
      await reserveEvaluationCreditsInTransaction(tx, { userId: input.user.userId, manager: false, freeOnly: true,
        taskType: 'private_program_verification', taskId: String(job.id), credits, metadata: { problemId: numericProblemId } })
    }
    await tx.problemJudgeProgramVersion.update({
      where: { id: version.id },
      data: { fixtureSetId: fixtureSet.id, ...(input.mode === 'compile' ? { compileStatus: 'pending', compileMessage: null } : {}) },
    })
    await auditProgram(tx, {
      problemId: numericProblemId,
      programId: program.id,
      versionId: version.id,
      actorUserId: String(input.user.userId),
      action: input.mode + '_queued',
      metadata: { jobId: job.id, fixtureSetId: fixtureSet.id },
    })
    return job
  })
}

export async function compileJudgeProgramVersion(input: { user: JwtPayload; problemId: string; programId: string; versionId: string; requestId?: string }) {
  return queueVerification({ ...input, mode: 'compile' })
}

export async function preflightJudgeProgramVersion(input: { user: JwtPayload; problemId: string; programId: string; versionId: string; requestId?: string; fixtureSetId?: string; fixtures?: Fixture[] }) {
  return queueVerification({ ...input, mode: 'preflight' })
}

export async function createJudgeProgramFixtureSet(input: { user: JwtPayload; problemId: string; programId: string; fixtures: Fixture[] }) {
  await requireProgramOwner(input.user, input.problemId, Number(input.programId))
  return prisma.$transaction(async tx => {
    const program = await tx.problemJudgeProgram.findFirst({ where: { id: Number(input.programId), problemId: Number(input.problemId), status: 'active' } })
    if (!program) throw new JudgeProgramError(404, 'PROGRAM_NOT_FOUND', '评测程序不存在')
    return createFixtureSet(tx, { problemId: Number(input.problemId), programId: Number(input.programId), fixtures: input.fixtures, createdBy: String(input.user.userId) })
  })
}

export async function listJudgeProgramFixtureSets(user: JwtPayload, problemId: string, programId: string) {
  await requireProgramOwner(user, problemId, Number(programId))
  return prisma.problemJudgeProgramFixtureSet.findMany({ where: { problemId: Number(problemId), programId: Number(programId) }, orderBy: { revision: 'desc' } })
}

export async function getJudgeProgramVerification(user: JwtPayload, problemId: string, programId: string, versionId: string, requestId?: string) {
  const context = await requireProgramOwner(user, problemId, Number(programId))
  return prisma.problemJudgeProgramVerificationJob.findMany({ where: { problemId: Number(problemId), programId: Number(programId), versionId: Number(versionId), ...(requestId ? { id: Number(requestId) } : {}) }, orderBy: { createdAt: 'desc' }, take: 20 })
}

async function activeVersionForKind(tx: Prisma.TransactionClient, problemId: number, kind: string) {
  const program = await tx.problemJudgeProgram.findFirst({ where: { problemId, kind, status: 'active', currentVersionId: { not: null } }, orderBy: { updatedAt: 'desc' } })
  if (!program?.currentVersionId) return null
  return tx.problemJudgeProgramVersion.findFirst({ where: { id: Number(program.currentVersionId), programId: program.id, problemId: String(problemId), lifecycleStatus: 'active', compileStatus: 'passed' } })
}

export async function claimJudgeProgramVerificationJob(judgeId: string, session?: JudgeExecutionSession,
  scan: VerificationScan & VerificationPoll = {}) {
  const requiresHome = verificationHomeRequired(session)
  if ((verificationAdmissionRequired() || session) && (!session || session.judgeId !== judgeId || !session.languages.length)) return null
  return pollVerificationQueue(scan, inside => prisma.$transaction(tx => inside(async () => {
    // 每条查询也受限，避免单个慢查询耗尽整个交互事务。
    await tx.$queryRaw`SELECT set_config('statement_timeout', '3500ms', true)`
    const supportsInteractivePreflight = session?.capabilities?.includes(INTERACTIVE_STD_PREFLIGHT_CAPABILITY)
    const supportsFixtureChecker = session?.capabilities?.includes(STD_FIXTURE_CHECKER_CAPABILITY)
    // Do not claim exhausted historical jobs: the database caps attemptCount
    // at 10, while the atomic claim below increments it.
    for await (const row of executionQueueCandidates<{ id: number; queueId: number; queueTime: Date }>(tx, Prisma.sql`
      SELECT job.id, job.id AS "queueId", job."createdAt" AS "queueTime" FROM "ProblemJudgeProgramVerificationJob" job
      JOIN "ProblemJudgeProgramVersion" version ON version.id = job."versionId"
      ${verificationFilter(judgeId, session)}
    `, { time: Prisma.sql`job."createdAt"`, id: Prisma.sql`job.id`, lock: Prisma.sql`job`, window: scan })) {
      const job = await tx.problemJudgeProgramVerificationJob.findUnique({ where: { id: row.id }, include: { Program: true, Version: true } })
      if (!job || (job.mode === 'compile' ? job.Version.lifecycleStatus !== 'draft' : job.Version.lifecycleStatus !== 'compiled')) {
        if (job) await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: 'cancelled', errorCode: 'PROGRAM_VERSION_STATE_CONFLICT', errorMessage: '版本状态已变化', finishedAt: new Date() } })
        return null
      }
      const evidence = (job.report && typeof job.report === 'object' && !Array.isArray(job.report) ? (job.report as any).verificationEvidence : null) as VerificationEvidenceSnapshot | null
      if (!await canExecuteContributorJob(tx, Number(job.createdBy), job.problemId, 'program.verify', (job.report as any)?.executionAuthority)) {
        await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: 'cancelled',
          errorCode: 'CONTRIBUTOR_ACCESS_REVOKED', errorMessage: '程序贡献权限已失效，请重新获取授权后提交', finishedAt: new Date() } })
        return null
      }
      const fixtureSnapshot = evidence?.fixtureSnapshot
      if (!fixtureSnapshot || !evidence?.dependencySnapshot || !Array.isArray(fixtureSnapshot.fixtures)
        || !Object.prototype.hasOwnProperty.call(evidence.dependencySnapshot, 'validator')
        || !Object.prototype.hasOwnProperty.call(evidence.dependencySnapshot, 'standard')
        || fixtureSnapshot.fixtureSetId !== job.fixtureSetId || crypto.createHash('sha256').update(canonical(normalizeFixtures(fixtureSnapshot.fixtures))).digest('hex') !== fixtureSnapshot.fixtureHash) {
        await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: 'failed', errorCode: 'PROGRAM_VERIFICATION_EVIDENCE_INVALID', errorMessage: '验证证据快照缺失或已损坏', finishedAt: new Date() } })
        return null
      }
      const loadDependency = async (snapshot: VerificationVersionSnapshot | null) => {
        if (!snapshot) return null
        const version = await tx.problemJudgeProgramVersion.findFirst({ where: { id: snapshot.versionId, programId: snapshot.programId, problemId: String(job.problemId) }, include: { Program: true } })
        if (!version || version.Program.kind !== snapshot.kind || version.sourceSha256 !== snapshot.sourceSha256
          || version.language !== snapshot.language || version.protocol !== snapshot.protocol) return null
        return version
      }
      const validator = await loadDependency(evidence.dependencySnapshot.validator)
      const standard = await loadDependency(evidence.dependencySnapshot.standard)
      if ((evidence.dependencySnapshot.validator && !validator) || (evidence.dependencySnapshot.standard && !standard)) {
        await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: 'failed', errorCode: 'PROGRAM_VERIFICATION_EVIDENCE_INVALID', errorMessage: '验证依赖版本已不存在或哈希不匹配', finishedAt: new Date() } })
        return null
      }
      // 编译无需加载题目的正式测试数据、校验器或交互配置。
      // A standalone validator checks captured inputs with fixed sandbox limits.
      // Unrelated submission YAML (including legacy Nonems/NoneMB) is not executed.
      const standaloneValidator = job.mode === 'preflight' && job.Program.kind === 'validator' && !standard
      const selection = job.mode === 'compile' || standaloneValidator
        ? { config: (standaloneValidator ? { time: '2000ms', memory: '256MB' } : {}) as ProblemConfig, slot: undefined }
        : await loadProgramProblemConfig(tx, job.problemId)
      let problemConfig = selection.config
      if (job.mode === 'preflight' && job.Program.kind === 'standard') {
        const interactive = problemConfig?.type === 'interactive'
        const expected = evidence.interactiveConfigSha256
        if (interactive || expected) {
          const snapshot = await snapshotInteractiveConfig(job.problemId, selection)
          if (!expected || !snapshot || snapshot.sha256 !== expected) {
            await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: {
              status: 'failed', errorCode: 'INTERACTIVE_PREFLIGHT_CONFIG_CHANGED', errorMessage: '交互预检配置已变化，请重新提交预检', finishedAt: new Date(),
            } })
            continue
          }
          if (!supportsInteractivePreflight) continue
          problemConfig = snapshot.config
        } else if (usesCustomChecker(problemConfig) || evidence.checkerConfigSha256) {
          const snapshot = await snapshotCheckerConfig(job.problemId, selection)
          if (!snapshot || snapshot.sha256 !== evidence.checkerConfigSha256) {
            await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: {
              status: 'failed', errorCode: 'STANDARD_PREFLIGHT_CHECKER_CHANGED', errorMessage: 'STD 预检的 Checker 或配置已变化，请重新提交预检', finishedAt: new Date(),
            } })
            continue
          }
          if (!supportsFixtureChecker) continue
          problemConfig = snapshot.config
        }
      } else if (job.mode === 'preflight' && standard && usesCustomChecker(problemConfig)) {
        const snapshot = await snapshotCheckerConfig(job.problemId, selection)
        if (!snapshot) {
          await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: {
            status: 'failed', errorCode: 'STANDARD_CHECKER_REQUIRED', errorMessage: '联调缺少可用的 Checker 源码', finishedAt: new Date(),
          } })
          continue
        }
        problemConfig = snapshot.config
      }
      const admission = {
        problemId: String(job.problemId), judgeId, session, config: problemConfig,
        languages: [job.Version.language, ...[validator?.language, standard?.language].filter((language): language is string => Boolean(language))],
      }
      const home = requiresHome ? await captureExecutionHome(tx, { ...admission, requireHome: true }) : undefined
      const binding = requiresHome ? undefined : await captureFixtureSession(tx, admission)
      if (home === null || binding === null) continue
      const fencingToken = crypto.randomUUID()
      const changed = await tx.problemJudgeProgramVerificationJob.updateMany({
        where: { id: job.id, status: 'queued' },
        data: { status: 'running', homeIdentity: binding ?? executionHomeJson(home), executionDeadlineAt: null, judgeId, fencingToken, leaseExpiresAt: new Date(Date.now() + 10 * 60_000), startedAt: new Date(), attemptCount: { increment: 1 } },
      })
      if (!changed.count) return null
      return {
        home,
        taskType: 'judge_program_verification' as const,
        jobId: String(job.id), problemId: String(job.problemId), programId: String(job.programId), versionId: String(job.versionId), fixtureSetId: String(job.fixtureSetId), fencingToken,
        mode: job.mode as 'compile' | 'preflight', kind: job.Program.kind as JudgeProgramKind, language: job.Version.language as LocalJudgeLanguage, protocol: job.Version.protocol,
        source: job.Version.source, fixtures: fixtureSnapshot.fixtures,
        knownSubtaskIds: (problemConfig?.subtasks || []).map((item: any, index: number) => Number(item.id || index + 1)), problemConfig,
        standardFileIo: job.Program.kind === 'standard' ? standardProgramFileIo(job.Version.protocolConfig) : undefined,
        integration: { validator: validator ? { language: validator.language, source: validator.source } : undefined, standard: standard ? { language: standard.language as LocalJudgeLanguage, source: standard.source, fileIo: standardProgramFileIo(standard.protocolConfig) } : undefined },
      }
    }
    return null
  }), { timeout: 8_000 }))
}

export async function finalizeJudgeProgramVerificationJob(judgeId: string, payload: any, session?: JudgeExecutionSession) {
  return prisma.$transaction(async tx => {
    const job = await tx.problemJudgeProgramVerificationJob.findFirst({ where: { id: Number(payload?.jobId), judgeId, fencingToken: String(payload?.fencingToken || ''), status: 'running' }, include: { Version: true, Program: true } })
    if (!job || !await verificationResultOwned(tx, {
      problemId: String(job.problemId), judgeId, storedHome: job.homeIdentity, executionDeadlineAt: job.executionDeadlineAt, executionLeaseUntil: job.leaseExpiresAt, resultHome: payload?.home, session,
    })) return { stale: true }
    const authority=(job.report as {executionAuthority?:{transferId?:string}}|null)?.executionAuthority
    if (authority?.transferId && !await canExecuteContributorJob(tx,Number(job.createdBy),job.problemId,'program.verify',authority)) {
      await tx.problemJudgeProgramVerificationJob.update({where:{id:job.id},data:{status:'cancelled',errorCode:'PROGRAM_AUTHORITY_REVOKED',finishedAt:new Date(),leaseExpiresAt:null}})
      return {stale:true}
    }
    const outcome = String(payload?.outcome || 'infrastructure_error')
    if (outcome === 'infrastructure_error' && job.attemptCount < 3) {
      await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: 'queued', judgeId: null, fencingToken: null, leaseExpiresAt: null, startedAt: null, errorCode: String(payload?.code || 'PROGRAM_INFRA_ERROR'), errorMessage: String(payload?.message || '').slice(0, 4000) } })
      return { stale: false, requeued: true }
    }
    const success = outcome === 'success'
    const evidence = job.report && typeof job.report === 'object' && !Array.isArray(job.report) ? (job.report as any).verificationEvidence : undefined
    const report = payload?.report && typeof payload.report === 'object' ? { ...payload.report, ...(evidence ? { verificationEvidence: evidence } : {}) } : evidence ? { verificationEvidence: evidence } : undefined
    await tx.problemJudgeProgramVerificationJob.update({ where: { id: job.id }, data: { status: success ? 'completed' : 'failed', report: report as Prisma.InputJsonValue | undefined, errorCode: success ? null : String(payload?.code || 'PROGRAM_VERIFICATION_FAILED'), errorMessage: success ? null : String(payload?.message || '').slice(0, 4000), leaseExpiresAt: null, finishedAt: new Date() } })
    if (outcome === 'infrastructure_error') {
      // Exhausting infrastructure retries fails this verification job, not
      // the immutable source version. Keep the version retryable: a compile
      // job remains a draft/pending version and a preflight job remains in
      // the already compiled state.
      if (job.mode === 'compile') {
        await tx.problemJudgeProgramVersion.update({ where: { id: job.versionId }, data: { compileStatus: 'pending', compileMessage: String(payload?.safeMessage || '评测基础设施暂时不可用').slice(0, 4000), lifecycleStatus: 'draft' } })
      }
    } else if (job.mode === 'compile') {
      await tx.problemJudgeProgramVersion.update({ where: { id: job.versionId }, data: { compileStatus: success ? 'passed' : 'failed', compileMessage: success ? null : String(payload?.message || '').slice(0, 4000), lifecycleStatus: success ? 'compiled' : 'draft', runtimeMetadata: { ...(job.Version.runtimeMetadata as any || {}), verifiedByJudge: judgeId } } })
    } else if (success) {
      await tx.problemJudgeProgramVersion.update({ where: { id: job.versionId }, data: { lifecycleStatus: 'verified', preflightReport: report || {}, verifiedAt: new Date() } })
    } else {
      await tx.problemJudgeProgramVersion.update({ where: { id: job.versionId }, data: { preflightReport: report || {} } })
    }
    await auditProgram(tx, { problemId: job.problemId, programId: job.programId, versionId: job.versionId, actorUserId: job.createdBy, action: success ? `${job.mode}_succeeded` : `${job.mode}_failed`, metadata: { jobId: job.id, code: payload?.code, outcome } })
    return { stale: false, requeued: false }
  })
}

export async function recoverJudgeProgramVerificationJobs(judgeId: string, session?: JudgeExecutionSession) {
  return prisma.$transaction(tx => recoverVerificationTasks(tx, { kind: 'session', judgeId, sessionWhere: executionSessionWhere(session, Boolean(session?.connectionId)) }))
}

export async function sweepJudgeProgramVerificationJobs(expiredBefore?: Date) {
  return prisma.$transaction(tx => recoverVerificationTasks(tx, { kind: 'sweep', expiredBefore }))
}

export async function updateJudgeProgram(input: { user: JwtPayload; problemId: string; programId: string; currentVersionId?: string; name?: string; status?: string; expectedRevision?: number }) {
  // The problem editor is the sole authority for enabling a judge program.
  // Activation does not require a separate review or approval workflow.
  const context = { problem: await requireProgramProblem(input.user, input.problemId) }
  const numericProblemId = Number(input.problemId)
  const numericProgramId = Number(input.programId)
  const numericVersionId = input.currentVersionId ? Number(input.currentVersionId) : null
  const program = await prisma.problemJudgeProgram.findFirst({ where: { id: numericProgramId, problemId: numericProblemId } })
  if (!program) throw new JudgeProgramError(404, 'PROGRAM_NOT_FOUND', '评测程序不存在')
  const selected = numericVersionId ? await prisma.problemJudgeProgramVersion.findFirst({ where: { id: numericVersionId, programId: program.id } }) : null
  if (input.currentVersionId && !selected) throw new JudgeProgramError(400, 'PROGRAM_VERSION_INVALID', '程序版本不属于当前程序')
  if (selected && selected.lifecycleStatus !== 'verified' && !(selected.lifecycleStatus === 'active' && program.currentVersionId === String(selected.id))) throw new JudgeProgramError(409, 'PROGRAM_VERSION_STATE_CONFLICT', '只有已完成协议预检的版本可以激活')
  const activationPolicy = programActivationPolicy(input.user, program.kind, context.problem)
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-standard-governance:${numericProblemId}`}, 0)) IS NULL AS locked`
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-program:${program.id}`}, 0)) IS NULL AS locked`
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${numericProblemId} FOR UPDATE`
    const currentProblem = await tx.problem.findUnique({ where: { id: numericProblemId } })
    if (!currentProblem || (!canModifyProblem(input.user, currentProblem) && !await canManageTransferAssets(input.user,currentProblem,tx))
      || programActivationPolicy(input.user, program.kind, currentProblem) !== activationPolicy) {
      throw new JudgeProgramError(409, 'PROGRAM_AUTHORITY_CHANGED', '题目权限已变化，请刷新后重试')
    }
    if (input.expectedRevision !== undefined) {
      const config = await tx.problemHackConfig.findUnique({ where: { problemId: numericProblemId }, select: { revision: true } })
      if (!config || config.revision !== input.expectedRevision) throw new JudgeProgramError(409, 'JUDGE_ASSET_REVISION_CONFLICT', '评测程序配置已被修改，请刷新后重试')
    }
    if (selected) {
      const fresh = await tx.problemJudgeProgramVersion.findFirst({ where: { id: selected.id, programId: program.id }, include: { Program: true } })
      if (!fresh || fresh.Program.status !== 'active' || fresh.compileStatus !== 'passed'
        || !['verified', 'active'].includes(fresh.lifecycleStatus) || fresh.sourceSha256 !== selected.sourceSha256) {
        throw new JudgeProgramError(409, 'PROGRAM_VERSION_STATE_CONFLICT', '程序版本状态已变化，请刷新后重试')
      }
      const verification = (fresh.preflightReport as { verificationEvidence?: VerificationEvidenceSnapshot } | null)?.verificationEvidence
      let interactiveStandard = false
      if (program.kind === 'standard') {
        const selection = await loadProgramProblemConfig(tx, numericProblemId)
        interactiveStandard = selection.config.type === 'interactive'
        const expected = verification?.interactiveConfigSha256
        if (interactiveStandard || expected) {
          const snapshot = await snapshotInteractiveConfig(numericProblemId, selection)
          if (!expected || !snapshot || snapshot.sha256 !== expected) {
            throw new JudgeProgramError(409, 'INTERACTIVE_PREFLIGHT_CONFIG_CHANGED', '交互预检配置已变化，请新建版本并使用当前配置预检')
          }
        } else if (usesCustomChecker(selection.config) || verification?.checkerConfigSha256) {
          const snapshot = await snapshotCheckerConfig(numericProblemId, selection)
          if (!snapshot || snapshot.sha256 !== verification?.checkerConfigSha256)
            throw new JudgeProgramError(409, 'STANDARD_PREFLIGHT_CHECKER_CHANGED', 'STD 预检的 Checker 或配置已变化，请新建版本并重新预检')
        }
      }
      // A problem has one primary Standard / Validator / Classifier. Older
      // rows may still contain another active pointer, so clear it in the
      // same transaction before selecting the new primary. The partial
      // unique index is the database backstop for concurrent writers.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-primary:${numericProblemId}:${program.kind}`}, 0)) IS NULL AS locked`
      const replaced = ['standard', 'validator', 'classifier'].includes(program.kind) ? await tx.problemJudgeProgram.updateMany({
        where: {
          problemId: numericProblemId,
          kind: program.kind,
          status: 'active',
          currentVersionId: { not: null },
          id: { not: program.id },
        },
        data: { currentVersionId: null },
      }) : { count: 0 }
      await tx.problemJudgeProgramVersion.updateMany({ where: { programId: program.id, lifecycleStatus: 'active', id: { not: selected.id } }, data: { lifecycleStatus: 'retired' } })
      await tx.problemJudgeProgramVersion.update({ where: { id: selected.id }, data: { lifecycleStatus: 'active', activatedAt: new Date() } })
      const sourceField = program.kind === 'standard' ? { standardProgramVersionId: String(selected.id), standardSource: selected.source, standardLanguage: selected.language }
        : program.kind === 'validator' ? { validatorProgramVersionId: String(selected.id), validatorSource: selected.source, validatorLanguage: selected.language }
          : program.kind === 'classifier' ? { classifierProgramVersionId: String(selected.id), classifierSource: selected.source, classifierLanguage: selected.language } : {}
      if (program.kind !== 'generator' && !interactiveStandard) {
        const currentHackConfig = await tx.problemHackConfig.findUnique({ where: { problemId: numericProblemId } })
        if (currentHackConfig) {
          await tx.problemHackConfig.update({ where: { id: currentHackConfig.id }, data: { ...sourceField, revision: { increment: 1 }, updatedBy: String(input.user.userId) } })
        } else {
          const problemForConfig = await tx.problem.findUnique({ where: { id: numericProblemId }, select: { judgeConfig: true } })
          const mode = resolveJudgeMode(parseJudgeConfig(problemForConfig?.judgeConfig || null))
          await tx.problemHackConfig.create({
            data: {
              id: crypto.randomUUID(), problemId: numericProblemId, enabled: false, mode,
              standardSource: program.kind === 'standard' ? selected.source : '',
              standardLanguage: program.kind === 'standard' ? selected.language : 'cpp17',
              validatorSource: program.kind === 'validator' ? selected.source : '',
              validatorLanguage: program.kind === 'validator' ? selected.language : 'cpp17',
              classifierSource: program.kind === 'classifier' ? selected.source : '',
              classifierLanguage: program.kind === 'classifier' ? selected.language : 'cpp17',
              ...(program.kind === 'standard' ? { standardProgramVersionId: String(selected.id) } : {}),
              ...(program.kind === 'validator' ? { validatorProgramVersionId: String(selected.id) } : {}),
              ...(program.kind === 'classifier' ? { classifierProgramVersionId: String(selected.id) } : {}),
              revision: 1, updatedBy: String(input.user.userId),
            },
          })
        }
      }
      if (replaced.count) {
        await auditProgram(tx, {
          problemId: numericProblemId,
          programId: program.id,
          versionId: selected.id,
          actorUserId: String(input.user.userId),
          action: 'primary_program_replaced',
          metadata: { kind: program.kind, replacedCount: replaced.count },
        })
      }
    }
    const result = await tx.problemJudgeProgram.update({ where: { id: program.id }, data: { ...(selected ? { currentVersionId: String(selected.id), language: selected.language } : {}), ...(input.name?.trim() ? { name: input.name.trim() } : {}), ...(input.status === 'archived' ? { status: 'archived' } : {}) } })
    await auditProgram(tx, { problemId: numericProblemId, programId: program.id, versionId: selected?.id, actorUserId: String(input.user.userId), action: selected ? 'version_activated' : input.status === 'archived' ? 'program_retired' : 'program_updated', metadata: selected ? { previousVersionId: program.currentVersionId, activationPolicy } : undefined })
    if (selected && currentProblem.libraryScope !== 'personal') {
      await recordActivatedProgramContribution(tx, { versionId: selected.id, programId: program.id, problemId: numericProblemId, activatedAt: new Date() })
    }
    return result
  })
  if (selected) logger.audit('judge_program_version_activated', { userId: String(input.user.userId), role: input.user.accountRole, problemId: input.problemId, programId: program.id, versionId: selected.id, kind: program.kind })
  if (selected || input.status === 'archived') {
    await invalidateProblemDataStatusProjection(Number(input.problemId), undefined, 'JUDGE_PROGRAM_CHANGED').catch(() => undefined)
  }
  if (program.kind === 'classifier' || program.kind === 'validator' || program.kind === 'standard') {
    await refreshAdmittedCandidateStages(input.problemId)
    await queueAwaitingCandidateEvaluations(Number(input.problemId))
    if (selected || input.status === 'archived') {
      await import('./problem.quality.service').then(({ enqueueLatestQualityAfterEvidenceChange }) =>
        enqueueLatestQualityAfterEvidenceChange(Number(input.problemId), input.user.userId),
      ).catch(error => logger.warn('quality_evaluation_program_change_enqueue_skipped', {
        userId: String(input.user.userId),
        problemId: input.problemId,
        programId: program.id,
        error: (error as Error).message,
      }))
    }
  }
  return updated
}
