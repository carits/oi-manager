import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import type { JwtPayload } from '@oi-manager/shared'
import { requireProblemCapability, requireProblemManager } from '../../problem/problem-contributor-access'

export const DATA_CONTRIBUTION_RULE_CODE = 'data_contribution_v2'
export const DATA_CONTRIBUTION_RULE_VERSION = 2
export const DATA_BASE_SCORE = 4

export type DataContributionValueClass = 'BASE' | 'ENHANCED' | 'HACK'
export type DataContributionSourceKind = 'UPLOAD' | 'GENERATOR' | 'CANDIDATE' | 'HACK' | 'ADMIN_IMPORT'

const SOURCE_KINDS = new Set<DataContributionSourceKind>(['UPLOAD', 'GENERATOR', 'CANDIDATE', 'HACK', 'ADMIN_IMPORT'])
const sha256Pattern = /^[a-f0-9]{64}$/i

export function candidateDataContributionSource(source: string): DataContributionSourceKind {
  if (source === 'hack') return 'HACK'
  if (source === 'generator') return 'GENERATOR'
  if (source === 'admin_import') return 'ADMIN_IMPORT'
  return 'CANDIDATE'
}

export class DataContributionV2Error extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message) }
}

function fail(statusCode: number, code: string, message: string): never {
  throw new DataContributionV2Error(statusCode, code, message)
}

export function dataDifficultyMultiplier(status: string | null | undefined, level: string | null | undefined) {
  if (status !== 'CONFIRMED' || !/^D(?:[0-9]|1[0-4])$/.test(level || '')) return { numerator: 1, denominator: 1, label: 'D0' }
  const numeric = Number(level!.slice(1))
  if (numeric >= 12) return { numerator: 2, denominator: 1, label: level! }
  if (numeric >= 9) return { numerator: 3, denominator: 2, label: level! }
  if (numeric >= 5) return { numerator: 5, denominator: 4, label: level! }
  return { numerator: 1, denominator: 1, label: level! }
}

export function dataContributionScore(valueClass: DataContributionValueClass, difficulty: { numerator: number; denominator: number }) {
  const valueMultiplier = valueClass === 'HACK' ? 4 : valueClass === 'ENHANCED' ? 2 : 1
  return Math.ceil(DATA_BASE_SCORE * valueMultiplier * difficulty.numerator / difficulty.denominator)
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export async function createDataContributionWork(tx: Prisma.TransactionClient, input: {
  problemId: number
  inputSha256: string
  outputSha256: string
  contributorUserId?: number | null
  attributionOrganizationId?: number | null
  sourceKind: DataContributionSourceKind
  sourceRef: string
  submissionIntentId?: string | null
  baseScopeKey?: string
}) {
  if (!Number.isSafeInteger(input.problemId) || input.problemId <= 0) fail(422, 'DATA_CONTRIBUTION_PROBLEM_INVALID', '题目编号无效')
  if (!sha256Pattern.test(input.inputSha256) || !sha256Pattern.test(input.outputSha256)) fail(422, 'DATA_CONTRIBUTION_DIGEST_INVALID', '测试点校验值无效')
  if (!SOURCE_KINDS.has(input.sourceKind)) fail(422, 'DATA_CONTRIBUTION_SOURCE_INVALID', '数据来源类型不受支持')
  if (!input.sourceRef.trim()) fail(422, 'DATA_CONTRIBUTION_SOURCE_REF_REQUIRED', '数据来源记录不能为空')
  if (input.sourceKind === 'HACK' && input.contributorUserId == null) fail(422, 'DATA_HACK_CONTRIBUTOR_REQUIRED', 'Hack 数据必须记录贡献者')
  const problem = await tx.problem.findUnique({ where: { id: input.problemId }, select: { id: true, status: true, problemType: true } })
  if (!problem) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  if (input.contributorUserId) {
    const actor = await tx.user.findUnique({ where: { id: input.contributorUserId }, select: { id: true, status: true, role: true } })
    if (!actor || actor.status !== 'active') fail(403, 'DATA_CONTRIBUTOR_INACTIVE', '贡献者账号不可用')
    if (['platform_admin', 'super_admin'].includes(actor.role) && input.sourceKind !== 'ADMIN_IMPORT') fail(403, 'DATA_CONTRIBUTOR_ADMIN_SOURCE_REQUIRED', '平台管理操作必须使用管理导入来源')
    if (input.sourceKind === 'ADMIN_IMPORT' && !['platform_admin', 'super_admin'].includes(actor.role)) fail(403, 'DATA_ADMIN_IMPORT_FORBIDDEN', '管理导入只能由平台管理员执行')
  }
  if (input.attributionOrganizationId) {
    const organization = await tx.organization.findUnique({ where: { id: input.attributionOrganizationId }, select: { id: true, status: true, type: true } })
    if (!organization || organization.status !== 'active' || !['school', 'training_institution', 'coach_studio'].includes(organization.type)) fail(422, 'CONTRIBUTION_ORGANIZATION_INVALID', '贡献归属组织不可用')
  }
  // Serialize the same problem/input pair before the duplicate lookup. The database
  // intentionally keeps duplicate submissions auditable, so this lock is the race guard.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-work:${input.problemId}:${input.inputSha256}`}, 0)) IS NULL AS locked`
  // Duplicate submissions remain auditable, but an already accepted/revoked work owns the content.
  const previous = await tx.dataContributionWork.findFirst({
    where: { problemId: input.problemId, inputSha256: input.inputSha256, status: { in: ['ACCEPTED', 'WAITING_VALUE_EVIDENCE', 'WAITING_STABLE'] } },
    orderBy: { createdAt: 'asc' },
  })
  if (previous) return { work: previous, duplicateOf: previous.id }
  const work = await tx.dataContributionWork.create({ data: {
    problemId: input.problemId,
    inputSha256: input.inputSha256,
    outputSha256: input.outputSha256,
    contributorUserId: input.contributorUserId ?? null,
    attributionOrganizationId: input.attributionOrganizationId ?? null,
    sourceKind: input.sourceKind,
    sourceRef: input.sourceRef.trim(),
    submissionIntentId: input.submissionIntentId ?? null,
    baseScopeKey: input.baseScopeKey || (problem.problemType === 'oi' ? 'oi:subtask:unassigned' : 'acm:0'),
    status: 'SUBMITTED',
  } })
  return { work, duplicateOf: null }
}

export async function createDataUploadBatch(tx: Prisma.TransactionClient, input: {
  problemId: number
  uploaderUserId: number
  organizationSnapshotId?: number | null
  sourceDeclaration: 'OWN' | 'LICENSED' | 'EXTERNAL_IMPORT' | 'UNKNOWN'
  resaleRightsVerified: boolean
  manifestHash: string
  inputOutputPairs: unknown
}) {
  if (!sha256Pattern.test(input.manifestHash)) fail(422, 'DATA_UPLOAD_MANIFEST_INVALID', '上传清单校验值无效')
  if (!Array.isArray(input.inputOutputPairs) || input.inputOutputPairs.length === 0) fail(422, 'DATA_UPLOAD_EMPTY', '上传批次不能为空')
  if (input.sourceDeclaration !== 'OWN' && input.sourceDeclaration !== 'LICENSED') {
    if (input.resaleRightsVerified) fail(422, 'DATA_UPLOAD_RIGHTS_DECLARATION_INVALID', '外部导入数据不能直接声明已取得转售权')
  }
  return tx.dataUploadBatch.create({ data: {
    problemId: input.problemId, uploaderUserId: input.uploaderUserId,
    organizationSnapshotId: input.organizationSnapshotId ?? null,
    sourceDeclaration: input.sourceDeclaration, resaleRightsVerified: input.resaleRightsVerified,
    manifestHash: input.manifestHash, inputOutputPairs: input.inputOutputPairs as Prisma.InputJsonValue,
  } })
}

export async function recordCandidatePromotionWork(tx: Prisma.TransactionClient, input: {
  problemId: number
  candidateId: string
  source: string
  createdBy: string
  contributionOrganizationId?: number | null
  inputSha256: string
  outputSha256: string
  graphHash: string
  problemType?: string | null
  baseScopeKey?: string
}) {
  const existing = await tx.dataContributionWork.findFirst({
    where: { sourceKind: { in: ['CANDIDATE', 'GENERATOR', 'HACK', 'ADMIN_IMPORT'] }, sourceRef: input.candidateId },
    orderBy: { createdAt: 'asc' },
  })
  if (existing) return existing
  const sourceKind = candidateDataContributionSource(input.source)
  const contributorUserId = sourceKind === 'ADMIN_IMPORT' ? null : Number(input.createdBy)
  const created = await createDataContributionWork(tx, {
    problemId: input.problemId,
    inputSha256: input.inputSha256,
    outputSha256: input.outputSha256,
    contributorUserId: contributorUserId !== null && Number.isSafeInteger(contributorUserId) && contributorUserId > 0 ? contributorUserId : null,
    attributionOrganizationId: input.contributionOrganizationId ?? null,
    sourceKind,
    sourceRef: input.candidateId,
    baseScopeKey: input.baseScopeKey || (input.problemType === 'oi' ? 'oi:subtask:unassigned' : 'acm:0'),
  })
  if (created.duplicateOf) return created.work
  return tx.dataContributionWork.update({ where: { id: created.work.id }, data: {
    status: 'WAITING_STABLE',
    valueEvidence: {
      source: 'candidate_promotion',
      evolvingGraphHash: input.graphHash,
      candidateId: input.candidateId,
      note: 'Candidate 已进入 Evolving；待同一内容进入 Stable 后再结算 V2 贡献',
    },
  } })
}

export async function acceptDataContributionWork(tx: Prisma.TransactionClient, workId: string, input: {
  graphHash: string
  fencingToken: number
  writerId?: string | null
  valueClass?: DataContributionValueClass | null
  valueEvidence?: unknown
  judgeReady?: boolean
}) {
  if (!workId || !sha256Pattern.test(input.graphHash) || !Number.isSafeInteger(input.fencingToken)) fail(422, 'DATA_CONTRIBUTION_EVIDENCE_INVALID', '正式数据身份无效')
  const work = await tx.dataContributionWork.findUnique({ where: { id: workId } })
  if (!work) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  if (work.status === 'ACCEPTED') return tx.dataContributionWork.findUniqueOrThrow({ where: { id: work.id } })
  if (['REJECTED', 'REVOKED'].includes(work.status)) fail(409, 'DATA_CONTRIBUTION_TERMINAL', '数据贡献已结束，不能再次采用')
  if (work.sourceKind === 'HACK' && input.valueClass !== 'HACK') fail(422, 'DATA_HACK_VALUE_CLASS_REQUIRED', 'Hack 数据必须以 HACK 价值类型采用')
  await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${work.problemId} FOR UPDATE`
  const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: work.problemId, slot: 'STABLE' } }, select: { graphHash: true, fencingToken: true, writerGateClosed: true } })
  if (!slot || slot.graphHash !== input.graphHash || slot.fencingToken !== input.fencingToken || slot.writerGateClosed) {
    await tx.dataContributionWork.update({ where: { id: work.id }, data: { status: 'WAITING_STABLE' } })
    fail(409, 'DATA_CONTRIBUTION_STABLE_STALE', '正式测试数据已变化或正在更新，请重新校验')
  }
  if (input.judgeReady === false) {
    await tx.dataContributionWork.update({ where: { id: work.id }, data: { status: 'WAITING_JUDGE' } })
    fail(409, 'DATA_CONTRIBUTION_JUDGE_NOT_READY', '评测环境尚未就绪，贡献已保留待处理')
  }
  const state = await tx.dataContributionFillState.upsert({
    where: { problemId_scopeKey: { problemId: work.problemId, scopeKey: work.baseScopeKey } },
    update: {},
    create: { problemId: work.problemId, scopeKey: work.baseScopeKey, fullCapacity: work.baseScopeKey.startsWith('acm:') ? 100 : 10 },
  })
  const priorBaseAccepted = await tx.dataContributionWork.count({ where: { problemId: work.problemId, baseScopeKey: work.baseScopeKey, status: 'ACCEPTED', valueClass: 'BASE' } })
  if (input.valueClass && input.valueClass !== 'BASE' && !state.firstFullAt) fail(409, 'DATA_CONTRIBUTION_BASE_NOT_FULL', '正式数据容量尚未填满，当前只能提交基础数据')
  if (input.valueClass === 'BASE' && state.firstFullAt) fail(409, 'DATA_CONTRIBUTION_CAP_REACHED', '该数据范围的基础数据容量已满')
  if (work.baseScopeKey.startsWith('oi:') && input.valueClass === 'BASE') {
    const totalBase = await tx.dataContributionWork.count({ where: { problemId: work.problemId, status: 'ACCEPTED', valueClass: 'BASE' } })
    if (totalBase >= 150) fail(409, 'DATA_CONTRIBUTION_GLOBAL_CAP_REACHED', '该 OI 题目的基础数据贡献总容量已满')
  }
  const now = new Date()
  const firstFullAt = state.firstFullAt || (priorBaseAccepted + 1 >= state.fullCapacity ? now : null)
  const valueClass = input.valueClass || (state.firstFullAt ? null : 'BASE')
  if (!valueClass) {
    await tx.dataContributionWork.update({ where: { id: work.id }, data: { status: 'WAITING_VALUE_EVIDENCE', valueEvidence: input.valueEvidence === undefined ? Prisma.JsonNull : input.valueEvidence as Prisma.InputJsonValue } })
    fail(409, 'WAITING_VALUE_EVIDENCE', '容量已满，需要明确增强或 Hack 类型及核验证据')
  }
  const evidence = jsonObject(input.valueEvidence)
  if (valueClass === 'ENHANCED' || valueClass === 'HACK') {
    const evaluation = await tx.dataContributionEvaluation.findFirst({ where: {
      workId: work.id, problemId: work.problemId, newStableGraphHash: input.graphHash,
      valueType: valueClass, verificationVerdict: 'PASSED',
    }, orderBy: { createdAt: 'desc' } })
    if (!evaluation || (valueClass === 'HACK' && evaluation.reasonCode !== 'OLD_AC_NEW_WA')) {
      await tx.dataContributionWork.update({ where: { id: work.id }, data: { status: 'WAITING_VALUE_EVIDENCE', valueEvidence: input.valueEvidence === undefined ? Prisma.JsonNull : input.valueEvidence as Prisma.InputJsonValue } })
      fail(409, 'WAITING_VALUE_EVIDENCE', '增强或 Hack 必须先完成与当前正式数据匹配的核验证据')
    }
  }
  const problem = await tx.problem.findUniqueOrThrow({ where: { id: work.problemId }, select: { difficulty: true, difficultyStatus: true } })
  const difficulty = dataDifficultyMultiplier(problem.difficultyStatus, problem.difficulty)
  const effectiveClass = valueClass as DataContributionValueClass
  const score = dataContributionScore(effectiveClass, difficulty)
  const acceptedAt = now
  const dedupeKey = `data:v2:work:${work.id}:accepted`
  const event = work.contributorUserId ? await tx.contributionEvent.upsert({
    where: { dedupeKey }, update: {}, create: {
      actorUserId: work.contributorUserId,
      type: `data_${effectiveClass.toLowerCase()}`,
      sourceType: 'data_contribution_work', sourceId: work.id, score,
      ruleCode: DATA_CONTRIBUTION_RULE_CODE, ruleVersion: DATA_CONTRIBUTION_RULE_VERSION,
      dedupeKey, status: 'accepted', occurredAt: acceptedAt, acceptedAt,
      evidence: {
        problemId: work.problemId, inputSha256: work.inputSha256, outputSha256: work.outputSha256,
        valueClass: effectiveClass, baseScore: DATA_BASE_SCORE, difficulty: difficulty.label,
        difficultyNumerator: difficulty.numerator, difficultyDenominator: difficulty.denominator,
        score, graphHash: input.graphHash, fencingToken: input.fencingToken,
        writerId: input.writerId || null, valueEvidence: input.valueEvidence || null,
        rewardCarits: '0', organizationRewardCarits: '0',
      },
    },
  }) : null
  await tx.dataContributionWork.update({ where: { id: work.id }, data: {
    status: 'ACCEPTED', acceptedSlot: 'STABLE', acceptedGraphHash: input.graphHash,
    acceptedFencingToken: input.fencingToken, acceptedWriterId: input.writerId || null,
    valueClass: effectiveClass, valueEvidence: input.valueEvidence === undefined ? Prisma.JsonNull : input.valueEvidence as Prisma.InputJsonValue, acceptedAt,
    creditedContributionId: event?.id ?? null,
  } })
  await tx.dataContributionFillState.update({ where: { id: state.id }, data: {
    firstJudgeReadyAt: state.firstJudgeReadyAt || now, firstFullAt,
    firstFullGraphHash: firstFullAt && !state.firstFullAt ? input.graphHash : state.firstFullGraphHash,
    firstFullFencingToken: firstFullAt && !state.firstFullAt ? input.fencingToken : state.firstFullFencingToken,
    baseCreditedDistinct: { increment: effectiveClass === 'BASE' ? 1 : 0 },
    lastSettledGraphHash: input.graphHash, lastSettledFence: input.fencingToken, revision: { increment: 1 },
  } })
  if (event && work.attributionOrganizationId) await tx.organizationContributionAttribution.upsert({
    where: { contributionId: event.id }, update: {}, create: { contributionId: event.id, organizationId: work.attributionOrganizationId, reason: 'data_contribution_v2', evidence: { workId: work.id } },
  })
  return tx.dataContributionWork.findUniqueOrThrow({ where: { id: work.id } })
}

export async function recordDataContributionEvaluation(tx: Prisma.TransactionClient, input: {
  workId: string; problemId: number; beforeStableGraphHash: string; newStableGraphHash: string
  valueType: 'NONE' | 'ENHANCED' | 'HACK'; reasonCode: string; verificationVerdict: 'PASSED' | 'FAILED' | 'INCOMPLETE'
  ruleVersion?: string; corpusRevisionId?: string; featureDefinitionHash?: string; oldRunEvidenceHash?: string; newCaseRunEvidenceHash?: string
}) {
  if (input.valueType === 'HACK' && input.reasonCode !== 'OLD_AC_NEW_WA') fail(422, 'DATA_HACK_EVIDENCE_INVALID', 'Hack 必须提供旧集通过、新数据失败的证据')
  if (input.verificationVerdict !== 'PASSED' && input.valueType !== 'NONE') fail(409, 'DATA_VALUE_EVIDENCE_INCOMPLETE', '增强价值证据尚未通过核验')
  return tx.dataContributionEvaluation.create({ data: {
    workId: input.workId, problemId: input.problemId, beforeStableGraphHash: input.beforeStableGraphHash,
    newStableGraphHash: input.newStableGraphHash, valueType: input.valueType, reasonCode: input.reasonCode,
    verificationVerdict: input.verificationVerdict, ruleVersion: input.ruleVersion || DATA_CONTRIBUTION_RULE_CODE,
    corpusRevisionId: input.corpusRevisionId, featureDefinitionHash: input.featureDefinitionHash,
    oldRunEvidenceHash: input.oldRunEvidenceHash, newCaseRunEvidenceHash: input.newCaseRunEvidenceHash,
    completedAt: input.verificationVerdict === 'PASSED' ? new Date() : null,
  } })
}

export async function settleFirstDifficultyConfirmation(tx: Prisma.TransactionClient, input: { problemId: number; evaluationId: number; level: string }) {
  const difficulty = dataDifficultyMultiplier('CONFIRMED', input.level)
  const anchor = await tx.dataDifficultySettlementAnchor.upsert({
    where: { problemId: input.problemId }, update: {}, create: {
      problemId: input.problemId, firstConfirmedEvaluationId: input.evaluationId, firstConfirmedLevel: input.level,
      multiplierNumerator: difficulty.numerator, multiplierDenominator: difficulty.denominator,
    },
  })
  const events = await tx.contributionEvent.findMany({ where: { sourceType: 'data_contribution_work', status: 'accepted', revokedAt: null }, select: { id: true, actorUserId: true, sourceId: true, score: true, evidence: true, occurredAt: true } })
  for (const event of events) {
    const evidence = jsonObject(event.evidence)
    if (Number(evidence.problemId) !== input.problemId) continue
    const baseScore = Number(evidence.baseScore)
    const valueClass = evidence.valueClass === 'HACK' ? 4 : evidence.valueClass === 'ENHANCED' ? 2 : 1
    if (!Number.isFinite(baseScore)) continue
    const expected = Math.ceil(baseScore * valueClass * difficulty.numerator / difficulty.denominator)
    const delta = expected - event.score
    if (delta <= 0) continue
    await tx.contributionEvent.upsert({ where: { dedupeKey: `data:v2:difficulty-comp:${event.id}:${input.evaluationId}` }, update: {}, create: {
      actorUserId: event.actorUserId, type: 'data_difficulty_compensation', sourceType: 'data_contribution_work', sourceId: event.sourceId,
      score: delta, ruleCode: DATA_CONTRIBUTION_RULE_CODE, ruleVersion: DATA_CONTRIBUTION_RULE_VERSION,
      dedupeKey: `data:v2:difficulty-comp:${event.id}:${input.evaluationId}`, status: 'accepted', occurredAt: new Date(), acceptedAt: new Date(),
      evidence: { problemId: input.problemId, sourceEventId: event.id, firstConfirmedEvaluationId: input.evaluationId, delta, baseScore, multiplierNumerator: difficulty.numerator, multiplierDenominator: difficulty.denominator, rewardCarits: '0', organizationRewardCarits: '0' },
    } })
  }
  return anchor
}

export async function submitDataContributionWork(user: JwtPayload, input: Omit<Parameters<typeof createDataContributionWork>[1], 'contributorUserId'>) {
  await requireProblemCapability(user, String(input.problemId), 'data.submit')
  return prisma.$transaction(async tx => createDataContributionWork(tx, { ...input, contributorUserId: user.userId }))
}

export async function acceptDataContributionWorkByManager(user: JwtPayload, workId: string, input: Parameters<typeof acceptDataContributionWork>[2]) {
  const work = await prisma.dataContributionWork.findUnique({ where: { id: workId }, select: { problemId: true } })
  if (!work) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  await requireProblemManager(user, String(work.problemId))
  return prisma.$transaction(tx => acceptDataContributionWork(tx, workId, input))
}

export async function recordDataContributionEvaluationByManager(user: JwtPayload, workId: string, input: Omit<Parameters<typeof recordDataContributionEvaluation>[1], 'workId' | 'problemId'>) {
  const work = await prisma.dataContributionWork.findUnique({ where: { id: workId }, select: { problemId: true } })
  if (!work) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  await requireProblemManager(user, String(work.problemId))
  return prisma.$transaction(tx => recordDataContributionEvaluation(tx, { ...input, workId, problemId: work.problemId }))
}

export async function submitDataUploadBatch(user: JwtPayload, input: Omit<Parameters<typeof createDataUploadBatch>[1], 'uploaderUserId'>) {
  await requireProblemCapability(user, String(input.problemId), 'data.submit')
  return prisma.$transaction(tx => createDataUploadBatch(tx, { ...input, uploaderUserId: user.userId }))
}

export async function getDataContributionSummaryForUser(user: JwtPayload, problemId: number) {
  await requireProblemCapability(user, String(problemId), 'data.read.mine')
  return getDataContributionSummary(problemId, user.userId)
}

export async function getDataContributionSummary(problemId: number, contributorUserId?: number) {
  const [works, states] = await Promise.all([
    prisma.dataContributionWork.findMany({ where: { problemId, ...(contributorUserId === undefined ? {} : { contributorUserId }) }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, inputSha256: true, status: true, valueClass: true, contributorUserId: true, acceptedAt: true, creditedContributionId: true } }),
    prisma.dataContributionFillState.findMany({ where: { problemId }, orderBy: { scopeKey: 'asc' } }),
  ])
  return { works, states }
}
