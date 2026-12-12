import crypto from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canModifyProblem, isPlatformManager, personalProblemOwner, problemLibraryKey, type ProblemAccessRecord } from './problem.access'
import { getBasicEvaluationReadiness, getLocalJudgeReadiness } from './problem.judge-readiness.service'
import { assertPlatformPublication, collectPlatformEvaluatorChecks, PlatformQualificationError } from './problem-platform-qualification.service'
import { getProblemReleaseQualityView, hasPassedCurrentReleaseQuality, triggerProblemReleaseQualityCheck } from './problem-release-quality.service'
import { freezeAdmissionAssets, prepareAdmissionCandidate } from './platform-admission-copy.service'
import { captureQualificationDependencies, qualificationDependenciesMatch } from './problem-platform-identity'
import { loadTestSetSlotSpec } from './problem.testset-slot.service'
import { hashQualityEvidence } from './problem.quality-hash'
import logger from '../../lib/logger'

const ACTIVE_STATUSES = ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'] as const
const ADMISSION_STATUSES = ['NOT_APPLIED', 'SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING', 'APPROVED', 'REJECTED', 'WITHDRAWN'] as const

export const ADMISSION_STATUS_LABELS: Record<string, string> = {
  NOT_APPLIED: '未申请',
  SUBMITTED: '待审核',
  REVIEWING: '审核中',
  NEEDS_WORK: '待修改',
  QUALIFYING: '收录处理中',
  APPROVED: '已收录',
  REJECTED: '已拒绝',
  WITHDRAWN: '已撤回',
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  platform_admission_created: '提交收录申请',
  platform_admission_submitted: '修改后重新提交',
  platform_admission_advance: '开始审核',
  platform_admission_request_changes: '退回修改',
  platform_admission_reject: '拒绝申请',
  platform_admission_preparing: '开始复制并校验题目资产',
  platform_admission_qualified: '更新平台收录检查进度',
  platform_admission_approved: '审核通过并收录至平台题库',
  platform_admission_withdrawn: '申请人撤回申请',
}

type AdmissionStatus = typeof ADMISSION_STATUSES[number]
export class PlatformAdmissionError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly data?: unknown) { super(message) }
}
function fail(statusCode: number, code: string, message: string, data?: unknown): never { throw new PlatformAdmissionError(statusCode, code, message, data) }
function requirePlatformManager(user: JwtPayload) { if (!isPlatformManager(user.accountRole)) fail(403, 'PLATFORM_MANAGER_REQUIRED', '仅平台管理员可以处理平台题收录') }
function idOf(value: unknown) { const id = Number(value); if (!Number.isSafeInteger(id) || id <= 0) fail(400, 'INVALID_PROBLEM_ID', '题目编号无效'); return id }

function normalizeScope(scope?: string | null): 'personal' | 'organization' {
  return scope === 'personal' ? 'personal' : 'organization'
}

function displayUserName(user?: { realName?: string | null; username?: string | null } | null): string | null {
  if (!user) return null
  return user.realName?.trim() || user.username || null
}

function extractAuthorDeclaration(evidence: unknown) {
  if (!evidence || typeof evidence !== 'object') return null
  const record = evidence as Record<string, unknown>
  const decl = (record.authorDeclaration && typeof record.authorDeclaration === 'object'
    ? record.authorDeclaration
    : record) as Record<string, unknown>
  const hasAny = 'authorName' in decl || 'contributors' in decl || 'organizationCredit' in decl || 'authorizationConfirmed' in decl
  if (!hasAny) return null
  return {
    authorName: typeof decl.authorName === 'string' && decl.authorName.trim() ? decl.authorName.trim() : null,
    contributors: typeof decl.contributors === 'string' && decl.contributors.trim() ? decl.contributors.trim() : null,
    organizationCredit: typeof decl.organizationCredit === 'string' && decl.organizationCredit.trim() ? decl.organizationCredit.trim() : null,
    authorizationConfirmed: Boolean(decl.authorizationConfirmed),
    confirmedAt: typeof decl.confirmedAt === 'string' ? decl.confirmedAt : null,
  }
}

function extractSourceSummary(row: any, includeStatements: boolean) {
  const snapshot = (row.snapshot && typeof row.snapshot === 'object' ? row.snapshot : {}) as Record<string, any>
  const frozenSource = row.Candidate?.frozenSnapshot?.source as Record<string, any> | undefined
  const summarySnap = (snapshot.sourceSummary && typeof snapshot.sourceSummary === 'object' ? snapshot.sourceSummary : {}) as Record<string, any>
  const sourceArchivedOrMissing = !row.SourceProblem || row.SourceProblem.status === 'archived'
  const tags: string[] = Array.isArray(summarySnap.tags)
    ? summarySnap.tags.map(String)
    : Array.isArray(frozenSource?.TagAssignments)
      ? frozenSource.TagAssignments.map((item: any) => item?.Tag?.name).filter(Boolean)
      : []
  const programs = Array.isArray(summarySnap.programs)
    ? summarySnap.programs.map((item: any) => ({
      kind: String(item.kind || ''),
      active: Boolean(item.active),
      name: typeof item.name === 'string' ? item.name : null,
    }))
    : []
  const statements = includeStatements
    ? (Array.isArray(frozenSource?.ProblemStatement)
      ? frozenSource.ProblemStatement.filter((st: any) => st?.isVisible !== false).map((st: any) => ({
        id: String(st.id || ''),
        type: String(st.type || 'statement'),
        language: String(st.language || 'zh'),
        format: String(st.format || 'markdown'),
        content: typeof st.content === 'string' ? st.content : null,
        fileUrl: typeof st.fileUrl === 'string' ? st.fileUrl : null,
      }))
      : frozenSource?.description
        ? [{ id: 'legacy-description', type: 'statement', language: 'zh', format: 'markdown', content: String(frozenSource.description), fileUrl: frozenSource.statementPdfUrl || null }]
        : [])
    : undefined
  return {
    difficulty: typeof summarySnap.difficulty === 'string' ? summarySnap.difficulty : (frozenSource?.difficulty ?? null),
    tags,
    judgeMode: (summarySnap.judgeMode === 'oi' ? 'oi' : 'acm') as 'acm' | 'oi',
    formalCaseCount: Number(summarySnap.formalCaseCount ?? 0) || 0,
    sampleCount: Number(summarySnap.sampleCount ?? 0) || 0,
    programs,
    releaseQualityPassed: Boolean(summarySnap.releaseQualityPassed),
    sourceArchivedOrMissing,
    ...(includeStatements ? { statements } : {}),
  }
}

function serialize(row: any, options?: { includeStatements?: boolean; history?: Array<{ id: string; action: string; actorName: string | null; note: string | null; status: string | null; createdAt: Date }> }) {
  const snapshotScope = (row.snapshot as Record<string, any> | null)?.libraryScope
  const sourceLibraryScope = normalizeScope(row.SourceProblem?.libraryScope ?? snapshotScope)
  return {
    id: row.id, sourceProblemId: row.sourceProblemId, applicantUserId: row.applicantUserId, organizationId: row.organizationId,
    status: row.status, revision: row.revision, requestReason: row.requestReason, evidence: row.evidence, snapshot: row.snapshot,
    reviewNote: row.reviewNote, reviewedById: row.reviewedById, reviewedAt: row.reviewedAt, approvedProblemId: row.approvedProblemId,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    sourceLibraryScope,
    applicant: row.Applicant ? { id: row.Applicant.id, username: row.Applicant.username, realName: row.Applicant.realName ?? null } : null,
    reviewer: row.ReviewedBy ? { id: row.ReviewedBy.id, username: row.ReviewedBy.username, realName: row.ReviewedBy.realName ?? null } : null,
    organization: row.Organization ? { id: row.Organization.id, name: row.Organization.name } : null,
    authorDeclaration: extractAuthorDeclaration(row.evidence),
    sourceSummary: extractSourceSummary(row, Boolean(options?.includeStatements)),
    ...(options?.history ? { history: options.history } : {}),
    approvedProblem: row.ApprovedProblem
      ? {
        id: row.ApprovedProblem.id,
        platform: row.ApprovedProblem.platform,
        problemId: row.ApprovedProblem.problemId,
        title: row.ApprovedProblem.title,
        status: row.ApprovedProblem.status,
        visibility: row.ApprovedProblem.visibility === 'public' ? 'public' as const : 'private' as const,
      }
      : null,
    candidate: row.Candidate ? { problemId: row.Candidate.targetProblemId, stage: row.Candidate.stage, snapshotHash: row.Candidate.snapshotHash, hasError: Boolean(row.Candidate.lastError) } : null,
    sourceProblem: row.SourceProblem ? { id: row.SourceProblem.id, platform: row.SourceProblem.platform, problemId: row.SourceProblem.problemId, title: row.SourceProblem.title, status: row.SourceProblem.status, updatedAt: row.SourceProblem.updatedAt } : undefined,
  }
}

export function canApplyForAdmission(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  if (problem.libraryScope === 'personal') return personalProblemOwner(user, problem)
  if (problem.libraryScope === 'school' || problem.libraryScope === 'organization') return canModifyProblem(user, problem)
  return false
}

const ADMISSION_INCLUDE = {
  Candidate: true,
  Applicant: { select: { id: true, username: true } },
  ReviewedBy: { select: { id: true, username: true } },
  Organization: { select: { id: true, name: true } },
  ApprovedProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, visibility: true } },
  SourceProblem: { select: { id: true, platform: true, problemId: true, title: true, status: true, visibility: true, updatedAt: true, libraryScope: true, organizationId: true, ownerId: true, personalOwnerUserId: true } },
} as const

async function loadAdmission(id: string) {
  const row = await prisma.platformProblemAdmission.findUnique({ where: { id }, include: ADMISSION_INCLUDE })
  if (!row) fail(404, 'PLATFORM_ADMISSION_NOT_FOUND', '平台收录申请不存在')
  return row
}

async function loadAdmissionHistory(admissionId: string) {
  const logs = await prisma.platformAuditLog.findMany({
    where: { targetType: 'PlatformProblemAdmission', targetId: admissionId },
    orderBy: { createdAt: 'desc' },
    take: 30,
  })
  const actorIds = [...new Set(logs.map(item => Number((item.metadata as any)?.actorUserId)).filter(id => Number.isSafeInteger(id) && id > 0))]
  const users = actorIds.length
    ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, username: true } })
    : []
  const userMap = new Map(users.map(item => [item.id, displayUserName(item)]))
  return logs.map(item => {
    const meta = (item.metadata && typeof item.metadata === 'object' ? item.metadata : {}) as Record<string, any>
    const actorId = Number(meta.actorUserId)
    return {
      id: String(item.id),
      action: AUDIT_ACTION_LABELS[item.action] || item.action,
      actorName: Number.isSafeInteger(actorId) ? (userMap.get(actorId) ?? null) : null,
      note: typeof meta.note === 'string' && meta.note.trim() ? meta.note.trim() : null,
      status: typeof meta.status === 'string' ? (ADMISSION_STATUS_LABELS[meta.status] || meta.status) : null,
      createdAt: item.createdAt,
    }
  })
}

async function assertApplicantAccess(user: JwtPayload, row: any) {
  if (isPlatformManager(user.accountRole)) return
  if (row.applicantUserId === user.userId && (row.organizationId ?? null) === (user.organizationId ?? null) && await prisma.problemTransfer.count({ where: { platformAdmissionId: row.id, actorUserId: user.userId } })) return
  if (!row.SourceProblem || !canApplyForAdmission(user, row.SourceProblem)) {
    fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', '无权查看或修改这条收录申请')
  }
}

function assertRevision(row: any, expectedRevision?: number) {
  if (expectedRevision === undefined) fail(428, 'PLATFORM_ADMISSION_VERSION_REQUIRED', '请先刷新收录申请，再执行操作')
  if (expectedRevision !== row.revision) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
}

function assertStatus(row: any, statuses: readonly AdmissionStatus[]) {
  if (!statuses.includes(row.status as AdmissionStatus)) fail(409, 'PLATFORM_ADMISSION_INVALID_STATE', `当前状态（${ADMISSION_STATUS_LABELS[row.status] || row.status}）不允许执行该操作`)
}

async function transition(
  row: { id: string; revision: number; status: string },
  user: JwtPayload,
  action: string,
  data: Prisma.PlatformProblemAdmissionUncheckedUpdateManyInput,
  auditNote?: string | null,
) {
  const result = await prisma.$transaction(async tx => {
    const changed = await tx.platformProblemAdmission.updateMany({ where: { id: row.id, revision: row.revision, status: row.status }, data: { ...data, revision: { increment: 1 } } })
    if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
    await tx.platformAuditLog.create({
      data: {
        action: `platform_admission_${action}`,
        targetType: 'PlatformProblemAdmission',
        targetId: row.id,
        metadata: {
          actorUserId: user.userId,
          previousRevision: row.revision,
          previousStatus: row.status,
          status: (data.status as string) || row.status,
          ...(auditNote ? { note: auditNote } : {}),
        },
      },
    })
    return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id: row.id }, include: ADMISSION_INCLUDE })
  })
  logger.audit('platform_admission_changed', { userId: String(user.userId), admissionId: row.id, action, revision: result.revision })
  return result
}

async function evaluateSourceAdmissionEligibility(
  user: JwtPayload,
  sourceProblemId: number,
  options?: { allowResubmitAdmissionId?: string },
) {
  const source = await prisma.problem.findUnique({
    where: { id: sourceProblemId },
    include: {
      Owner: { select: { id: true, username: true } },
      CreatedBy: { select: { id: true, username: true } },
      Organization: { select: { id: true, name: true } },
      ProblemStatement: { where: { isVisible: true }, select: { id: true } },
      TagAssignments: {
        where: { solutionVersionId: null, problemListEntryId: null, trainingRoundId: null, status: { not: 'REJECTED' } },
        include: { Tag: { select: { id: true, name: true, code: true } } },
      },
      ProblemHackConfig: true,
    },
  })
  if (!source) fail(404, 'SOURCE_PROBLEM_NOT_FOUND', '题目不存在')
  if (!['personal', 'school'].includes(source.libraryScope)) {
    fail(400, 'PLATFORM_PROBLEM_NOT_APPLICABLE', '仅个人题库或组织题库题目可以申请收录至平台题库')
  }
  if (!canApplyForAdmission(user, source)) {
    fail(403, 'PLATFORM_ADMISSION_FORBIDDEN', source.libraryScope === 'personal' ? '仅题目所有者可以申请收录个人题目' : '仅题目创建者或具备组织题目管理权限的成员可以申请收录')
  }

  const [basicReadiness, stableSpec, programs, releaseQualityPassed, latestAdmissions, applicantUser, duplicatePlatformProblem] = await Promise.all([
    getBasicEvaluationReadiness(sourceProblemId),
    loadTestSetSlotSpec(sourceProblemId, 'STABLE'),
    prisma.problemJudgeProgram.findMany({
      where: { problemId: sourceProblemId, status: 'active' },
      select: { kind: true, name: true, currentVersionId: true },
    }),
    hasPassedCurrentReleaseQuality(sourceProblemId),
    prisma.platformProblemAdmission.findMany({
      where: { sourceProblemId },
      include: ADMISSION_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.user.findUnique({ where: { id: user.userId }, select: { id: true, username: true } }),
    prisma.problem.findUnique({
      where: { libraryKey_platform_problemId: { libraryKey: problemLibraryKey('platform'), platform: source.platform, problemId: source.problemId } },
      select: { id: true, title: true },
    }),
  ])

  const judgeMode: 'acm' | 'oi' = stableSpec?.mode === 'oi' ? 'oi' : 'acm'
  const allCases = stableSpec
    ? (stableSpec.mode === 'acm' ? stableSpec.cases || [] : (stableSpec.subtasks || []).flatMap(s => s.groups.flatMap(g => g.cases)))
    : []
  const formalCaseCount = allCases.filter(item => item.source !== 'sample').length
  const sampleCount = allCases.filter(item => item.source === 'sample').length
  const statementCount = source.ProblemStatement.length + (source.ProblemStatement.length === 0 && source.description?.trim() ? 1 : 0)

  const activeAdmission = latestAdmissions.find(item => ACTIVE_STATUSES.includes(item.status as any) && item.id !== options?.allowResubmitAdmissionId) || null
  const approvedAdmission = latestAdmissions.find(item => item.status === 'APPROVED') || null
  const existingAdmission = latestAdmissions[0] || null

  const stdProgram = programs.find(item => item.kind === 'standard' && item.currentVersionId)
  const validatorProgram = programs.find(item => item.kind === 'validator' && item.currentVersionId)
  const classifierProgram = programs.find(item => item.kind === 'classifier' && item.currentVersionId)
  const generatorProgram = programs.find(item => item.kind === 'generator' && item.currentVersionId)

  const statusRequired = source.libraryScope === 'personal' ? source.status === 'active' : source.status === 'published'
  const willAllocatePlatformId = Boolean(duplicatePlatformProblem && source.platform === 'local')
  const externalDuplicate = Boolean(duplicatePlatformProblem && source.platform !== 'local')

  const baseHref = `/problems/${source.id}/manage`
  const blockingChecks = [
    {
      code: 'PROBLEM_PUBLISHED',
      label: '题目状态',
      passed: statusRequired,
      message: statusRequired
        ? (source.libraryScope === 'personal' ? '个人题目已启用' : '组织题目已发布')
        : (source.libraryScope === 'personal' ? '请先启用本题后再申请平台收录' : '请先在组织题库发布本题后再申请平台收录'),
      actionHref: statusRequired ? null : `${baseHref}?section=publish`,
    },
    {
      code: 'BASIC_JUDGE_READY',
      label: '基础配置与正式测试数据',
      passed: basicReadiness.basicReady && !basicReadiness.pending && formalCaseCount > 0,
      message: basicReadiness.pending
        ? '正式测试数据正在更新中，请稍候'
        : basicReadiness.basicReady && formalCaseCount > 0
          ? `基础评测已就绪（${formalCaseCount} 组正式测试点）`
          : '请先完善题面、评测规则、正式测试数据及答案检查方式',
      actionHref: basicReadiness.basicReady && !basicReadiness.pending && formalCaseCount > 0 ? null : `${baseHref}?section=publish`,
    },
    {
      code: 'STD_ACTIVE',
      label: '标准程序（STD）',
      passed: Boolean(stdProgram),
      message: stdProgram ? `已启用（${stdProgram.name}）` : '平台收录要求配置并启用标准程序（STD）',
      actionHref: stdProgram ? null : `${baseHref}?section=testdata&focus=standard`,
    },
    {
      code: 'VALIDATOR_ACTIVE',
      label: '输入检查程序（Validator）',
      passed: Boolean(validatorProgram),
      message: validatorProgram ? `已启用（${validatorProgram.name}）` : '平台收录要求配置并启用输入检查程序（Validator）',
      actionHref: validatorProgram ? null : `${baseHref}?section=testdata&focus=validator`,
    },
    ...(judgeMode === 'oi'
      ? [{
        code: 'CLASSIFIER_ACTIVE',
        label: '分组判定程序（Classifier）',
        passed: Boolean(classifierProgram),
        message: classifierProgram ? `已启用（${classifierProgram.name}）` : 'OI 赛制平台收录要求配置并启用分组判定程序（Classifier）',
        actionHref: classifierProgram ? null : `${baseHref}?section=testdata&focus=classifier`,
      }]
      : []),
    {
      code: 'RELEASE_QUALITY_PASSED',
      label: '发布前质量检查',
      passed: releaseQualityPassed,
      message: releaseQualityPassed ? '当前版本发布前质量检查已通过' : '请先在「检查与发布」完成当前版本的发布前质量检查并全部通过',
      actionHref: releaseQualityPassed ? null : `${baseHref}?section=publish`,
    },
    ...(externalDuplicate
      ? [{
        code: 'PLATFORM_PROBLEM_ID_CONFLICT',
        label: '平台题库去重检查',
        passed: false,
        message: `平台题库已存在相同来源题号（${source.platform.toUpperCase()} ${source.problemId}），不能重复收录`,
        actionHref: null,
      }]
      : []),
    ...(approvedAdmission
      ? [{
        code: 'ALREADY_ADMITTED',
        label: '收录记录检查',
        passed: false,
        message: `本题已收录至平台题库（平台题 #${approvedAdmission.approvedProblemId || ''}），无需重复申请`,
        actionHref: null,
      }]
      : []),
    ...(activeAdmission
      ? [{
        code: 'ACTIVE_ADMISSION_EXISTS',
        label: '进行中申请检查',
        passed: false,
        message: `本题已有进行中的收录申请（当前状态：${ADMISSION_STATUS_LABELS[activeAdmission.status] || activeAdmission.status}）`,
        actionHref: null,
      }]
      : []),
  ]

  const tags = source.TagAssignments.map(item => ({ id: item.Tag.id, name: item.Tag.name, slug: item.Tag.code }))
  const warningChecks = [
    {
      code: 'TAGS_CONFIGURED',
      label: '题目标签',
      passed: tags.length > 0,
      message: tags.length > 0 ? `已配置 ${tags.length} 个标签` : '尚未设置题目标签（建议补充，便于平台审核与分类）',
      actionHref: tags.length > 0 ? null : `${baseHref}?section=tags`,
    },
    {
      code: 'DIFFICULTY_SET',
      label: '题目难度',
      passed: Boolean(source.difficulty),
      message: source.difficulty ? `已设置难度（${source.difficulty}）` : '尚未设置题目难度（建议补充）',
      actionHref: source.difficulty ? null : `${baseHref}?section=tags`,
    },
    ...(willAllocatePlatformId
      ? [{
        code: 'LOCAL_ID_AUTO_ALLOCATE',
        label: '平台题号分配',
        passed: true,
        message: `平台题库已有题号 ${source.problemId}，审核通过复制收录时将自动分配新的平台题号`,
        actionHref: null,
      }]
      : []),
  ]

  const programSummary = [
    { kind: 'standard', active: Boolean(stdProgram), name: stdProgram?.name ?? null },
    { kind: 'validator', active: Boolean(validatorProgram), name: validatorProgram?.name ?? null },
    ...(judgeMode === 'oi' ? [{ kind: 'classifier', active: Boolean(classifierProgram), name: classifierProgram?.name ?? null }] : []),
    { kind: 'generator', active: Boolean(generatorProgram), name: generatorProgram?.name ?? null },
  ]

  const sourceSummary = {
    difficulty: source.difficulty ?? null,
    tags: tags.map(item => item.name),
    judgeMode,
    formalCaseCount,
    sampleCount,
    programs: programSummary,
    releaseQualityPassed,
    sourceArchivedOrMissing: source.status === 'archived',
  }

  return {
    source,
    sourceLibraryScope: normalizeScope(source.libraryScope),
    organizationId: source.organizationId ?? null,
    organizationName: source.Organization?.name ?? null,
    canApply: blockingChecks.every(item => item.passed),
    willAllocatePlatformId,
    problem: {
      id: source.id,
      platform: source.platform,
      problemId: source.problemId,
      title: source.title,
      status: source.status,
      difficulty: source.difficulty ?? null,
      tags,
      judgeMode,
      formalCaseCount,
      sampleCount,
      statementCount,
    },
    defaultAuthor: {
      applicantUserId: user.userId,
      applicantName: displayUserName(applicantUser) || user.username,
      applicantUsername: applicantUser?.username || user.username,
      ownerName: displayUserName(source.CreatedBy || source.Owner),
      ownerUsername: (source.CreatedBy || source.Owner)?.username ?? null,
      organizationName: source.Organization?.name ?? null,
    },
    existingAdmission: existingAdmission ? serialize(existingAdmission) : null,
    blockingChecks,
    warningChecks,
    sourceSummary,
    approvedAdmission,
    activeAdmission,
  }
}

export async function precheckPlatformAdmission(user: JwtPayload, sourceProblemIdInput: number) {
  const sourceProblemId = idOf(sourceProblemIdInput)
  const result = await evaluateSourceAdmissionEligibility(user, sourceProblemId)
  return {
    sourceProblemId: result.source.id,
    sourceLibraryScope: result.sourceLibraryScope,
    organizationId: result.organizationId,
    organizationName: result.organizationName,
    canApply: result.canApply,
    willAllocatePlatformId: result.willAllocatePlatformId,
    problem: result.problem,
    defaultAuthor: result.defaultAuthor,
    existingAdmission: result.existingAdmission,
    blockingChecks: result.blockingChecks,
    warningChecks: result.warningChecks,
  }
}

export async function listPlatformAdmissions(user: JwtPayload, input: { page: number; pageSize: number; status?: AdmissionStatus; q?: string; mine?: boolean; sourceProblemId?: number }) {
  if (!input.mine) requirePlatformManager(user)
  const where: any = {
    ...(input.mine ? { applicantUserId: user.userId, organizationId: user.organizationId ?? null } : {}),
    ...(input.sourceProblemId ? { sourceProblemId: input.sourceProblemId } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.q ? {
      OR: [
        { SourceProblem: { title: { contains: input.q, mode: 'insensitive' } } },
        { SourceProblem: { problemId: { contains: input.q, mode: 'insensitive' } } },
        { Applicant: { username: { contains: input.q, mode: 'insensitive' } } },
      ],
    } : {}),
  }
  const skip = (input.page - 1) * input.pageSize
  const [rows, total] = await Promise.all([
    prisma.platformProblemAdmission.findMany({
      where,
      include: ADMISSION_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      skip,
      take: input.pageSize,
    }),
    prisma.platformProblemAdmission.count({ where }),
  ])
  return {
    items: rows.map(row => serialize(row)),
    page: input.page,
    pageSize: input.pageSize,
    total,
    totalPages: Math.ceil(total / input.pageSize),
  }
}

function buildAdmissionEvidence(
  input: {
    authorName?: string
    contributors?: string
    organizationCredit?: string
    authorizationConfirmed?: boolean
    evidence?: unknown
  },
  fallbackAuthorName: string,
  fallbackOrgName: string | null,
  now: Date,
) {
  const extra = input.evidence && typeof input.evidence === 'object' && !Array.isArray(input.evidence)
    ? input.evidence as Record<string, unknown>
    : {}
  return {
    ...extra,
    authorDeclaration: {
      authorName: input.authorName?.trim() || fallbackAuthorName,
      contributors: input.contributors?.trim() || null,
      organizationCredit: input.organizationCredit?.trim() || fallbackOrgName || null,
      authorizationConfirmed: true,
      confirmedAt: now.toISOString(),
    },
  }
}

export async function createPlatformAdmission(
  user: JwtPayload,
  input: {
    sourceProblemId: number
    requestReason?: string
    authorName?: string
    contributors?: string
    organizationCredit?: string
    authorizationConfirmed?: boolean
    evidence?: unknown
  },
) {
  if (process.env.OI_PROBLEM_TRANSFERS_ENABLED === '1') fail(410, 'USE_PROBLEM_TRANSFER', '请通过题库转移提交平台收录申请')
  const sourceProblemId = idOf(input.sourceProblemId)
  if (input.authorizationConfirmed === false || (input.authorizationConfirmed === undefined && !input.evidence)) {
    fail(422, 'PLATFORM_ADMISSION_AUTHORIZATION_REQUIRED', '请先确认题目内容、测试数据及程序资产的版权收录授权声明')
  }
  if (!input.requestReason?.trim()) {
    fail(422, 'PLATFORM_ADMISSION_REASON_REQUIRED', '请填写平台收录理由')
  }

  const eligibility = await evaluateSourceAdmissionEligibility(user, sourceProblemId)
  if (eligibility.approvedAdmission) {
    fail(409, 'PLATFORM_ADMISSION_ALREADY_APPROVED', '该题已收录至平台题库，无需重复申请', { id: eligibility.approvedAdmission.id })
  }
  if (eligibility.activeAdmission) {
    fail(409, 'PLATFORM_ADMISSION_EXISTS', '该题已有进行中的平台收录申请', { id: eligibility.activeAdmission.id })
  }
  const failedBlockers = eligibility.blockingChecks.filter(item => !item.passed)
  if (failedBlockers.length > 0) {
    fail(409, 'PLATFORM_ADMISSION_PRECHECK_FAILED', failedBlockers[0].message, { blockingChecks: failedBlockers })
  }

  const source = eligibility.source
  const now = new Date()
  const evidence = buildAdmissionEvidence(
    input,
    eligibility.defaultAuthor.ownerName || eligibility.defaultAuthor.applicantName,
    eligibility.organizationName,
    now,
  )
  const snapshot = {
    sourceProblemId,
    problemUpdatedAt: source.updatedAt.toISOString(),
    platform: source.platform,
    problemId: source.problemId,
    title: source.title,
    libraryScope: source.libraryScope,
    organizationId: source.organizationId,
    organizationName: eligibility.organizationName,
    capturedAt: now.toISOString(),
    sourceSummary: eligibility.sourceSummary,
  }
  let assets
  try { assets = await freezeAdmissionAssets(sourceProblemId) } catch {
    fail(409, 'PLATFORM_ADMISSION_SOURCE_NOT_FROZEN', '来源数据正在变化或尚不能冻结，请完成数据更新后重新申请')
  }
  const row = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${sourceProblemId} FOR UPDATE`
    const current = await tx.problem.findUniqueOrThrow({ where: { id: sourceProblemId } })
    if (!qualificationDependenciesMatch(await captureQualificationDependencies(sourceProblemId, tx), assets.dependencies)) {
      fail(409, 'PLATFORM_ADMISSION_STALE', '来源配置已变化，请重新申请')
    }
    if (current.updatedAt.getTime() !== source.updatedAt.getTime() || current.testGraphRevision !== source.testGraphRevision) {
      fail(409, 'PLATFORM_ADMISSION_STALE', '来源题目已变化，请重新申请')
    }
    if (await tx.platformProblemAdmission.count({ where: { sourceProblemId, status: { in: [...ACTIVE_STATUSES, 'APPROVED'] } } })) {
      fail(409, 'PLATFORM_ADMISSION_EXISTS', '该题已有进行中或已通过的平台收录申请')
    }
    const created = await tx.platformProblemAdmission.create({
      data: {
        id: crypto.randomUUID(),
        sourceProblemId,
        applicantUserId: user.userId,
        organizationId: source.libraryScope === 'personal' ? null : (source.organizationId ?? user.organizationId ?? null),
        status: 'SUBMITTED',
        revision: 1,
        requestReason: input.requestReason!.trim(),
        evidence: evidence as unknown as Prisma.InputJsonValue,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        Candidate: { create: { snapshotHash: hashQualityEvidence(assets), frozenSnapshot: assets as unknown as Prisma.InputJsonValue, progress: {} } },
      },
      include: ADMISSION_INCLUDE,
    })
    await tx.platformAuditLog.create({
      data: {
        action: 'platform_admission_created',
        targetType: 'PlatformProblemAdmission',
        targetId: created.id,
        metadata: {
          actorUserId: user.userId,
          sourceProblemId,
          sourceLibraryScope: eligibility.sourceLibraryScope,
          snapshotHash: created.Candidate!.snapshotHash,
          status: 'SUBMITTED',
          note: input.requestReason!.trim(),
        },
      },
    })
    return created
  })
  return serialize(row)
}

export async function getPlatformAdmission(user: JwtPayload, id: string) {
  const row = await loadAdmission(id)
  await assertApplicantAccess(user, row)
  const history = await loadAdmissionHistory(id)
  return serialize(row, { includeStatements: true, history })
}

export async function submitPlatformAdmission(
  user: JwtPayload,
  id: string,
  expectedRevision?: number,
  supplement?: {
    requestReason?: string
    authorName?: string
    contributors?: string
    organizationCredit?: string
    authorizationConfirmed?: boolean
    evidence?: unknown
  },
) {
  const row = await loadAdmission(id)
  await assertApplicantAccess(user, row)
  assertRevision(row, expectedRevision)
  assertStatus(row, ['SUBMITTED', 'NEEDS_WORK'])

  if (row.status === 'NEEDS_WORK') {
    if (supplement?.authorizationConfirmed === false) {
      fail(422, 'PLATFORM_ADMISSION_AUTHORIZATION_REQUIRED', '重新提交前请确认版权与收录授权声明')
    }
    const eligibility = await evaluateSourceAdmissionEligibility(user, row.sourceProblemId, { allowResubmitAdmissionId: row.id })
    const failedBlockers = eligibility.blockingChecks.filter(item => !item.passed)
    if (failedBlockers.length > 0) {
      fail(409, 'PLATFORM_ADMISSION_PRECHECK_FAILED', failedBlockers[0].message, { blockingChecks: failedBlockers })
    }
    let assets
    try { assets = await freezeAdmissionAssets(row.sourceProblemId) } catch {
      fail(409, 'PLATFORM_ADMISSION_SOURCE_NOT_FROZEN', '来源数据正在变化或尚不能冻结，请完成数据更新后重新提交')
    }
    const now = new Date()
    const nextReason = supplement?.requestReason !== undefined ? supplement.requestReason.trim() : (row.requestReason || '')
    if (!nextReason) fail(422, 'PLATFORM_ADMISSION_REASON_REQUIRED', '请填写平台收录理由')
    const prevDecl = extractAuthorDeclaration(row.evidence)
    const nextEvidence = buildAdmissionEvidence(
      {
        authorName: supplement?.authorName ?? prevDecl?.authorName ?? undefined,
        contributors: supplement?.contributors ?? prevDecl?.contributors ?? undefined,
        organizationCredit: supplement?.organizationCredit ?? prevDecl?.organizationCredit ?? undefined,
        authorizationConfirmed: true,
        evidence: supplement?.evidence ?? row.evidence,
      },
      eligibility.defaultAuthor.ownerName || eligibility.defaultAuthor.applicantName,
      eligibility.organizationName,
      now,
    )
    const nextSnapshot = {
      sourceProblemId: row.sourceProblemId,
      problemUpdatedAt: eligibility.source.updatedAt.toISOString(),
      platform: eligibility.source.platform,
      problemId: eligibility.source.problemId,
      title: eligibility.source.title,
      libraryScope: eligibility.source.libraryScope,
      organizationId: eligibility.source.organizationId,
      organizationName: eligibility.organizationName,
      capturedAt: now.toISOString(),
      resubmittedAt: now.toISOString(),
      sourceSummary: eligibility.sourceSummary,
    }
    const nextHash = hashQualityEvidence(assets)
    const result = await prisma.$transaction(async tx => {
      const changed = await tx.platformProblemAdmission.updateMany({
        where: { id: row.id, revision: row.revision, status: 'NEEDS_WORK' },
        data: {
          status: 'SUBMITTED',
          reviewNote: null,
          requestReason: nextReason,
          evidence: nextEvidence as unknown as Prisma.InputJsonValue,
          snapshot: nextSnapshot as unknown as Prisma.InputJsonValue,
          revision: { increment: 1 },
        },
      })
      if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
      await tx.platformAdmissionCandidate.upsert({
        where: { admissionId: row.id },
        create: { admissionId: row.id, snapshotHash: nextHash, frozenSnapshot: assets as unknown as Prisma.InputJsonValue, progress: {}, stage: 'frozen' },
        update: { snapshotHash: nextHash, frozenSnapshot: assets as unknown as Prisma.InputJsonValue, progress: {}, stage: 'frozen', lastError: null },
      })
      await tx.platformAuditLog.create({
        data: {
          action: 'platform_admission_submitted',
          targetType: 'PlatformProblemAdmission',
          targetId: row.id,
          metadata: { actorUserId: user.userId, previousRevision: row.revision, previousStatus: row.status, status: 'SUBMITTED', snapshotHash: nextHash, note: nextReason },
        },
      })
      return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id: row.id }, include: ADMISSION_INCLUDE })
    })
    return serialize(result)
  }

  const updated = await transition(row, user, 'submitted', {
    status: 'SUBMITTED',
    reviewNote: null,
    ...(supplement?.requestReason !== undefined ? { requestReason: supplement.requestReason.trim() } : {}),
    ...(supplement?.evidence !== undefined ? { evidence: supplement.evidence as Prisma.InputJsonValue } : {}),
  }, supplement?.requestReason?.trim() || null)
  return serialize(updated)
}

export async function reviewPlatformAdmission(user: JwtPayload, id: string, input: { decision: 'advance' | 'request_changes' | 'reject'; note?: string; expectedRevision?: number }) {
  requirePlatformManager(user)
  const row = await loadAdmission(id)
  assertRevision(row, input.expectedRevision)
  assertStatus(row, ['SUBMITTED', 'REVIEWING', 'NEEDS_WORK', 'QUALIFYING'])
  if (input.decision !== 'advance' && !input.note?.trim()) fail(422, 'PLATFORM_ADMISSION_REVIEW_NOTE_REQUIRED', '请填写退回或拒绝的原因')
  const status = input.decision === 'advance' ? 'REVIEWING' : input.decision === 'request_changes' ? 'NEEDS_WORK' : 'REJECTED'
  const updated = await transition(row, user, input.decision, {
    status,
    reviewNote: input.note?.trim() || null,
    reviewedById: user.userId,
    reviewedAt: new Date(),
  }, input.note?.trim() || null)
  return serialize(updated)
}

async function runCandidateQualificationStep(user: JwtPayload, row: any, isTransferLinked: boolean) {
  let candidate
  try { candidate = await prepareAdmissionCandidate(user, row.id) } catch (error) {
    const code = error instanceof Error ? error.message : 'ADMISSION_COPY_FAILED'
    if (code === 'ADMISSION_CONTENT_COPY_INCOMPLETE') {
      fail(409, 'PLATFORM_ADMISSION_COPY_CONFLICT', '目标平台题号已存在或附件复制未完成，请核对后重试')
    }
    fail(409, 'PLATFORM_ADMISSION_COPY_PENDING', '独立平台题资产复制尚未完成，请检查评测节点状态后重试')
  }

  const targetId = candidate.targetProblemId
  const readiness = targetId ? await getLocalJudgeReadiness(targetId) : null
  const evaluator = targetId ? await collectPlatformEvaluatorChecks(targetId) : null
  const qualification = targetId ? await prisma.platformProblemQualification.findUnique({ where: { problemId: targetId } }) : null
  let qualityPassed = targetId ? await hasPassedCurrentReleaseQuality(targetId) : false

  // 非转移链路：当资产复制和程序激活完成后，自动触发平台候选题的发布前质量检查（无需管理员手动切换去点按钮）
  let qualityRunning = false
  if (!isTransferLinked && targetId && candidate.stage === 'awaiting_target_qualification' && !qualityPassed && readiness?.ready && !readiness.pending) {
    const stableSlot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: targetId, slot: 'STABLE' } } })
    const judgeMode: 'acm' | 'oi' = stableSlot?.mode === 'oi' ? 'oi' : 'acm'
    const qualityView = await getProblemReleaseQualityView(targetId, true, judgeMode)
    if (qualityView.status === 'passed' && !qualityView.stale) {
      qualityPassed = true
    } else if (qualityView.running) {
      qualityRunning = true
    } else if (qualityView.status === 'not_started' || qualityView.stale) {
      try {
        await triggerProblemReleaseQualityCheck(user, targetId, 'auto')
        qualityRunning = true
      } catch {
        // 若评测节点离线或暂不可触发，保留在 checks 里清晰提示
      }
    }
  }

  const targetQualified = qualityPassed || qualification?.status === 'qualified'
  const evidenceReady = Boolean(row.requestReason?.trim() || (row.evidence && typeof row.evidence === 'object' && Object.keys(row.evidence as Record<string, unknown>).length))
  const checks = [
    { code: 'INDEPENDENT_CANDIDATE', passed: Boolean(targetId), message: targetId ? '已创建独立平台题目副本' : '独立平台题目尚未创建' },
    { code: 'ASSETS_DELIVERED', passed: candidate.stage === 'awaiting_target_qualification', message: candidate.stage === 'awaiting_target_qualification' ? '题目内容、程序与测试数据复制完成' : '正在复制与验证测试数据及程序，请稍候' },
    { code: 'SOURCE_EVIDENCE', passed: evidenceReady, message: evidenceReady ? '已提供收录说明与授权声明' : '请补充来源或授权说明' },
    { code: 'LOCAL_JUDGE_READY', passed: Boolean(readiness?.ready && !readiness.pending), message: readiness?.ready ? '平台题评测数据已就绪' : '平台题评测数据同步中，请稍候' },
    ...(evaluator?.checks || []),
    {
      code: 'TARGET_QUALIFIED',
      passed: targetQualified,
      message: targetQualified
        ? '平台题发布前质量检查已通过'
        : qualityRunning
          ? '正在评测机执行平台题质量复核，请稍候'
          : '等待平台题完成发布前质量检查',
    },
  ]
  const snapshot = {
    ...(row.snapshot as Record<string, unknown> || {}),
    qualifiedAt: new Date().toISOString(),
    checks,
    targetProblemId: targetId,
    candidateSnapshotHash: candidate.snapshotHash,
    evaluator: evaluator?.identity || null,
  }
  const allPassed = checks.every(item => item.passed)
  const progressNote = allPassed
    ? '平台题复制与质量核验通过，可以完成收录'
    : candidate.stage === 'awaiting_program_verification'
      ? '正在评测机编译校验标准程序与输入检查程序，请稍候…'
      : candidate.stage === 'awaiting_data_verification' || candidate.stage === 'copying_data'
        ? '正在复制并同步正式测试数据，请稍候…'
        : qualityRunning
          ? '正在评测机执行平台题质量复核，请稍候…'
          : '平台题资产准备中，请稍候重试或查看候选题状态'
  return { candidate, targetId, readiness, checks, snapshot, allPassed, progressNote }
}

export async function qualifyPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  const row = await loadAdmission(id)
  assertRevision(row, expectedRevision)
  assertStatus(row, ['SUBMITTED', 'REVIEWING', 'QUALIFYING'])
  if (!row.Candidate) fail(409, 'PLATFORM_ADMISSION_SNAPSHOT_REQUIRED', '该申请缺少完整数据记录，请撤回后重新申请')
  const isTransferLinked = (await prisma.problemTransfer.count({ where: { platformAdmissionId: id } })) > 0
  const claimed = await transition(row, user, 'preparing', { status: 'QUALIFYING', reviewNote: '正在复制题目资产并执行校验' })
  const step = await runCandidateQualificationStep(user, claimed, isTransferLinked)
  const updated = await transition(claimed, user, 'qualified', {
    snapshot: step.snapshot as unknown as Prisma.InputJsonValue,
    reviewNote: step.progressNote,
  })
  return serialize(updated)
}

export async function approvePlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  requirePlatformManager(user)
  let row = await loadAdmission(id)
  assertRevision(row, expectedRevision)
  if (row.status === 'APPROVED') return serialize(row)

  const isTransferLinked = (await prisma.problemTransfer.count({ where: { platformAdmissionId: id } })) > 0
  if (isTransferLinked) {
    assertStatus(row, ['QUALIFYING'])
    const snapshot = row.snapshot as Record<string, any> | null
    const targetId = row.Candidate?.targetProblemId
    if (!targetId || row.Candidate?.stage !== 'awaiting_target_qualification' || !snapshot?.checks?.length || snapshot.checks.some((check: any) => check.passed !== true)) {
      fail(409, 'PLATFORM_ADMISSION_NOT_QUALIFIED', '独立候选题尚未完成数据准备和资格检查')
    }
    const readiness = await getLocalJudgeReadiness(targetId)
    if (!readiness.ready || readiness.pending) fail(409, 'PLATFORM_ADMISSION_NOT_QUALIFIED', '目标题评测数据尚未就绪')
    const updated = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${targetId} FOR UPDATE`
      try { await assertPlatformPublication(tx, targetId) } catch (error) {
        if (error instanceof PlatformQualificationError) fail(error.statusCode, error.code, error.message)
        throw error
      }
      const changed = await tx.platformProblemAdmission.updateMany({
        where: { id, revision: row.revision, status: 'QUALIFYING' },
        data: { status: 'APPROVED', revision: { increment: 1 }, approvedProblemId: targetId, reviewedById: user.userId, reviewedAt: new Date(), reviewNote: '独立平台题已完成准备和资格核验' },
      })
      if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
      await tx.platformAuditLog.create({
        data: {
          action: 'platform_admission_approved',
          targetType: 'PlatformProblemAdmission',
          targetId: id,
          metadata: { actorUserId: user.userId, targetProblemId: targetId, snapshotHash: row.Candidate!.snapshotHash, previousRevision: row.revision, status: 'APPROVED' },
        },
      })
      return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id }, include: ADMISSION_INCLUDE })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    return serialize(updated)
  }

  // 直接平台收录主链路：允许管理员一键「审核通过」，自动推进复制、校验并在全部就绪时原子发布（默认仅授权使用）
  assertStatus(row, ['SUBMITTED', 'REVIEWING', 'QUALIFYING'])
  if (!row.SourceProblem || row.SourceProblem.status === 'archived') {
    fail(409, 'PLATFORM_ADMISSION_SOURCE_ARCHIVED', '来源题目已归档或不存在，无法直接通过，请退回或拒绝本次申请')
  }
  if (!row.Candidate) {
    fail(409, 'PLATFORM_ADMISSION_SNAPSHOT_REQUIRED', '该申请缺少完整数据快照，请退回申请人重新提交')
  }

  if (row.status !== 'QUALIFYING') {
    row = await transition(row, user, 'preparing', {
      status: 'QUALIFYING',
      reviewedById: user.userId,
      reviewedAt: new Date(),
      reviewNote: '管理员已批准，正在复制题目资产并进行平台核验…',
    })
  }

  const step = await runCandidateQualificationStep(user, row, false)
  row = await transition(row, user, 'qualified', {
    snapshot: step.snapshot as unknown as Prisma.InputJsonValue,
    reviewNote: step.progressNote,
  })

  if (!step.allPassed || !step.targetId || !step.readiness?.ready || step.readiness.pending) {
    // 异步复制、程序编译或评测机质量复核尚未结束：返回最新的 QUALIFYING 状态供前端平滑轮询完成
    return serialize(row)
  }

  const targetId = step.targetId
  const finalized = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${targetId} FOR UPDATE`
    try { await assertPlatformPublication(tx, targetId) } catch (error) {
      if (error instanceof PlatformQualificationError) fail(error.statusCode, error.code, error.message)
      throw error
    }
    // 审核通过后正式收录至平台题库：状态置为已发布，可见范围严格默认为 private（仅授权使用），绝不自动公开
    await tx.problem.update({
      where: { id: targetId },
      data: { status: 'published', visibility: 'private' },
    })
    const changed = await tx.platformProblemAdmission.updateMany({
      where: { id, revision: row.revision, status: 'QUALIFYING' },
      data: {
        status: 'APPROVED',
        revision: { increment: 1 },
        approvedProblemId: targetId,
        reviewedById: user.userId,
        reviewedAt: new Date(),
        reviewNote: '审核通过，已独立复制收录至平台题库（默认仅授权使用）',
      },
    })
    if (changed.count !== 1) fail(409, 'PLATFORM_ADMISSION_STALE', '申请已被其他人修改，请刷新后重试')
    await tx.platformAuditLog.create({
      data: {
        action: 'platform_admission_approved',
        targetType: 'PlatformProblemAdmission',
        targetId: id,
        metadata: {
          actorUserId: user.userId,
          sourceProblemId: row.sourceProblemId,
          sourceLibraryScope: normalizeScope(row.SourceProblem?.libraryScope),
          organizationId: row.organizationId,
          applicantUserId: row.applicantUserId,
          targetProblemId: targetId,
          targetStatus: 'published',
          targetVisibility: 'private',
          snapshotHash: row.Candidate!.snapshotHash,
          previousRevision: row.revision,
          status: 'APPROVED',
        },
      },
    })
    return tx.platformProblemAdmission.findUniqueOrThrow({ where: { id }, include: ADMISSION_INCLUDE })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  return serialize(finalized)
}

export async function withdrawPlatformAdmission(user: JwtPayload, id: string, expectedRevision?: number) {
  const row = await loadAdmission(id)
  await assertApplicantAccess(user, row)
  assertRevision(row, expectedRevision)
  if (row.applicantUserId !== user.userId && !isPlatformManager(user.accountRole)) {
    fail(403, 'PLATFORM_ADMISSION_APPLICANT_REQUIRED', '只有申请人可以撤回申请')
  }
  assertStatus(row, ACTIVE_STATUSES)
  return serialize(await transition(row, user, 'withdrawn', { status: 'WITHDRAWN', reviewNote: '申请人已撤回申请' }, '申请人撤回申请'))
}
