import crypto from 'node:crypto'
import { Prisma, type DataContributionWork } from '@prisma/client'
import { prisma } from '../../../prisma'
import type { JwtPayload } from '@oi-manager/shared'
import { acquireProblemMutationLock } from '../../problem/problem.testset-slot.service'
import { getSlotJudgeReadiness } from '../../problem/problem.judge-readiness.service'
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
  const valueMultiplier = valueClass === 'HACK' || valueClass === 'ENHANCED' ? 2 : 1
  return Math.ceil(DATA_BASE_SCORE * valueMultiplier * difficulty.numerator / difficulty.denominator)
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

async function contributionSourceEvidence(tx: Prisma.TransactionClient, work: DataContributionWork) {
  if (work.sourceKind === 'UPLOAD') {
    const operation = await tx.testdataOperation.findFirst({ where: { id: work.sourceRef, problemId: work.problemId, kind: 'IMPORT', state: 'SUCCEEDED', actorUserId: String(work.contributorUserId) } })
    const meta = jsonObject(operation?.metadata)
    const files = Array.isArray(meta.files) ? meta.files.map(jsonObject) : []
    const input = files.find(file => file.sha256 === work.inputSha256 && typeof file.filename === 'string' && file.filename.endsWith('.in'))
    const stem = input ? String(input.filename).slice(0, -3) : null
    const output = files.find(file => file.sha256 === work.outputSha256 && [stem + '.out', stem + '.ans'].includes(String(file.filename)))
    if (!operation || !input || !output || meta.source === 'sample') fail(409, 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED', '未找到本人已完成上传的对应输入和答案')
    return { sourceOperationId: operation.id, actorUserId: operation.actorUserId, sourceManifestHash: String(meta.manifestHash || operation.requestHash) }
  }
  const candidate = await tx.testcaseCandidate.findFirst({ where: { id: work.sourceRef, problemId: work.problemId, inputSha256: work.inputSha256, outputSha256: work.outputSha256, status: 'PROMOTED' } })
  if (!candidate || candidateDataContributionSource(candidate.source) !== work.sourceKind
      || (work.sourceKind !== 'ADMIN_IMPORT' && candidate.createdBy !== String(work.contributorUserId))) fail(409, 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED', '未找到属于原贡献者的已晋升候选数据')
  if (work.sourceKind === 'ADMIN_IMPORT') {
    if (work.contributorUserId !== null) fail(409, 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED', '管理导入不得冒领个人贡献')
    const importer = await tx.user.findFirst({ where: { id: Number(candidate.createdBy), role: { in: ['platform_admin', 'super_admin'] } }, select: { id: true } })
    if (!importer) fail(409, 'DATA_CONTRIBUTION_SOURCE_UNVERIFIED', '管理导入缺少可验证的管理者来源')
  }
  return { candidateId: candidate.id, actorUserId: candidate.createdBy, promotedGraphHash: candidate.promotedGraphHash }
}

async function verifiedContributionValue(tx: Prisma.TransactionClient, work: DataContributionWork): Promise<{ valueClass: DataContributionValueClass; verified: boolean; evidence: { beforeGraphHash: string; evidenceHash: string; [key: string]: unknown } }> {
  const candidate = work.sourceKind === 'UPLOAD' ? null : await tx.testcaseCandidate.findUnique({ where: { id: work.sourceRef }, include: { HackAttempt: true } })
  const evidence = { beforeGraphHash: candidate?.baseGraphHash || '', evidenceHash: '' }
  if (work.sourceKind === 'HACK') {
    const hack = candidate?.HackAttempt
    const verified = Boolean(hack && hack.problemId === work.problemId && hack.userId === work.contributorUserId && hack.finishedAt
      && hack.baselineResult === 'Accepted' && hack.candidateResult === 'Wrong Answer'
      && hack.inputSha256 === work.inputSha256 && hack.outputSha256 === work.outputSha256)
    return { valueClass: 'HACK', verified, evidence: { ...evidence, evidenceHash: crypto.createHash('sha256').update(JSON.stringify(hack || {})).digest('hex'), hackAttemptId: hack?.id } }
  }
  if (candidate) {
    const run = await tx.candidateEvaluationRun.findFirst({ where: { candidateId: candidate.id, problemId: String(work.problemId), status: 'succeeded', finishedAt: { not: null }, corpusRevisionId: candidate.corpusRevisionId }, orderBy: { finishedAt: 'desc' } })
    const evaluation = jsonObject(jsonObject(candidate.selectionOutcome).evaluation)
    const clusters = Array.isArray(evaluation.clusters) ? evaluation.clusters.map(jsonObject) : []
    const proven = Boolean(run && candidate.killVectorObjectId && candidate.marginalValue > 0 && candidate.currentValue > 0
      && clusters.some(cluster => Array.isArray(cluster.killedCaseKeys) && cluster.killedCaseKeys.includes('candidate'))
      && evaluation.holdoutComplete !== false && !await tx.candidateEvaluationRun.count({ where: { candidateId: candidate.id, status: { in: ['queued', 'running'] } } }))
    if (proven) return { valueClass: 'ENHANCED', verified: true, evidence: { ...evidence, evidenceHash: crypto.createHash('sha256').update(JSON.stringify({ runId: run!.id, candidateId: candidate.id, evaluation })).digest('hex'), candidateEvaluationRunId: run!.id } }
  }
  return { valueClass: 'BASE', verified: true, evidence }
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
  const problem = await tx.problem.findUnique({ where: { id: input.problemId }, select: { id: true, status: true, problemType: true, libraryScope: true, targetPendingTransferId: true, migratedToProblemId: true } })
  if (problem?.libraryScope === 'personal' || problem?.targetPendingTransferId || problem?.migratedToProblemId) fail(403, 'PRIVATE_CONTRIBUTION_INELIGIBLE', '该题目不能登记公共贡献')
  if (!problem) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  if (input.contributorUserId) {
    const actor = await tx.user.findUnique({ where: { id: input.contributorUserId }, select: { id: true, status: true, role: true } })
    if (!actor || actor.status !== 'active') fail(403, 'DATA_CONTRIBUTOR_INACTIVE', '贡献者账号不可用')
    if (['platform_admin', 'super_admin'].includes(actor.role) && input.sourceKind !== 'ADMIN_IMPORT') fail(403, 'DATA_CONTRIBUTOR_ADMIN_SOURCE_REQUIRED', '平台管理操作必须使用管理导入来源')
    if (input.sourceKind === 'ADMIN_IMPORT' && !['platform_admin', 'super_admin'].includes(actor.role)) fail(403, 'DATA_ADMIN_IMPORT_FORBIDDEN', '管理导入只能由平台管理员执行')
  }
  input = { ...input, inputSha256: input.inputSha256.toLowerCase(), outputSha256: input.outputSha256.toLowerCase() }
  let frozenMembership: { id: number; memberRole: string | null } | null = null
  if (input.attributionOrganizationId) {
    const organization = await tx.organization.findUnique({ where: { id: input.attributionOrganizationId }, select: { id: true, status: true, type: true } })
    if (!organization || organization.status !== 'active' || !['school', 'training_institution', 'coach_studio'].includes(organization.type)) fail(422, 'CONTRIBUTION_ORGANIZATION_INVALID', '贡献归属组织不可用')
    if (!input.contributorUserId) fail(403, 'CONTRIBUTION_MEMBERSHIP_REQUIRED', '只能归属本人有效加入的组织')
    frozenMembership = await tx.organizationMembership.findFirst({ where: { organizationId: input.attributionOrganizationId, userId: input.contributorUserId, status: 'active' }, select: { id: true, memberRole: true } })
    if (!frozenMembership) fail(403, 'CONTRIBUTION_MEMBERSHIP_REQUIRED', '只能归属本人有效加入的组织')
  }
  // Serialize the same problem/input pair before the duplicate lookup. The database
  // intentionally keeps duplicate submissions auditable, so this lock is the race guard.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`data-work:${input.problemId}:${input.inputSha256}`}, 0)) IS NULL AS locked`
  // Duplicate submissions remain auditable, but an already accepted/revoked work owns the content.
  const previous = await tx.dataContributionWork.findFirst({
    where: { problemId: input.problemId, inputSha256: input.inputSha256, status: { in: ['SUBMITTED', 'ACCEPTED', 'WAITING_VALUE_EVIDENCE', 'WAITING_STABLE', 'WAITING_JUDGE'] } },
    orderBy: { createdAt: 'asc' },
  })
  if (previous) {
    if (previous.contributorUserId !== input.contributorUserId) fail(409, 'DATA_CONTRIBUTION_DUPLICATE', '该数据已登记，无需重复提交')
    return { work: previous, duplicateOf: previous.id }
  }
  const work = await tx.dataContributionWork.create({ data: {
    problemId: input.problemId,
    inputSha256: input.inputSha256,
    outputSha256: input.outputSha256,
    contributorUserId: input.contributorUserId ?? null,
    attributionOrganizationId: input.attributionOrganizationId ?? null,
    sourceKind: input.sourceKind,
    sourceRef: input.sourceRef.trim(),
    submissionIntentId: input.submissionIntentId ?? null,
    baseScopeKey: problem.problemType === 'oi' ? 'oi:pending' : 'acm:0',
    status: 'SUBMITTED',
    valueEvidence: {
      attributionOrganizationId: input.attributionOrganizationId ?? null,
      contributorUserId: input.contributorUserId ?? null,
      attributionVerifiedAt: new Date().toISOString(),
      attributionSnapshot: {
        organizationId: input.attributionOrganizationId ?? null,
        contributorUserId: input.contributorUserId ?? null,
        membershipId: frozenMembership?.id ?? null,
        memberRole: frozenMembership?.memberRole ?? null,
        verifiedAt: new Date().toISOString(),
        frozenAtSubmission: true,
      },
    },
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
  if (input.organizationSnapshotId && !await tx.organizationMembership.findFirst({ where: { organizationId: input.organizationSnapshotId, userId: input.uploaderUserId, status: 'active', Organization: { status: 'active' } }, select: { id: true } })) fail(403, 'CONTRIBUTION_MEMBERSHIP_REQUIRED', '只能归属本人有效加入的组织')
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
    where: { problemId: input.problemId, sourceKind: { in: ['CANDIDATE', 'GENERATOR', 'HACK', 'ADMIN_IMPORT'] }, sourceRef: input.candidateId },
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
      ...jsonObject(created.work.valueEvidence),
      source: 'candidate_promotion',
      evolvingGraphHash: input.graphHash,
      candidateId: input.candidateId,
      note: '候选数据已收录，待合入正式测试数据后结算贡献',
    },
  } })
}

// 等待是事务结果，不能在事务内部抛错撤销刚写入的状态。
export async function acceptDataContributionWork(tx: Prisma.TransactionClient, workId: string, _input: Record<string, never> = {}) {
  const found = await tx.dataContributionWork.findUnique({ where: { id: workId } })
  if (!found) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  await acquireProblemMutationLock(tx, found.problemId)
  await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${found.problemId} FOR UPDATE`
  let work = await tx.dataContributionWork.findUniqueOrThrow({ where: { id: workId } })
  if (work.status === 'ACCEPTED') return work
  if (['REJECTED', 'REVOKED'].includes(work.status)) fail(409, 'DATA_CONTRIBUTION_TERMINAL', '数据贡献已结束，不能再次采用')
  const waiting = async (status: 'WAITING_STABLE' | 'WAITING_JUDGE' | 'WAITING_VALUE_EVIDENCE') => tx.dataContributionWork.update({ where: { id: work.id }, data: { status } })
  const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: work.problemId, slot: 'STABLE' } } })
  if (!slot || slot.writerGateClosed) return waiting('WAITING_STABLE')
  const duplicate = await tx.dataContributionWork.findFirst({ where: { problemId: work.problemId, inputSha256: work.inputSha256, status: 'ACCEPTED', id: { not: work.id } }, select: { id: true } })
  if (duplicate) fail(409, 'DATA_CONTRIBUTION_DUPLICATE', '该数据已采用，无需重复结算')
  const priorEvidence = jsonObject(work.valueEvidence)
  const hasFrozenAttribution = Boolean(priorEvidence.attributionVerifiedAt || priorEvidence.attributionSnapshot)
  const membership = work.attributionOrganizationId && work.contributorUserId && !hasFrozenAttribution
    ? await tx.organizationMembership.findFirst({ where: { organizationId: work.attributionOrganizationId, userId: work.contributorUserId, status: 'active', Organization: { status: 'active' } }, select: { id: true, memberRole: true, relationType: true } })
    : null
  if (work.attributionOrganizationId && !hasFrozenAttribution && !membership) fail(403, 'CONTRIBUTION_MEMBERSHIP_REQUIRED', '贡献归属组织成员身份已失效，请核对归因')
  const identity = await contributionSourceEvidence(tx, work)
  const problemKind = await tx.problem.findUniqueOrThrow({ where: { id: work.problemId }, select: { problemType: true } })
  const pairWhere = { problemId: work.problemId, slot: 'STABLE' as const, source: { not: 'sample' }, InputObject: { problemId: work.problemId, sha256: work.inputSha256 }, OutputObject: { problemId: work.problemId, sha256: work.outputSha256 } }
  let baseScopeKey = 'acm:0'
  if (problemKind.problemType === 'oi') {
    const pair = await tx.problemTestSetSlotGroupCase.findFirst({ where: pairWhere, include: { Group: { include: { Subtask: true } } }, orderBy: [{ Group: { Subtask: { subtaskId: 'asc' } } }, { id: 'asc' }] })
    if (!pair) return waiting('WAITING_STABLE')
    baseScopeKey = `oi:subtask:${pair.Group.Subtask.subtaskId}`
  } else if (!await tx.problemTestSetSlotCase.findFirst({ where: pairWhere })) return waiting('WAITING_STABLE')
  work = await tx.dataContributionWork.update({ where: { id: work.id }, data: { baseScopeKey } })
  const readiness = await getSlotJudgeReadiness(work.problemId, 'STABLE', slot.fencingToken)
  if (!readiness.ready) return waiting('WAITING_JUDGE')
  const verified = await verifiedContributionValue(tx, work)
  const input = { graphHash: slot.graphHash, fencingToken: slot.fencingToken, writerId: null as string | null, valueClass: verified.valueClass, valueEvidence: { proofVersion: 1, attributionSnapshot: jsonObject(work.valueEvidence).attributionSnapshot || { organizationId: work.attributionOrganizationId, contributorUserId: work.contributorUserId, membershipId: membership ? membership.id : null, memberRole: membership ? membership.memberRole : null, verifiedAt: new Date().toISOString(), createdAt: work.createdAt.toISOString() }, ...identity, ...verified.evidence } }
  const state = await tx.dataContributionFillState.upsert({
    where: { problemId_scopeKey: { problemId: work.problemId, scopeKey: work.baseScopeKey } },
    update: {},
    create: { problemId: work.problemId, scopeKey: work.baseScopeKey, fullCapacity: problemKind.problemType === 'oi' ? 10 : 100 },
  })
  // 旧记录没有服务端范围证明时保守占用容量，JSON 缺失值也必须计入。
  const priorBaseAccepted = problemKind.problemType === 'oi'
    ? Number((await tx.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM "DataContributionWork"
        WHERE "problemId" = ${work.problemId} AND status = 'ACCEPTED' AND "valueClass" = 'BASE'
          AND ("baseScopeKey" = ${work.baseScopeKey} OR COALESCE("valueEvidence"->>'proofVersion', '') <> '1')`)[0].count)
    : await tx.dataContributionWork.count({ where: { problemId: work.problemId, status: 'ACCEPTED', valueClass: 'BASE' } })
  if (!state.firstFullAt && input.valueClass === 'ENHANCED') input.valueClass = 'BASE'
  if (input.valueClass && input.valueClass !== 'BASE' && !state.firstFullAt) fail(409, 'DATA_CONTRIBUTION_BASE_NOT_FULL', '正式数据容量尚未填满，当前只能提交基础数据')
  if (input.valueClass === 'BASE' && state.firstFullAt) return waiting('WAITING_VALUE_EVIDENCE')
  if (problemKind.problemType === 'oi' && input.valueClass === 'BASE') {
    const totalBase = await tx.dataContributionWork.count({ where: { problemId: work.problemId, status: 'ACCEPTED', valueClass: 'BASE' } })
    if (totalBase >= 150) fail(409, 'DATA_CONTRIBUTION_GLOBAL_CAP_REACHED', '该 OI 题目的基础数据贡献总容量已满')
  }
  if (priorBaseAccepted >= state.fullCapacity && !state.firstFullAt) {
    await tx.dataContributionFillState.update({ where: { id: state.id }, data: { firstFullAt: new Date(), baseCreditedDistinct: priorBaseAccepted } })
    return waiting('WAITING_VALUE_EVIDENCE')
  }
  const now = new Date()
  const firstFullAt = state.firstFullAt || (input.valueClass === 'BASE' && priorBaseAccepted + 1 >= state.fullCapacity ? now : null)
  const valueClass = input.valueClass || (state.firstFullAt ? null : 'BASE')
  if (!valueClass) return waiting('WAITING_VALUE_EVIDENCE')
  // 增强/Hack 结论直接重读 Judge 完成事实，历史人工评价不再作为通过证明。
  if ((valueClass === 'ENHANCED' || valueClass === 'HACK') && !verified.verified) return waiting('WAITING_VALUE_EVIDENCE')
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
    const valueClass = evidence.valueClass === 'HACK' || evidence.valueClass === 'ENHANCED' ? 2 : 1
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
  if (input.sourceKind === 'ADMIN_IMPORT') fail(403, 'DATA_ADMIN_IMPORT_MANAGED_ONLY', '管理导入只由已核验的候选晋升流程登记')
  return prisma.$transaction(async tx => createDataContributionWork(tx, { ...input, contributorUserId: user.userId }))
}

export async function acceptDataContributionWorkByManager(user: JwtPayload, workId: string, input: Record<string, never> = {}) {
  const work = await prisma.dataContributionWork.findUnique({ where: { id: workId }, select: { problemId: true } })
  if (!work) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  await requireProblemManager(user, String(work.problemId))
  const result = await prisma.$transaction(tx => acceptDataContributionWork(tx, workId, input), { timeout: 45_000 })
  const errors: Record<string, [string, string]> = { WAITING_STABLE: ['DATA_CONTRIBUTION_STABLE_STALE', '数据尚未合入正式测试数据，已保留待处理'], WAITING_JUDGE: ['DATA_CONTRIBUTION_JUDGE_NOT_READY', '评测环境尚未就绪，已保留待处理'], WAITING_VALUE_EVIDENCE: ['WAITING_VALUE_EVIDENCE', '尚未完成数据有效性核验，已保留待处理'] }
  const error = errors[result.status]
  if (error) fail(409, error[0], error[1])
  return result
}

export async function recordDataContributionEvaluationByManager(user: JwtPayload, workId: string, _input: Record<string, never> = {}) {
  const work = await prisma.dataContributionWork.findUnique({ where: { id: workId } })
  if (!work) fail(404, 'DATA_CONTRIBUTION_NOT_FOUND', '数据贡献记录不存在')
  await requireProblemManager(user, String(work.problemId))
  return prisma.$transaction(async tx => {
    await acquireProblemMutationLock(tx, work.problemId)
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${work.problemId} FOR UPDATE`
    await contributionSourceEvidence(tx, work)
    const verified = await verifiedContributionValue(tx, work)
    if (!verified.verified || verified.valueClass === 'BASE') fail(409, 'DATA_VALUE_EVIDENCE_INCOMPLETE', '尚无完成的增强或 Hack 核验任务')
    const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: work.problemId, slot: 'STABLE' } } })
    if (!slot || slot.writerGateClosed) fail(409, 'DATA_CONTRIBUTION_STABLE_STALE', '正式数据尚未就绪')
    return recordDataContributionEvaluation(tx, { workId, problemId: work.problemId,
      beforeStableGraphHash: verified.evidence.beforeGraphHash, newStableGraphHash: slot.graphHash,
      valueType: verified.valueClass, reasonCode: verified.valueClass === 'HACK' ? 'OLD_AC_NEW_WA' : 'JUDGE_CANDIDATE_VALUE',
      verificationVerdict: 'PASSED', ruleVersion: 'judge_evidence_v1', newCaseRunEvidenceHash: verified.evidence.evidenceHash,
    })
  })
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

/**
 * 正式数据（STABLE）更新生效后，自动扫描本题待采用的候选贡献记录并幂等完成结算。
 * 单条记录仍在等待条件或已超容量时不中断同批其他有效候选的结算。
 */
export async function settleProblemPendingContributions(problemId: number) {
  if (!Number.isSafeInteger(problemId) || problemId <= 0) return { scanned: 0, accepted: 0 }
  const pendingWorks = await prisma.dataContributionWork.findMany({
    where: {
      problemId,
      status: { in: ['SUBMITTED', 'WAITING_STABLE', 'WAITING_JUDGE', 'WAITING_VALUE_EVIDENCE'] },
    },
    orderBy: { createdAt: 'asc' },
    take: 200,
    select: { id: true },
  })
  let accepted = 0
  for (const row of pendingWorks) {
    try {
      const settled = await prisma.$transaction(tx => acceptDataContributionWork(tx, row.id), { timeout: 45_000 })
      if (settled.status === 'ACCEPTED') accepted += 1
    } catch (error) {
      if (!(error instanceof DataContributionV2Error)) {
        // 非业务阻断异常不向上抛出，避免影响已完成的正式数据切换主流程
      }
    }
  }
  return { scanned: pendingWorks.length, accepted }
}
