import type { JwtPayload } from '@oi-manager/shared'
import type { ProblemTestSetSlotKind, Prisma } from '@prisma/client'
import { resolveJudgeLanguages, type JudgeLanguageResolution } from '../judge/application/judge-language.service'
import { prisma } from '../../prisma'
import { findAccessibleProblem } from './problem.access'
import { canModifyProblem } from './problem.authorization'
import { getSlotJudgeReadiness } from './problem.judge-readiness.service'
import { testdataOperationView, syncLatestTestdataImportOperation } from '../testdata/application/testdata-import.service'
import { assertProblemDataContext, type ProblemDataContext, type ProblemDataUsage } from './problem-data-context.service'

export type { ProblemDataContext, ProblemDataUsage } from './problem-data-context.service'

export type ProblemDataState = 'ready' | 'unconfigured' | 'incomplete' | 'checking' | 'unavailable' | 'error' | 'unknown'

export type ProblemDataStatus = {
  problemId: number
  usage: ProblemDataUsage
  activityId: number | null
  local: {
    state: ProblemDataState
    canSubmit: boolean
    submissionLanguages?: JudgeLanguageResolution
    reasonCodes: string[]
    message: string
    primaryAction: { type: 'import' | 'configure' | 'review' | 'retry' | 'contact_admin'; label: string } | null
    activeSummary?: { formalCaseCount: number; sampleCount: number }
    checkedAt: string
    verifiedAt: Date | null
    statusRevision: string
  }
  update?: {
    operationId: string
    phase: 'uploading' | 'checking' | 'waiting' | 'applying' | 'finished'
    outcome: 'pending' | 'succeeded' | 'failed' | 'unknown'
    message: string
    currentDataUnaffected: boolean
  } | null
}

const reasonMessages: Record<string, string> = {
  CONFIG_REQUIRED: '还没有配置评测方式',
  CONFIG_VALID: '评测配置无效',
  SCORING_VALID: '评分规则无效',
  TESTDATA_COMPLETE: '正式测试数据不完整',
  TESTDATA_HOME_READY: '固定评测机上的正式数据尚未确认',
  TESTDATA_INVENTORY_COVERAGE: '固定评测机当前库存未覆盖本题正在使用的正式数据',
  JUDGE_HOME_CAPABILITY: '固定评测节点不支持库存核验能力，请升级评测节点',
  JUDGE_HOME_CONNECTED: '评测节点当前不可用',
  CHECKER_READY: '评测程序未准备好',
  INTERACTOR_READY: '交互器未准备好',
  MANAGER_READY: '通信管理器未准备好',
  DATA_UNCHANGED: '评测数据正在更新，请稍后重试',
  CONTEST_DATA_SNAPSHOT: '比赛使用的数据快照已变化，需要重新确认比赛数据',
  CONTEST_DATA_READER: '比赛尚未完成评测数据保护，暂时不能提交',
  STATUS_CHECK_FAILED: '评测状态暂时无法确认，请稍后重试',
  INVENTORY_PENDING: '评测机正在核对当前数据，请稍后重试',
  WRITER_GATE_CLOSED: '评测数据正在切换，请稍后重试',
  OPERATION_OUTCOME_UNKNOWN: '上次数据操作结果待确认，请查看操作状态',
}

export function chooseProblemDataSlot(usage: ProblemDataUsage, hasEvolving: boolean): ProblemTestSetSlotKind {
  // Ordinary practice, assignments and contests are always tied to the
  // formal dataset. Training can use an enhancement only when it exists;
  // a broken enhancement is reported instead of silently masking it with
  // the formal dataset.
  return usage === 'training' && hasEvolving ? 'EVOLVING' : 'STABLE'
}

function operationProjection(operation: Parameters<typeof testdataOperationView>[0] | null) {
  if (!operation) return null
  const view = testdataOperationView(operation)
  return { operationId: view.operationId, phase: view.phase, outcome: view.outcome, message: view.message, currentDataUnaffected: view.currentDataUnaffected }
}

export function classifyProblemDataState(
  slotExists: boolean,
  readiness: { ready: boolean; pending: boolean; checks: Array<{ code: string; passed: boolean }> },
  operation: { state: string } | null,
) {
  if (readiness.ready && !readiness.pending && readiness.checks.every(check => check.passed)) return 'ready' as const
  // A remote write or Writer result that was not durably observed is a
  // separate user-facing state.  Do not collapse it into `error`: the
  // previous active dataset may still be valid, while the update outcome
  // needs reconciliation before anyone retries or declares a failure.
  if (operation && ['UNCERTAIN', 'RECONCILE_REQUIRED'].includes(operation.state)) return 'unknown' as const
  if (operation && ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING'].includes(operation.state)) return 'checking' as const
  if (!slotExists || readiness.checks.some(check => check.code === 'CONFIG_REQUIRED' && !check.passed)) return 'unconfigured' as const
  if (readiness.pending || readiness.checks.some(check => ['TESTDATA_HOME_READY', 'JUDGE_HOME_CONNECTED'].includes(check.code) && !check.passed)) return 'unavailable' as const
  if (readiness.checks.some(check => check.code === 'JUDGE_HOME_CAPABILITY' && !check.passed)) return 'error' as const
  if (readiness.checks.some(check => !check.passed)) return 'incomplete' as const
  return 'error' as const
}

/**
 * Keep the public blocker contract useful even when a readiness evaluator
 * reports a pending transition without a failed physical check.  A status
 * response must never render as an empty reason, because callers use the
 * reason code to decide whether to retry, wait, or ask a maintainer.
 */
export function problemDataReasonCodes(
  readiness: { pending: boolean; checks: Array<{ code: string; passed: boolean }> },
  operation: { state: string } | null = null,
) {
  if (operation && ['UNCERTAIN', 'RECONCILE_REQUIRED'].includes(operation.state)) return ['OPERATION_OUTCOME_UNKNOWN']
  const failed = readiness.checks.filter(check => !check.passed).map(check => check.code)
  if (failed.length) return failed
  if (readiness.pending) return ['WRITER_GATE_CLOSED']
  return ['STATUS_CHECK_FAILED']
}

function actionFor(state: ProblemDataState) {
  if (state === 'unconfigured') return { type: 'configure' as const, label: '配置评测方式' }
  if (state === 'incomplete') return { type: 'review' as const, label: '检查评测数据' }
  if (state === 'checking' || state === 'unavailable') return { type: 'retry' as const, label: '查看处理状态' }
  if (state === 'error' || state === 'unknown') return { type: 'contact_admin' as const, label: '查看异常详情' }
  return null
}

export function problemDataPrimaryAction(state: ProblemDataState, canManage: boolean) {
  return canManage ? actionFor(state) : null
}

/**
 * Students and activity participants need a useful explanation, but not
 * storage topology, Home identifiers, inventory details, or operation codes.
 * Keep the detailed reason list for maintainers and project a small stable
 * vocabulary for ordinary readers.
 */
export function publicProblemDataReason(state: ProblemDataState) {
  switch (state) {
    case 'ready': return { reasonCodes: [] as string[], message: '本题当前可以评测' }
    case 'unconfigured': return { reasonCodes: ['EVALUATION_NOT_CONFIGURED'], message: '本题评测数据尚未配置' }
    case 'incomplete': return { reasonCodes: ['EVALUATION_NOT_READY'], message: '本题评测条件尚未齐全' }
    case 'checking': return { reasonCodes: ['EVALUATION_CHECKING'], message: '本题评测数据正在检查或更新，请稍后重试' }
    case 'unavailable': return { reasonCodes: ['EVALUATION_UNAVAILABLE'], message: '本题评测服务暂不可用，请稍后重试' }
    case 'error': return { reasonCodes: ['EVALUATION_ERROR'], message: '本题评测状态异常，请联系题目维护者' }
    case 'unknown': return { reasonCodes: ['EVALUATION_STATUS_UNKNOWN'], message: '本题评测状态暂时无法确认，请稍后重试' }
  }
}

export async function getProblemDataStatus(user: JwtPayload, problemId: number, usageOrContext: ProblemDataUsage | ProblemDataContext, legacyActivityId?: number): Promise<ProblemDataStatus | null> {
  const context: ProblemDataContext = typeof usageOrContext === 'string'
    ? { usage: usageOrContext, ...(legacyActivityId === undefined ? {} : { activityId: legacyActivityId }) }
    : usageOrContext
  // For ordinary practice, resolve the normal use scope first and only fall
  // back to manage scope.  For an activity request the activity relation is
  // the authorization boundary: a private contest/training/assignment may
  // legitimately expose a problem that is not generally browsable.  Read the
  // row by id only after the caller has supplied a concrete activity context;
  // assertProblemDataContext then checks the relation and participant policy.
  const problem = context.usage === 'practice'
    ? await findAccessibleProblem(user, problemId, 'use') ?? await findAccessibleProblem(user, problemId, 'edit')
    : await prisma.problem.findUnique({ where: { id: problemId } })
  if (!problem) return null
  await assertProblemDataContext(user, problemId, context)
  const canManage = canModifyProblem(user, problem)
  const [stable, evolving, home] = await Promise.all([
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { fencingToken: true, updatedAt: true, graphHash: true, judgeConfigHash: true, judgeConfig: true } }),
    prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'EVOLVING' } }, select: { fencingToken: true, updatedAt: true, graphHash: true, judgeConfigHash: true, judgeConfig: true } }),
    prisma.problemJudgeHome.findUnique({
      where: { problemId },
      select: {
        dataRevision: true,
        dataVerifiedAt: true,
        dataManifestHash: true,
        currentInventorySnapshotId: true,
        inventorySequence: true,
        verifiedConnectionId: true,
        verifiedProcessBootId: true,
        verifiedDataVolumeId: true,
      },
    }),
  ])
  const contestSnapshot = context.usage === 'contest'
    ? await prisma.contestProblem.findFirst({
      where: { contestId: context.activityId!, canonicalProblemId: problemId },
      select: {
        testSetSlot: true,
        testSetGraphHash: true,
        testSetJudgeConfigHash: true,
        testSetFencingToken: true,
        testSetReaderId: true,
        TestSetReader: { select: { status: true, fencingToken: true, expiresAt: true } },
      },
    })
    : null
  // A contest is evaluated against the slot identity captured when its
  // problem was fixed.  Do not infer STABLE merely because the caller is a
  // contest: a contest may intentionally pin an EVOLVING dataset, and its
  // Reader/fence checks below are the protection boundary.
  const slotKind: ProblemTestSetSlotKind = context.usage === 'contest'
    ? contestSnapshot?.testSetSlot === 'EVOLVING' ? 'EVOLVING' : 'STABLE'
    : chooseProblemDataSlot(context.usage, Boolean(evolving))
  const slot = slotKind === 'EVOLVING' ? evolving : stable
  const latestOperation = await syncLatestTestdataImportOperation(problemId, slotKind)
  const expectedFencingToken = context.usage === 'contest' ? contestSnapshot?.testSetFencingToken ?? undefined : undefined
  const readiness = await getSlotJudgeReadiness(problemId, slotKind, expectedFencingToken)
  if (context.usage === 'contest') {
    const snapshotMatches = Boolean(
      contestSnapshot
      && contestSnapshot.testSetSlot === slotKind
      && contestSnapshot.testSetFencingToken != null
      && contestSnapshot.testSetGraphHash === slot?.graphHash
      && contestSnapshot.testSetJudgeConfigHash === slot?.judgeConfigHash
      && contestSnapshot.testSetFencingToken === slot?.fencingToken,
    )
    readiness.checks.push({ code: 'CONTEST_DATA_SNAPSHOT', passed: snapshotMatches, section: 'testdata', focus: 'contest-reader' })
    const readerActive = Boolean(
      contestSnapshot?.testSetReaderId
      && contestSnapshot.TestSetReader?.status === 'ACTIVE'
      && contestSnapshot.TestSetReader.fencingToken === contestSnapshot.testSetFencingToken
      && (!contestSnapshot.TestSetReader.expiresAt || contestSnapshot.TestSetReader.expiresAt > new Date()),
    )
    readiness.checks.push({ code: 'CONTEST_DATA_READER', passed: readerActive, section: 'testdata', focus: 'contest-reader' })
  }
  readiness.ready = readiness.ready && !readiness.pending && readiness.checks.every(check => check.passed)
  const reasonCodes = readiness.ready ? [] : problemDataReasonCodes(readiness, latestOperation)
  // Publication is an access/publishing concern, not a physical evaluation
  // data state.  Managers must be able to inspect an unpublished problem's
  // data, and callers that can use the problem have already passed the
  // visibility check above.  Do not turn a draft into a fake "unconfigured"
  // dataset: the same facts must be reusable by practice, training and
  // contest preflight consumers.
  const state = classifyProblemDataState(Boolean(slot), readiness, latestOperation)
  const message = readiness.ready
    ? '本题当前可以评测'
    : reasonCodes.map(code => reasonMessages[code] || '题目暂时不能评测').join('；')
  const publicReason = publicProblemDataReason(state)
  const [cases, groupedCases] = await Promise.all([
    prisma.problemTestSetSlotCase.findMany({ where: { problemId, slot: slotKind }, select: { inputObjectId: true, outputObjectId: true, source: true } }),
    prisma.problemTestSetSlotGroupCase.findMany({ where: { problemId, slot: slotKind }, select: { inputObjectId: true, outputObjectId: true, source: true } }),
  ])
  // Count the active slot, rather than the legacy ProblemTestcase pool.  The
  // latter can contain disabled or historical rows and therefore made the
  // status card disagree with the data that the Judge actually executes.
  const activeCases = [...cases, ...groupedCases]
  const formalKeys = new Set(activeCases.filter(item => item.source !== 'sample').map(item => `${item.inputObjectId}:${item.outputObjectId}`))
  const sampleKeys = new Set(activeCases.filter(item => item.source === 'sample').map(item => `${item.inputObjectId}:${item.outputObjectId}`))
  const checkedAt = new Date()
  const statusRevision = [
    slotKind,
    slot?.fencingToken ?? 0,
    slot?.updatedAt?.getTime() ?? 0,
    home?.dataRevision?.toString() ?? '0',
    home?.currentInventorySnapshotId ?? '',
    home?.inventorySequence?.toString() ?? '',
    home?.dataManifestHash ?? '',
    home?.verifiedConnectionId ?? '',
    home?.verifiedProcessBootId ?? '',
    home?.verifiedDataVolumeId ?? '',
    contestSnapshot?.testSetReaderId ?? 0,
    contestSnapshot?.testSetFencingToken ?? 0,
  ].join(':')
  const assignmentSnapshot = context.includeLanguages && context.usage === 'assignment'
    ? await prisma.assignmentProblem.findFirst({
        where: { assignmentId: context.activityId, problemId, removedAt: null },
        select: { judgeConfigSnapshot: true },
      })
    : null
  const submissionLanguages = context.includeLanguages
    ? await resolveJudgeLanguages(problemId, problem.allowedLanguages, slotKind, assignmentSnapshot?.judgeConfigSnapshot ?? slot?.judgeConfig)
    : undefined
  return {
    problemId, usage: context.usage, activityId: context.activityId ?? null,
    local: {
      state,
      canSubmit: state === 'ready',
      ...(submissionLanguages ? { submissionLanguages } : {}),
      reasonCodes: canManage ? reasonCodes : publicReason.reasonCodes,
      message: canManage ? message : publicReason.message,
      // Management actions are only meaningful to operators who can repair the
      // dataset.  Participants still receive the safe state and reason, but
      // must never be shown an import/configure/retry action they cannot use.
      primaryAction: problemDataPrimaryAction(state, canManage),
      ...(canManage ? { activeSummary: { formalCaseCount: formalKeys.size, sampleCount: sampleKeys.size } } : {}),
      checkedAt: checkedAt.toISOString(),
      verifiedAt: home?.dataVerifiedAt ?? null,
      statusRevision,
    },
    update: canManage ? operationProjection(latestOperation) : null,
  }
}

export type ProblemDataStatusResponse = Prisma.PromiseReturnType<typeof getProblemDataStatus>

/**
 * Shared submission gate for every consumer of a problem's local data.
 *
 * Activity modules should only provide the resolved context and map the
 * result to their own transport error. They must not duplicate the meaning
 * of checking/unavailable/unknown or accidentally treat an absent response
 * as an unconfigured problem.
 */
export function evaluateProblemDataSubmission(status: ProblemDataStatus | null) {
  if (status?.local.canSubmit) {
    return { ok: true as const, transient: false as const, status }
  }
  const state = status?.local.state
  const transient = !status || state === 'checking' || state === 'unavailable' || state === 'unknown'
  return {
    ok: false as const,
    transient,
    status,
    reasonCodes: status?.local.reasonCodes || ['STATUS_CHECK_FAILED'],
    message: status?.local.message || '评测状态暂时无法确认，请稍后重试',
  }
}
