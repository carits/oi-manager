import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { ProblemDifficultyInputSchema, ProblemDifficultyLevels } from '@oi-manager/contracts'
import { normalizeOjPlatformKey, type JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, canViewProblem } from './problem.authorization'
import { requireProblemCapability, ProblemContributorAccessError } from './problem-contributor-access'
import { settleFirstDifficultyConfirmation } from '../contribution/application/data-contribution-v2.service'
import { refreshDataProductPricingForProblem } from '../data-market/data-market-pricing'

export const difficultyStandardVersion = '1.0'
const minimumCalibratedProblems = 50
const definitionSchema = z.array(z.object({ code: z.enum(['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D14']), name: z.string().min(1), definition: z.string().min(1), boundary: z.string().min(1) })).length(15).refine(items => new Set(items.map(item => item.code)).size === 15)
export function difficultyDefinitionSnapshot(value: unknown) { return definitionSchema.parse(value) }
export class ProblemDifficultyError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}
function fail(status: number, code: string, message: string): never { throw new ProblemDifficultyError(status, code, message) }
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type ProblemBasis = { id: number; difficulty: string | null; difficultyStatus: string; difficultyRevision: number; difficultyLegacy: string | null; difficultyExternalRatings: Prisma.JsonValue | null; description: string | null; solutionMarkdown: string | null; title: string; timeLimit: number | null; memoryLimit: number | null; judgeConfig: string | null;
  statementType?: string; statementPdfUrl?: string | null; solutionType?: string; solutionPdfUrl?: string | null;
  ProblemStatement?: Array<{ type: string; format: string; language: string | null; content: string | null; fileUrl: string | null; isVisible: boolean }>
}
const basisInclude = { ProblemStatement: { where: { isVisible: true } } } as const
export function difficultyBasisHash(problem: ProblemBasis) {
  // 官方版本按内容排序，不把抓取产生的记录编号或顺序当作解题依据。
  const statements = (problem.ProblemStatement ?? []).filter(item => item.isVisible)
    .map(item => [item.type, item.format, item.language, item.content, item.fileUrl])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right), 'en'))
  return digest([problem.id, problem.title, problem.description, problem.solutionMarkdown, problem.timeLimit, problem.memoryLimit, problem.judgeConfig,
    problem.statementType ?? null, problem.statementPdfUrl ?? null, problem.solutionType ?? null, problem.solutionPdfUrl ?? null, statements])
}
function validLevel(value: string | null) { return ProblemDifficultyLevels.some(item => item.code === value) }
function snapshot(problem: ProblemBasis) {
  return { difficulty: problem.difficulty, status: problem.difficultyStatus, revision: problem.difficultyRevision, basisHash: difficultyBasisHash(problem) }
}
export function externalRatingSummary(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value).flatMap(([key, item]) => {
    const platform = normalizeOjPlatformKey(key)
    const raw = item && typeof item === 'object' && !Array.isArray(item) ? item.value : item
    if (!platform || platform === 'carits' || !['string', 'number'].includes(typeof raw)) return []
    const text = String(raw).trim()
    return text && text.length <= 80 && !/[\u0000-\u001f]/.test(text) ? [{ platform, value: text }] : []
  })
}
function publicState(problem: ProblemBasis, canEvaluate: boolean, canSuggest: boolean) {
  return { difficulty: problem.difficultyStatus === 'CONFIRMED' && validLevel(problem.difficulty) ? problem.difficulty : null,
    externalRatingSummary: externalRatingSummary(problem.difficultyExternalRatings),
    status: problem.difficultyStatus, revision: problem.difficultyRevision, basisHash: difficultyBasisHash(problem), canEvaluate, canSuggest,
    ...(canEvaluate ? { legacyValue: problem.difficultyLegacy ?? (!validLevel(problem.difficulty) ? problem.difficulty : null), externalRatings: problem.difficultyExternalRatings } : {}),
  }
}
async function access(user: JwtPayload, problemId: number, client: Pick<Prisma.TransactionClient, 'problem'> = prisma) {
  const problem = await client.problem.findUnique({ where: { id: problemId }, include: basisInclude })
  if (!problem || !canViewProblem(user, problem)) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const canEvaluate = canModifyProblem(user, problem)
  let canSuggest = canEvaluate
  if (!canSuggest && problem.status === 'published') {
    try { await requireProblemCapability(user, String(problemId), 'tag.propose'); canSuggest = true }
    catch (error) { if (!(error instanceof ProblemContributorAccessError)) throw error }
  }
  return { problem, canEvaluate, canSuggest }
}
export async function readProblemDifficulty(user: JwtPayload, problemId: number) {
  const context = await access(user, problemId)
  return publicState(context.problem, context.canEvaluate, context.canSuggest)
}
export async function listDifficultyEvaluations(user: JwtPayload, problemId: number) {
  const context = await access(user, problemId)
  if (!context.canSuggest) fail(403, 'DIFFICULTY_HISTORY_FORBIDDEN', '无权查看难度评价历史')
  const rows = await prisma.problemDifficultyEvaluation.findMany({ where: { problemId, ...(!context.canEvaluate ? { actorUserId: user.userId } : {}) }, orderBy: { id: 'desc' } })
  const independentlyAssessed = rows.some(row => row.action === 'CALIBRATE' && row.actorUserId === user.userId && (row.beforeSnapshot as { basisHash?: string }).basisHash === difficultyBasisHash(context.problem))
  return { items: rows.filter(row => row.action !== 'CALIBRATE' || row.actorUserId === user.userId || independentlyAssessed).map(row => ({
    id: row.id, action: row.action, level: row.level, status: row.status, method: row.method, reason: row.reason,
    evidence: row.evidence, beforeSnapshot: row.beforeSnapshot, afterSnapshot: row.afterSnapshot, standardVersion: row.standardVersion,
    createdAt: row.createdAt, actor: { username: row.actorUsername },
  })) }
}
export async function evaluateProblemDifficulty(user: JwtPayload, problemId: number, raw: unknown) {
  const input = ProblemDifficultyInputSchema.parse(raw)
  // 权限和题目内容在锁内重查；编辑基准不能被后台刷新替换。
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
    const context = await access(user, problemId, tx)
    if (!context.canSuggest || (input.action !== 'SUGGEST' && !context.canEvaluate)) fail(403, 'DIFFICULTY_EVALUATOR_REQUIRED', '没有本题难度评定权限')
    const problem = await tx.problem.findUniqueOrThrow({ where: { id: problemId }, include: basisInclude })
    const requestHash = digest([problemId, user.userId, input])
    const previous = await tx.problemDifficultyEvaluation.findUnique({ where: { idempotencyKey: input.idempotencyKey } })
    if (previous) {
      if (previous.requestHash !== requestHash || previous.actorUserId !== user.userId || previous.problemId !== problemId) fail(409, 'DIFFICULTY_IDEMPOTENCY_CONFLICT', '请求编号已用于其他评定，请核对原记录')
      return publicState(problem, context.canEvaluate, context.canSuggest)
    }
    if (problem.difficultyRevision !== input.expectedRevision || difficultyBasisHash(problem) !== input.expectedBasisHash) fail(409, 'DIFFICULTY_REVISION_CONFLICT', '题目或难度已更新，请保留当前输入并重新核对')
    const actor = await tx.user.findUniqueOrThrow({ where: { id: user.userId }, select: { username: true, status: true } })
    if (actor.status !== 'active') fail(403, 'DIFFICULTY_ACCOUNT_INACTIVE', '账号当前不可评定')
    let difficulty = problem.difficulty
    let status = problem.difficultyStatus
    if (input.action === 'CONFIRM') { difficulty = input.level; status = 'CONFIRMED' }
    else if (input.action === 'REVIEW_REQUIRED') status = 'REVIEW_REQUIRED'
    else if (input.action === 'SUGGEST' && !['CONFIRMED', 'REVIEW_REQUIRED'].includes(status)) status = 'SUGGESTED'
    const updated = input.action === 'CALIBRATE' ? problem : await tx.problem.update({ where: { id: problemId }, data: {
      difficulty, difficultyStatus: status, difficultyRevision: { increment: 1 },
      ...(!problem.difficultyLegacy && problem.difficulty && !validLevel(problem.difficulty) ? { difficultyLegacy: problem.difficulty } : {}),
    }, include: basisInclude })
    const evaluation = await tx.problemDifficultyEvaluation.create({ data: {
      problemId, actorUserId: user.userId, actorUsername: actor.username, action: input.action, level: input.level,
      status: input.action === 'SUGGEST' || input.action === 'CALIBRATE' ? 'SUGGESTED' : status,
      method: input.method, standardVersion: difficultyStandardVersion, reason: input.reason, evidence: input.evidence,
      beforeSnapshot: snapshot(problem), afterSnapshot: snapshot(updated), requestHash, idempotencyKey: input.idempotencyKey,
    } })
    // The first real confirmation freezes the multiplier used for V2 data
    // compensation. Later review/reconfirmation does not rewrite that anchor.
    if (input.action === 'CONFIRM' && input.level) {
      if (problem.difficultyStatus !== 'CONFIRMED' && input.level) {
        if (evaluation?.id) await settleFirstDifficultyConfirmation(tx, { problemId, evaluationId: evaluation.id, level: input.level })
      }
      if (problem.difficultyStatus !== 'CONFIRMED' || problem.difficulty !== input.level) {
        const dataProduct = (tx as unknown as { dataProduct?: unknown }).dataProduct
        if (dataProduct) await refreshDataProductPricingForProblem(tx, problemId, input.level, updated.difficultyRevision)
      }
    }
    return publicState(updated, context.canEvaluate, context.canSuggest)
  })
}
async function calibrationSummary(client: Pick<Prisma.TransactionClient, 'problemDifficultyEvaluation'> = prisma) {
  const rows = await client.problemDifficultyEvaluation.findMany({ where: { action: 'CALIBRATE', method: 'MANUAL', standardVersion: difficultyStandardVersion, Problem: { status: 'published', libraryScope: 'platform' } },
    include: { Problem: { include: basisInclude } }, orderBy: { id: 'desc' } })
  const grouped = new Map<number, typeof rows>()
  for (const row of rows) {
    if ((row.beforeSnapshot as { basisHash?: string }).basisHash !== difficultyBasisHash(row.Problem)) continue
    const entries = grouped.get(row.problemId) || []
    if (!entries.some(item => item.actorUserId === row.actorUserId)) entries.push(row)
    grouped.set(row.problemId, entries)
  }
  let completed = 0, disputed = 0
  const completedIds = new Set<number>()
  for (const [id, entries] of grouped) {
    if (entries.length < 2) continue
    if (new Set(entries.map(item => item.level)).size !== 1) { disputed++; continue }
    if (entries[0].Problem.difficultyStatus !== 'CONFIRMED' || entries[0].Problem.difficulty !== entries[0].level) continue
    completed++; completedIds.add(id)
  }
  return { completed, disputed, completedIds }
}
export async function readDifficultyStandard() {
  const standard = await prisma.problemDifficultyStandard.findUnique({ where: { version: difficultyStandardVersion } })
  const progress = await calibrationSummary()
  return { version: difficultyStandardVersion, status: standard?.status || 'DRAFT', levels: standard ? difficultyDefinitionSnapshot(standard.definitionSnapshot) : [...ProblemDifficultyLevels], calibration: { required: minimumCalibratedProblems, completed: progress.completed, disputed: progress.disputed } }
}
export async function publishDifficultyStandard(user: JwtPayload, input: { reason: string; examples: Array<{ level: string; positiveProblemId: number; counterProblemId: number; explanation: string }> }) {
  if (!['platform_admin', 'super_admin'].includes(user.accountRole)) fail(403, 'DIFFICULTY_STANDARD_MANAGER_REQUIRED', '仅平台管理员可以发布难度标准')
  return prisma.$transaction(async tx => {
    // 所有正式评定也锁题目，发布期间冻结证据，防止核验与发布之间发生变化。
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE "libraryScope" = 'platform' AND status = 'published' ORDER BY id FOR UPDATE`
    const progress = await calibrationSummary(tx)
    if (progress.completed < minimumCalibratedProblems || progress.disputed > 0) fail(409, 'DIFFICULTY_CALIBRATION_INCOMPLETE', '需完成至少50题双人独立校准并解决分歧，不能提前发布标准')
    if (new Set(input.examples.map(item => item.level)).size !== 15) fail(422, 'DIFFICULTY_EXAMPLES_INCOMPLETE', '每一级都需要正例、反例和判定说明')
    for (const example of input.examples) {
      const positive = await tx.problem.findUnique({ where: { id: example.positiveProblemId } })
      const counter = await tx.problem.findUnique({ where: { id: example.counterProblemId } })
      if (!positive || !counter || !progress.completedIds.has(positive.id) || !progress.completedIds.has(counter.id) || positive.difficulty !== example.level || counter.difficulty === example.level || positive.id === counter.id) fail(422, 'DIFFICULTY_EXAMPLE_INVALID', '正反例必须来自已校准且等级符合要求的公开平台题')
    }
    const existing = await tx.problemDifficultyStandard.findUnique({ where: { version: difficultyStandardVersion } })
    if (existing?.status === 'PUBLISHED') return readDifficultyStandard()
    await tx.problemDifficultyStandard.upsert({ where: { version: difficultyStandardVersion }, create: {
      version: difficultyStandardVersion, status: 'PUBLISHED', definitionSnapshot: [...ProblemDifficultyLevels], publishedAt: new Date(), publishedBy: user.userId,
      publicationEvidence: { reason: input.reason, examples: input.examples, calibratedProblemIds: [...progress.completedIds] },
    }, update: { status: 'PUBLISHED', publishedAt: new Date(), publishedBy: user.userId,
      publicationEvidence: { reason: input.reason, examples: input.examples, calibratedProblemIds: [...progress.completedIds] } } })
    return { ...(await readDifficultyStandard()), status: 'PUBLISHED' }
  }, { timeout: 30000 })
}
