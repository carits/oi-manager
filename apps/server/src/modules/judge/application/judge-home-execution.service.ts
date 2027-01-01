import { Prisma, type JudgeNode } from '@prisma/client'
import yaml from 'js-yaml'
import { FIXTURE_EXECUTION, EXECUTION_PROFILE_CAPABILITY, parseJudgeExecutionProfile, judgeExecutionRequirements, executionProfileBlocker,
  type JudgeHomeTaskReference } from '@carits/oi-manager-judge-protocol'
import { singleHomeMode } from './judge-home-capacity.service'
import { nodeCapacityEligible } from './judge-home-capacity.policy'

/** Task admission is independent from capacity strict mode. */
export type JudgeTaskAdmissionMode = 'observe' | 'enforce'
export function judgeTaskAdmissionMode(): JudgeTaskAdmissionMode {
  const value = process.env.JUDGE_TASK_ADMISSION_MODE || 'observe'
  if (value !== 'observe' && value !== 'enforce') throw new Error('JUDGE_TASK_ADMISSION_MODE_INVALID')
  return value
}
export function taskAdmissionEnforced() { return judgeTaskAdmissionMode() === 'enforce' }
export function testdataInventoryReadyGate() { return process.env.TESTDATA_INVENTORY_READY_GATE === 'enforce' }
/**
 * Keep the execution admission code in lock-step with the storage mode parser.
 * `single_home_local` deliberately follows the local-data branch here: the
 * fixed Judge is the source of truth and no replica row is required.  Rejecting
 * this value in the execution module made an otherwise valid BOE deployment
 * fail as soon as task admission was enabled.
 */
export function judgeDataMode(): 'legacy_local' | 'replicated' | 'single_home_local' {
  const value = process.env.JUDGE_DATA_MODE || 'legacy_local'
  if (value !== 'legacy_local' && value !== 'replicated' && value !== 'single_home_local') throw new Error('JUDGE_DATA_MODE_INVALID')
  return value as 'legacy_local' | 'replicated' | 'single_home_local'
}

export function inventoryVolumeIdentity(node: { judgeId: string; expectedDataVolumeId: string | null; reportedDataVolumeId: string | null }) {
  return node.expectedDataVolumeId || node.reportedDataVolumeId
    || (judgeDataMode() === 'single_home_local' ? `legacy-local:${node.judgeId}` : null)
}

/** A home-bound task must pin its exact revision even when the Judge reads local files. */
export function executionDatasetReference(slot: 'STABLE' | 'EVOLVING', manifestHash: string | null, home?: JudgeHomeTaskReference) {
  if (!home && judgeDataMode() !== 'replicated') return {}
  if (!manifestHash || !/^[a-f0-9]{64}$/.test(manifestHash)) throw new Error('DATASET_CLAIM_INVALID')
  return { datasetSlot: slot, datasetManifestHash: manifestHash }
}

export interface JudgeExecutionSession {
  hostId?: string | null
  judgeId: string
  connectionId: string
  processBootId: string
  languages: readonly string[]
  capabilities?: readonly string[]
}
type Database = Prisma.TransactionClient
const HOME_KEYS = ['homeJudgeId', 'homeEpoch', 'connectionId', 'processBootId', 'dataVolumeId'] as const

export function currentExecutionProfile(node: {
  capabilities: string[]; executionProfile: unknown; capacityReportedAt: Date | null;
  connectionId: string | null; processBootId: string | null; reportedConnectionId: string | null; reportedProcessBootId: string | null;
}, now = new Date()) {
  if (!node.capabilities.includes(EXECUTION_PROFILE_CAPABILITY) || !node.capacityReportedAt
    || node.capacityReportedAt.getTime() > now.getTime() || node.capacityReportedAt.getTime() < now.getTime() - 60_000
    || !node.connectionId || !node.processBootId || node.reportedConnectionId !== node.connectionId
    || node.reportedProcessBootId !== node.processBootId) return null
  try { return parseJudgeExecutionProfile(node.executionProfile) } catch { return null }
}

export function parseExecutionHome(input: unknown): JudgeHomeTaskReference | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const value = input as Record<string, unknown>
  if (Object.keys(value).length !== HOME_KEYS.length
    || !HOME_KEYS.every(key => typeof value[key] === 'string' && value[key].length > 0 && value[key].length <= 256)
    || !/^[1-9][0-9]{0,18}$/.test(String(value.homeEpoch))) return null
  if (BigInt(String(value.homeEpoch)) > 9223372036854775807n) return null
  return value as unknown as JudgeHomeTaskReference
}
export function sameExecutionHome(left: unknown, right: unknown) {
  const a = parseExecutionHome(left), b = parseExecutionHome(right)
  return Boolean(a && b && HOME_KEYS.every(key => a[key] === b[key]))
}
export function executionHomeJson(home: JudgeHomeTaskReference | undefined) {
  return home ? { ...home } : Prisma.DbNull
}

export interface VerificationScan {
  upper?: Date
  after?: { queueId: number; queueTime: Date }
}

// 只有自带验证快照的程序任务能走这条路径。旧版严格节点对所有任务强制核验 Home。
export function verificationHomeRequired(session?: Pick<JudgeExecutionSession, 'capabilities'>) {
  return process.env.JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME === 'true'
    || singleHomeMode() === 'strict' && !session?.capabilities?.includes(FIXTURE_EXECUTION)
}

export function verificationAdmissionRequired() {
  return singleHomeMode() === 'strict' || process.env.JUDGE_FIXED_HOME_MODE === 'strict'
    || taskAdmissionEnforced() || process.env.JUDGE_PROGRAM_VERIFICATION_REQUIRES_HOME === 'true'
}

// 验证队列每轮事务只锁一页，下一轮从上次跳过的位置继续。其他队列保持原有扫描方式。
export async function* executionQueueCandidates<T extends { queueId: string | number; queueTime: Date }>(
  tx: Database, query: Prisma.Sql, order: { time: Prisma.Sql; id: Prisma.Sql; lock: Prisma.Sql; window?: VerificationScan },
) {
  const upper = order.window?.after && order.window.upper ? order.window.upper : new Date()
  let cursor: { queueId: string | number; queueTime: Date } | undefined = order.window?.after
  const started = Date.now()
  for (;;) {
    const after = cursor ? Prisma.sql`AND (${order.time}, ${order.id}) > (${cursor.queueTime}, ${cursor.queueId})` : Prisma.empty
    const page: T[] = await tx.$queryRaw(Prisma.sql`
      ${query} AND ${order.time} <= ${upper} ${after}
      ORDER BY ${order.time} ASC, ${order.id} ASC
      FOR UPDATE OF ${order.lock} SKIP LOCKED LIMIT 32
    `)
    if (order.window) {
      // 只有调用方确实跳过这一行才推进游标，成功、空页或发生异常时从队首重查。
      order.window.after = undefined
      order.window.upper = upper
      for (const candidate of page) {
        yield candidate
        order.window.after = { queueTime: candidate.queueTime, queueId: Number(candidate.queueId) }
        if (Date.now() - started >= 4000) return
      }
      if (page.length < 32) order.window.after = undefined
      return
    }
    if (!page.length) return
    for (const candidate of page) yield candidate
    cursor = page[page.length - 1]
    if (page.length < 32) return
  }
}

// 候选查询先过滤归属和精确清单，不能让别的节点的队首任务阻塞本站队列。
export function executionHomePredicate(input: {
  problem: Prisma.Sql
  judgeId: string
  session?: JudgeExecutionSession
  allowPendingHome?: boolean
  requireHome?: boolean
  slot?: Prisma.Sql
  manifest?: Prisma.Sql
  language?: Prisma.Sql
}) {
  const strict = singleHomeMode() === 'strict'
  const fixedLegacyHome = !strict && process.env.JUDGE_FIXED_HOME_MODE === 'strict'
  if (!strict && !fixedLegacyHome && !taskAdmissionEnforced() && !input.requireHome) return Prisma.empty
  const session = input.session
  if (!session || session.judgeId !== input.judgeId) return Prisma.sql`AND false`
  if (fixedLegacyHome || input.requireHome && !strict && !taskAdmissionEnforced()) {
    const language = input.language ? Prisma.sql`AND ${input.language} = ANY(${[...session.languages]}::text[])` : Prisma.empty
    const dataReady = input.allowPendingHome ? Prisma.sql`
          AND home."dataStatus" IN ('PENDING', 'UPLOADING', 'VERIFYING', 'READY')
    ` : testdataInventoryReadyGate() ? Prisma.sql`
          AND home."dataState" = 'READY'
          AND home."currentInventorySnapshotId" IS NOT NULL
          AND home."dataManifestHash" IS NOT NULL
          AND home."verifiedConnectionId" = ${session.connectionId}
          AND home."verifiedProcessBootId" = ${session.processBootId}
          AND home."verifiedDataVolumeId" = COALESCE(node."expectedDataVolumeId", node."reportedDataVolumeId", ${
            judgeDataMode() === 'single_home_local' ? `legacy-local:${input.judgeId}` : null
          }::text)
          AND EXISTS (
            SELECT 1 FROM "TestdataInventorySnapshot" inventory
            WHERE inventory."id" = home."currentInventorySnapshotId"
              AND inventory.status = 'VERIFIED'
              AND inventory.complete = true
          )
    ` : Prisma.sql`
          AND home."dataStatus" = 'READY'
          AND home."dataManifestHash" IS NOT NULL
    `
    return Prisma.sql`
      AND EXISTS (
        SELECT 1 FROM "ProblemJudgeHome" home JOIN "JudgeNode" node ON node."judgeId" = home."judgeId"
        WHERE home."problemId" = (${input.problem})::integer AND home."judgeId" = ${input.judgeId}
          AND node.connected AND node.enabled AND NOT node.draining
          AND node."connectionId" = ${session.connectionId}
          AND node."lastSeenAt" >= ${new Date(Date.now() - 60_000)}
          AND node."processBootId" IS NOT DISTINCT FROM ${session.processBootId || null}
          ${dataReady}
      )
      ${language}
    `
  }
  const replicated = judgeDataMode() === 'replicated'
  const ready = input.slot && input.manifest && replicated ? Prisma.sql`
    AND EXISTS (
      SELECT 1 FROM "ProblemTestSetReplica" replica
      WHERE replica."problemId" = home."problemId" AND replica."judgeId" = home."judgeId"
        AND replica."homeEpoch" = home."homeEpoch" AND replica.slot = ${input.slot}
        AND replica."manifestHash" = ${input.manifest} AND replica.status = 'READY'
        AND replica."verifiedObjectCount" = replica."expectedObjectCount"
        AND replica."readyConnectionId" = node."connectionId"
        AND replica."readyProcessBootId" = node."processBootId"
        AND replica."readyDataVolumeId" = node."expectedDataVolumeId"
        AND replica."heartbeatAt" >= ${new Date(Date.now() - 60_000)}
        AND (CASE WHEN replica.slot = 'STABLE' THEN node."allowStable" ELSE node."allowEvolving" END)
    )
  ` : input.slot && input.manifest ? Prisma.sql`
    AND EXISTS (
      SELECT 1 FROM "ProblemTestSetSlot" source_slot
      WHERE source_slot."problemId" = (${input.problem})::integer
        AND source_slot.slot = ${input.slot}
        AND source_slot."datasetManifestHash" = ${input.manifest}
        AND source_slot."writerGateClosed" = false
    )
  ` : Prisma.empty
  const language = input.language ? Prisma.sql`AND ${input.language} = ANY(${[...session.languages]}::text[])` : Prisma.empty
  const health = strict ? Prisma.sql`
        AND node."reportedConnectionId" = node."connectionId"
        AND node."reportedProcessBootId" = node."processBootId"
        AND node."expectedDataVolumeId" = node."reportedDataVolumeId"
        AND node."expectedDataMount" = node."reportedDataMount"
        AND node."budgetApprovedAt" IS NOT NULL AND node."effectiveJudgeSlots" > 0
        AND node."capacityHealthy" AND node."capacityWritable"
        AND node."executionProfile" IS NOT NULL AND ${EXECUTION_PROFILE_CAPABILITY} = ANY(node.capabilities)
        AND node."capacityReportedAt" BETWEEN ${new Date(Date.now() - 60_000)} AND ${new Date()}
  ` : Prisma.sql`
        AND node."lastSeenAt" >= ${new Date(Date.now() - 60_000)}
  `
  return Prisma.sql`
    AND EXISTS (
      SELECT 1 FROM "ProblemJudgeHome" home JOIN "JudgeNode" node ON node."judgeId" = home."judgeId"
      WHERE home."problemId" = (${input.problem})::integer AND home."judgeId" = ${input.judgeId}
        AND node.connected AND node.enabled AND NOT node.draining
        AND node."connectionId" = ${session.connectionId} AND node."processBootId" = ${session.processBootId}
        ${health}
        ${ready}
    )
    ${language}
  `
}
type AdmissionRequest = {
  problemId: string
  judgeId: string
  languages?: string[]
  config?: unknown
  configText?: string | null
  dataset?: { slot: 'STABLE' | 'EVOLVING'; manifestHash: string | null }
}

async function executionFits(tx: Database, input: AdmissionRequest, node: JudgeNode,
  session: JudgeExecutionSession, strict: boolean) {
  const occupied = await tx.$queryRaw<Array<{ total: bigint }>>`
    SELECT (
      (SELECT count(*) FROM "JudgeAttempt" WHERE "judgeId" = ${input.judgeId} AND state IN ('CLAIMED','COMPILING','RUNNING','FINALIZING')) +
      (SELECT count(*) FROM "ProblemHackAttempt" WHERE "judgeId" = ${input.judgeId} AND status IN ('judging','finalizing')) +
      (SELECT count(*) FROM "ProblemDataGenerationJob" WHERE "judgeId" = ${input.judgeId} AND status IN ('running','finalizing')) +
      (SELECT count(*) FROM "CandidateEvaluationRun" WHERE "judgeId" = ${input.judgeId} AND status = 'running') +
      (SELECT count(*) FROM "ProblemJudgeProgramVerificationJob" WHERE "judgeId" = ${input.judgeId} AND status = 'running') +
      (SELECT count(*) FROM "QualityEvaluationJob" WHERE "verificationJudgeId" = ${input.judgeId} AND "verificationStatus" = 'running')
    )::bigint AS total
  `
  if (strict && occupied[0].total >= BigInt(node.effectiveJudgeSlots!)) return false
  const profile = currentExecutionProfile(node)
  if (strict && !profile) return false
  const configText = input.config !== undefined || input.configText !== undefined
    ? input.configText : (await tx.problemTestSetSlot.findUnique({
    where: { problemId_slot: { problemId: Number(input.problemId), slot: input.dataset?.slot ?? 'EVOLVING' } }, select: { judgeConfig: true },
  }))?.judgeConfig
  if (input.config === undefined && configText == null) return false
  try {
    const need = judgeExecutionRequirements(input.config !== undefined ? input.config : yaml.load(configText!), input.languages)
    if (need.languages.some(language => !session.languages.includes(language))) return false
    if (strict && profile && executionProfileBlocker(profile, need, Number(occupied[0].total))) return false
  } catch { return false }
  return true
}

// 独立快照没有题目数据归属。持久化绑定只用于服务端围栏和租约，不伪造数据卷或归属代次。
export async function captureFixtureSession(tx: Database, input: AdmissionRequest & { session?: JudgeExecutionSession }) {
  const session = input.session
  if (!session && !verificationAdmissionRequired() && process.env.NODE_ENV !== 'production') return undefined
  if (!session || session.judgeId !== input.judgeId || verificationHomeRequired(session) || !input.config) return null
  await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${input.judgeId} FOR UPDATE`
  const node = await tx.judgeNode.findUnique({ where: { judgeId: input.judgeId } })
  const strict = singleHomeMode() === 'strict'
  if (!node?.enabled || !node.connected || node.draining || node.connectionId !== session.connectionId
    || node.hostId !== (session.hostId ?? null) || node.processBootId !== (session.processBootId || null)
    || !node.lastSeenAt || node.lastSeenAt.getTime() < Date.now() - 60_000
    || (strict && (!node.capabilities.includes(FIXTURE_EXECUTION) || !node.budgetApprovedAt
      || !nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, new Date(), false)))) return null
  if (!await executionFits(tx, input, node, session, strict)) return null
  return { scope: 'program-fixtures', judgeId: input.judgeId, hostId: node.hostId,
    connectionId: session.connectionId, processBootId: session.processBootId }
}

export async function verificationResultOwned(tx: Database, input: Parameters<typeof executionResultOwned>[1]) {
  const ref = input.storedHome as Record<string, unknown> | null
  if (ref?.scope !== 'program-fixtures') return executionResultOwned(tx, input)
  const session = input.session
  const now = Date.now()
  if (!session || input.resultHome != null || ref.judgeId !== input.judgeId || ref.judgeId !== session.judgeId
    || ref.connectionId !== session.connectionId || ref.processBootId !== session.processBootId
    || ref.hostId !== (session.hostId ?? null)
    || (input.executionDeadlineAt && input.executionDeadlineAt.getTime() <= now)
    || (input.executionDeadlineAt && !input.executionLeaseUntil)
    || (input.executionLeaseUntil && input.executionLeaseUntil.getTime() <= now)) return false
  const rows = await tx.$queryRaw<{ judgeId: string }[]>`
    SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${input.judgeId} AND connected AND enabled
      AND "connectionId" = ${session.connectionId}
      AND "processBootId" IS NOT DISTINCT FROM ${session.processBootId || null}
      AND "hostId" IS NOT DISTINCT FROM ${session.hostId ?? null}
      AND "lastSeenAt" >= NOW() - INTERVAL '60 seconds' FOR SHARE`
  return rows.length === 1
}

export async function captureExecutionHome(tx: Database, input: {
  problemId: string
  judgeId: string
  session?: JudgeExecutionSession
  dataset?: { slot: 'STABLE' | 'EVOLVING'; manifestHash: string | null }
  languages?: string[]
  requireHome?: boolean
  allowPendingHome?: boolean
  configText?: string | null
  config?: unknown
}): Promise<JudgeHomeTaskReference | null | undefined> {
  const strict = singleHomeMode() === 'strict'
  const fixedLegacyHome = !strict && process.env.JUDGE_FIXED_HOME_MODE === 'strict'
  if (!strict && !fixedLegacyHome && !taskAdmissionEnforced() && !input.requireHome) return undefined
  const session = input.session
  if (!session || session.judgeId !== input.judgeId) return null
  // 节点行锁串行准入六类既有任务；注册换会话也必须取得此行锁。
  await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${input.judgeId} FOR UPDATE`
  const [home, node] = await Promise.all([
    tx.problemJudgeHome.findUnique({ where: { problemId: Number(input.problemId) } }),
    tx.judgeNode.findUnique({ where: { judgeId: input.judgeId } }),
  ])
  if (!home || !node || home.judgeId !== input.judgeId
    || node.connectionId !== session.connectionId || node.processBootId !== session.processBootId
    || !node.connected || !node.enabled || node.draining
    || (!strict && (!node.lastSeenAt || node.lastSeenAt.getTime() < Date.now() - 60_000))
    || (strict && (!node.budgetApprovedAt || !nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, new Date(), false)))
    || input.languages?.some(language => !session.languages.includes(language))) return null
  if (input.dataset) {
    const replica = judgeDataMode() === 'replicated' && input.dataset.manifestHash ? await tx.problemTestSetReplica.findUnique({
      where: { judgeId_problemId_slot_manifestHash: {
        judgeId: input.judgeId, problemId: Number(input.problemId), slot: input.dataset.slot, manifestHash: input.dataset.manifestHash,
      } },
    }) : null
    if (judgeDataMode() === 'replicated' && (!replica || replica.status !== 'READY' || replica.homeEpoch !== home.homeEpoch
      || replica.verifiedObjectCount !== replica.expectedObjectCount
      || replica.readyConnectionId !== session.connectionId || replica.readyProcessBootId !== session.processBootId
      || replica.readyDataVolumeId !== node.expectedDataVolumeId
      || !replica.heartbeatAt || replica.heartbeatAt.getTime() < Date.now() - 60_000)) return null
    if (judgeDataMode() !== 'replicated') {
      const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: Number(input.problemId), slot: input.dataset.slot } }, select: { datasetManifestHash: true, writerGateClosed: true } })
      if (!slot || slot.writerGateClosed || slot.datasetManifestHash !== input.dataset.manifestHash) return null
    }
  }
  if (!await executionFits(tx, input, node, session, strict)) return null
  return {
    homeJudgeId: home.judgeId, homeEpoch: home.homeEpoch.toString(), connectionId: session.connectionId,
    processBootId: session.processBootId, dataVolumeId: node.expectedDataVolumeId || `legacy-local:${input.judgeId}`,
  }
}

// 与结果状态 CAS 位于同一事务；保留节点共享锁直到写入完成，迟到会话不得应用结果或扣额度。
export async function executionResultOwned(tx: Database, input: {
  problemId: string
  judgeId: string
  storedHome: unknown
  executionDeadlineAt?: Date | null
  executionLeaseUntil?: Date | null
  resultHome: unknown
  session?: JudgeExecutionSession
}) {
  if (input.executionDeadlineAt && input.executionDeadlineAt.getTime() <= Date.now()) return false
  if (input.executionDeadlineAt && (!input.executionLeaseUntil || input.executionLeaseUntil.getTime() <= Date.now())) return false
  const stored = parseExecutionHome(input.storedHome)
  if (!stored) return singleHomeMode() !== 'strict' && !taskAdmissionEnforced() && input.storedHome == null && input.resultHome == null
  if (!sameExecutionHome(stored, input.resultHome) || stored.homeJudgeId !== input.judgeId
    || !input.session || input.session.judgeId !== input.judgeId
    || input.session.connectionId !== stored.connectionId || input.session.processBootId !== stored.processBootId) return false
  await tx.$queryRaw`SELECT "judgeId" FROM "JudgeNode" WHERE "judgeId" = ${input.judgeId} FOR SHARE`
  const [node, home] = await Promise.all([
    tx.judgeNode.findUnique({ where: { judgeId: input.judgeId } }),
    tx.problemJudgeHome.findUnique({ where: { problemId: Number(input.problemId) } }),
  ])
  return Boolean(home && node?.enabled && node.connected && home.judgeId === stored.homeJudgeId
    && home.homeEpoch.toString() === stored.homeEpoch && node.connectionId === stored.connectionId
    && node.processBootId === stored.processBootId && (node.expectedDataVolumeId === stored.dataVolumeId || (!node.expectedDataVolumeId && stored.dataVolumeId === `legacy-local:${input.judgeId}`))
    && (!node.reportedDataVolumeId || node.reportedDataVolumeId === stored.dataVolumeId || (!node.expectedDataVolumeId && stored.dataVolumeId === `legacy-local:${input.judgeId}`)))
}

export function executionSessionWhere(session?: JudgeExecutionSession, bind = false) {
  if (!bind && singleHomeMode() !== 'strict' && !taskAdmissionEnforced()) return {}
  return session ? {
    AND: [
      { homeIdentity: { path: ['connectionId'], equals: session.connectionId } },
      { homeIdentity: { path: ['processBootId'], equals: session.processBootId } },
    ],
  } : { id: { in: [] as never[] } }
}
export function verificationSessionWhere(session?: JudgeExecutionSession) {
  if (singleHomeMode() !== 'strict' && !taskAdmissionEnforced()) return {}
  return session ? {
    AND: [
      { verificationHomeIdentity: { path: ['connectionId'], equals: session.connectionId } },
      { verificationHomeIdentity: { path: ['processBootId'], equals: session.processBootId } },
    ],
  } : { id: { in: [] as never[] } }
}
