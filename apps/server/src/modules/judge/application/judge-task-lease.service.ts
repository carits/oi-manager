import { ownsClaim } from './judge-session.service'
import { Prisma } from '@prisma/client'
import type { JudgeTaskProgress, JudgeExecutionTaskType, JudgeHomeTaskReference } from '@carits/oi-manager-judge-protocol'
import { executionResultOwned, verificationResultOwned, type JudgeExecutionSession } from './judge-home-execution.service'
import { recordDatasetExecutionClaim } from './judge-task-pin-recovery.service'

const LEASE_MS = 120_000
const MAX_WALL_MS = 24 * 60 * 60_000
const lanes = {
  submission: { table: 'JudgeAttempt', state: 'state', active: 'RUNNING', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseUntil', home: 'homeIdentity' },
  hack: { table: 'ProblemHackAttempt', state: 'status', active: 'judging', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseExpiresAt', home: 'homeIdentity' },
  data_generation: { table: 'ProblemDataGenerationJob', state: 'status', active: 'running', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseExpiresAt', home: 'homeIdentity' },
  candidate_evaluation: { table: 'CandidateEvaluationRun', state: 'status', active: 'running', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseExpiresAt', home: 'homeIdentity' },
  judge_program_verification: { table: 'ProblemJudgeProgramVerificationJob', state: 'status', active: 'running', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseExpiresAt', home: 'homeIdentity' },
  quality_evaluation_verification: { table: 'QualityEvaluationJob', state: 'verificationStatus', active: 'running', judge: 'verificationJudgeId', fence: 'verificationFencingToken', lease: 'verificationLeaseExpiresAt', home: 'verificationHomeIdentity' },
} as const
function taskLane(task: ExecutionTask) {
  return task.taskType === 'quality_evaluation_verification' && task.taskId.startsWith('platform-data:')
    ? { table: 'ProblemSemanticVerification', state: 'status', active: 'running', judge: 'judgeId', fence: 'fencingToken', lease: 'leaseExpiresAt', home: 'homeIdentity' }
    : lanes[task.taskType]
}
const column = (name: string) => Prisma.raw('"'+name+'"')
export interface ExecutionTask {
  taskType: JudgeExecutionTaskType
  taskId: string
  judgeAttemptId?: string
  fencingToken: string
  home?: JudgeHomeTaskReference
  dataset?: { slot?: string | null; manifestHash?: string | null }
}
interface OwnedRow { problemId: string; homeIdentity: unknown; deadline: Date | null; lease: Date | null }
const count = (value: unknown) => Array.isArray(value) ? value.length : 0
function timeMs(value: unknown) {
  const match = String(value ?? '1s').match(/^(\d+(?:\.\d+)?)\s*(ms|s)?$/i)
  return match ? Math.max(1, Number(match[1]) * (match[2]?.toLowerCase() === 'ms' ? 1 : 1000)) : 1000
}

// 预算包含编译、各测试点墙钟上限和平台开销；排队/同步等待尚未取得执行租约。
export function executionWallBudget(task: Record<string, any>) {
  const config = task.problemConfig || task.config || {}
  const cases = [...(config.cases || []), ...(config.subtasks || []).flatMap((s: any) => [...(s.cases || []), ...(s.groups || []).flatMap((g: any) => g.cases || [])])]
  const caseWall = (entry: any) => Math.max(timeMs(entry.time || config.time) * 3, timeMs(entry.time || config.time) + 2000) + 2000
  const largest = cases.reduce((maximum: number, c: any) => Math.max(maximum, caseWall(c)), caseWall({}))
  let compilations = 4, runtime = cases.reduce((total: number, c: any) => total + caseWall(c), 0)
  if (task.taskType === 'hack') runtime = runtime * 2 + largest * 4
  else if (task.taskType === 'data_generation' || task.taskType === 'quality_evaluation_verification') {
    compilations += (task.hackVerification ? 4 : 0)
    runtime = count(task.cases) * largest * 4
    if (task.hackVerification) runtime += largest * 12
  }
  else if (task.taskType === 'judge_program_verification') runtime = count(task.fixtures) * largest * 3
  else if (task.taskType === 'candidate_evaluation') {
    compilations += count(task.samples)
    runtime = Math.min(Number(task.maxExecutionCount) || 0, count(task.samples) * count(task.cases)) * largest
    runtime = Math.max(runtime, (Number(task.maxCpuMilliseconds) || 0) * 3)
  }
  return Math.min(MAX_WALL_MS, Math.max(10 * 60_000, compilations * 120_000 + runtime + 300_000))
}

function where(task: ExecutionTask, judgeId: string) {
  const lane = taskLane(task)
  const id = task.taskType === 'submission' ? task.judgeAttemptId : task.taskId
  if (lane.table === 'ProblemSemanticVerification') {
    const uuid = String(id).slice('platform-data:'.length)
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(uuid)) return Prisma.sql`false`
    return Prisma.sql`t.id = ${uuid} AND t.status = 'running' AND t."judgeId" = ${judgeId} AND t."fencingToken" = ${task.fencingToken}`
  }
  const numericId = id && /^[1-9][0-9]*$/.test(String(id)) ? Number(id) : null
  if (!numericId || !Number.isSafeInteger(numericId)) return Prisma.sql`false`
  return Prisma.sql`t.id = ${numericId} AND t.${column(lane.state)}::text = ${lane.active}
    AND t.${column(lane.judge)} = ${judgeId} AND t.${column(lane.fence)} = ${task.fencingToken}`
}
async function row(tx: Prisma.TransactionClient, task: ExecutionTask, judgeId: string) {
  const lane = taskLane(task)
  const join = task.taskType === 'submission'
    ? Prisma.sql`JOIN "JudgeRun" run ON run.id = t."judgeRunId" JOIN "Submission" s ON s.id = run."submissionId"`
    : Prisma.empty
  const problem = task.taskType === 'submission' ? Prisma.raw('s."problemInternalId"') : Prisma.raw('t."problemId"')
  const rows = await tx.$queryRaw<OwnedRow[]>`
    SELECT ${problem}::text AS "problemId", t.${column(lane.home)} AS "homeIdentity",
      t."executionDeadlineAt" AS deadline, t.${column(lane.lease)} AS lease
    FROM ${column(lane.table)} t ${join} WHERE ${where(task, judgeId)}
  `
  return rows[0]
}
async function owned(tx: Prisma.TransactionClient, task: ExecutionTask, judgeId: string, session?: JudgeExecutionSession) {
  const value = await row(tx, task, judgeId)
  const check = task.taskType === 'judge_program_verification' ? verificationResultOwned : executionResultOwned
  return value && await check(tx, {
    problemId: value.problemId, judgeId, storedHome: value.homeIdentity, resultHome: task.home, session,
  }) ? value : null
}
export async function initializeExecutionLease(tx: Prisma.TransactionClient, task: ExecutionTask,
  judgeId: string, session: JudgeExecutionSession | undefined, budgetMs: number, now = new Date()) {
  if (!task.fencingToken || !lanes[task.taskType]) return null
  if (task.taskType === 'submission') {
    if (!/^[1-9][0-9]{0,9}$/.test(task.judgeAttemptId!) || Number(task.judgeAttemptId) > 2147483647) return null
    const attempt = await tx.judgeAttempt.findUnique({ where: { id: Number(task.judgeAttemptId) }, select: { claimConnectionId: true } })
    if (!attempt || !await ownsClaim(tx, attempt, session)) return null
  }
  const current = await owned(tx, task, judgeId, session)
  if (!current?.lease || current.lease <= now) return null
  if (task.home && ['submission', 'hack', 'candidate_evaluation', 'quality_evaluation_verification'].includes(task.taskType)) {
    const dataset = task.dataset
    if (!dataset?.manifestHash || !['STABLE', 'EVOLVING'].includes(dataset.slot ?? '')) return null
    await recordDatasetExecutionClaim(tx, { problemId: current.problemId, slot: dataset.slot as 'STABLE' | 'EVOLVING',
      manifestHash: dataset.manifestHash, binding: { ...task, taskType: task.taskType as 'submission' | 'hack' | 'candidate_evaluation' | 'quality_evaluation_verification', home: task.home } })
  }
  if (current.deadline) return current.deadline > now ? current.deadline.getTime() : null
  const deadline = new Date(now.getTime() + Math.min(MAX_WALL_MS, Math.max(LEASE_MS, budgetMs)))
  const lane = taskLane(task)
  const changed = await tx.$executeRaw`UPDATE ${column(lane.table)} t SET "executionDeadlineAt" = ${deadline},
    ${column(lane.lease)} = ${new Date(Math.min(deadline.getTime(), now.getTime() + LEASE_MS))}
    WHERE ${where(task, judgeId)} AND t.${column(lane.lease)} > ${now} AND t."executionDeadlineAt" IS NULL`
  return changed === 1 ? deadline.getTime() : null
}
export function validTaskProgress(value: unknown): value is JudgeTaskProgress {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  return typeof p.taskType === 'string' && Object.prototype.hasOwnProperty.call(lanes, p.taskType)
    && typeof p.taskId === 'string' && p.taskId.length > 0 && p.taskId.length <= 256
    && typeof p.fencingToken === 'string' && p.fencingToken.length > 0 && p.fencingToken.length <= 256
    && Number.isSafeInteger(p.sequence) && Number(p.sequence) > 0
    && (p.taskType !== 'submission' || (typeof p.judgeAttemptId === 'string' && p.judgeAttemptId.length > 0))
}
export async function renewExecutionLease(tx: Prisma.TransactionClient, progress: JudgeTaskProgress,
  judgeId: string, session?: JudgeExecutionSession, now = new Date()) {
  if (!validTaskProgress(progress)) return false
  if (progress.taskType === 'submission') {
    if (!/^[1-9][0-9]{0,9}$/.test(progress.judgeAttemptId!) || Number(progress.judgeAttemptId) > 2147483647) return false
    const attempt = await tx.judgeAttempt.findUnique({ where: { id: Number(progress.judgeAttemptId) }, select: { claimConnectionId: true } })
    if (!attempt || !await ownsClaim(tx, attempt, session)) return false
  }
  const current = await owned(tx, progress, judgeId, session)
  if (!current?.deadline || current.deadline <= now || !current.lease || current.lease <= now) return false
  const lane = taskLane(progress)
  const evidence = progress.taskType === 'submission'
    ? Prisma.sql`, "progressReceivedAt" = COALESCE(t."progressReceivedAt", ${now})` : Prisma.empty
  return await tx.$executeRaw`UPDATE ${column(lane.table)} t
    SET ${column(lane.lease)} = LEAST(t."executionDeadlineAt", ${new Date(now.getTime() + LEASE_MS)})${evidence}
    WHERE ${where(progress, judgeId)} AND t."executionDeadlineAt" > ${now} AND t.${column(lane.lease)} > ${now}` === 1
}
