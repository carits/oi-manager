import { invalidateAutomaticProblemTags } from '../problem-tags-freshness'
import { resolveProblemContributorAccess } from '../problem-contributor-access'
import { normalizeOjPlatformKey, parseProblemSearchInput } from '@oi-manager/shared'
import { publicDifficulty, publicDifficultyDto, withoutDifficultyEvidence, difficultyFilter, assertNoDirectDifficultyMutation } from '../problem-difficulty-policy'
import { buildProblemTagFilter, ProblemTagFilterError } from '../problem-tag-filter'
import { buildLearningTagFilterWhere, ContextualLearningTagError } from '../contextual-learning-tags.access'
import { problemSourcePlatforms, problemSourceFilter } from '../problem.sources'
import { ProblemIdentityError, normalizePrimaryProblemIdentity, normalizeProblemOjBindings, assertPrimaryIdentityAvailable, canChangePrimaryIdentity } from '../problem.identity'
import crypto from 'crypto'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../../prisma'
import { isPersonalContext } from '../../../middleware/auth'
import { paginatedResponse } from '../../../lib/pagination'
import logger from '../../../lib/logger'
import { generateCaritsProblemId } from '../problem.helpers'
import {
  canCopyProblemToSchool,
  canModifyProblem,
  canViewProblem,
  canReadProblem,
  isPlatformManager,
  problemLibraryKey,
  problemPermissions,
} from '../problem.access'
import { copyPlatformProblemToSchool } from '../problem.copy'
import { isHackableJudgeConfig, parseJudgeConfig, resolveJudgeMode } from '../problem.hack.service'
import { legacySubmissionIoSuggestion } from '../../judge/domain/submission-io'
import { requestHasOrganizationCapability, requestOrganizationCapabilityScope } from '../../authorization/capabilities'
import { getLocalJudgeReadiness } from '../problem.judge-readiness.service'

export class ProblemCrudError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly data?: unknown,
  ) {
    super(message)
  }
}

function fail(statusCode: number, code: string, message: string, data?: unknown): never {
  throw new ProblemCrudError(statusCode, code, message, data)
}

function resolveRequestedLibrary(
  user: JwtPayload,
  query: Record<string, unknown>,
): 'platform' | 'school' {
  if (query.library === 'platform' || query.visibility === 'public') return 'platform'
  if (query.library === 'school' || query.visibility === 'private') return 'school'
  return isPersonalContext(user) || isPlatformManager(user.accountRole) ? 'platform' : 'school'
}

function requireLibraryAccess(user: JwtPayload, library: 'platform' | 'school') {
  const personalWorkspace = isPersonalContext(user)
  if (library !== 'school') return
  if (!requestHasOrganizationCapability(user, 'problem.create')) fail(403, 'TEACHER_ONLY', '校内题库仅对获授权教师开放')
  if (!user.organizationId) {
    fail(403, 'ORGANIZATION_REQUIRED', 'Current identity is not assigned to an organization')
  }
}

type ProblemSolveStatus = 'accepted' | 'failed'

const ACCEPTED_RESULTS = new Set(['accepted', 'ac'])
const INFRASTRUCTURE_RESULTS = new Set(['system_error', 'judge_failed', 'unknown_error', 'remote_unavailable', 'submit_failed', 'cancelled', 'canceled'])

async function loadProblemSolveStatuses(
  user: JwtPayload,
  problems: Array<{ id: number; platform: string; problemId: string }>,
): Promise<Map<number, ProblemSolveStatus>> {
  const statuses = new Map<number, ProblemSolveStatus>()
  if (problems.length === 0 || isPlatformManager(user.accountRole)) return statuses

  const problemById = new Map(problems.map(problem => [String(problem.id), problem.id]))
  const externalCounts = new Map<string, number>()
  for (const problem of problems) {
    const key = `${problem.platform}\u0000${problem.problemId}`
    externalCounts.set(key, (externalCounts.get(key) || 0) + 1)
  }
  const candidateKeys = [...externalCounts.keys()]
  const candidateOr = candidateKeys.map(key => {
    const [platform, problemId] = key.split('\u0000')
    return { platform, problemId }
  })
  const visibleExternalProblems = candidateOr.length === 0 ? [] : await prisma.problem.findMany({
    where: { libraryScope: 'platform', status: 'published', OR: candidateOr },
    select: { id: true, platform: true, problemId: true },
  })
  const visibleExternalCounts = new Map<string, number>()
  const visibleExternalProblemIds = new Map<string, number>()
  for (const problem of visibleExternalProblems) {
    const key = `${problem.platform}\u0000${problem.problemId}`
    visibleExternalCounts.set(key, (visibleExternalCounts.get(key) || 0) + 1)
    visibleExternalProblemIds.set(key, problem.id)
  }
  const legacyKeys = [...visibleExternalCounts].filter(([, count]) => count === 1).map(([key]) => key)
  const legacyOr = legacyKeys.map(key => {
    const [oj, problemId] = key.split('\u0000')
    return { problemInternalId: null, oj, problemId }
  })

  const submissions = await prisma.submission.findMany({
    where: {
      userId: user.userId,
      workspaceScope: isPersonalContext(user) ? 'personal' : 'campus',
      organizationId: isPersonalContext(user) ? null : user.organizationId || null,
      submitScope: 'problem',
      OR: [
        { problemInternalId: { in: [...problemById.keys()] } },
        ...legacyOr,
      ],
    },
    select: {
      problemInternalId: true,
      oj: true,
      problemId: true,
      CurrentJudgeRun: { select: { status: true, result: true } },
    },
  })

  for (const submission of submissions) {
    const internalProblemId = submission.problemInternalId
      ? problemById.get(submission.problemInternalId)
      : undefined
    const externalKey = `${submission.oj}\u0000${submission.problemId}`
    const problemId = internalProblemId || (!submission.problemInternalId ? visibleExternalProblemIds.get(externalKey) : undefined)
    if (!problemId || !submission.CurrentJudgeRun || submission.CurrentJudgeRun.status !== 'FINALIZED') continue
    const result = submission.CurrentJudgeRun.result?.trim().toLowerCase()
    if (!result || INFRASTRUCTURE_RESULTS.has(result)) continue
    if (ACCEPTED_RESULTS.has(result)) statuses.set(problemId, 'accepted')
    else if (statuses.get(problemId) !== 'accepted') statuses.set(problemId, 'failed')
  }
  return statuses
}

export async function listProblems(input: {
  user: JwtPayload
  query: Record<string, unknown>
  pagination: { page: number; pageSize: number; skip: number }
}) {
  const library = resolveRequestedLibrary(input.user, input.query)
  requireLibraryAccess(input.user, library)
  const platformManager = isPlatformManager(input.user.accountRole)

  const where: any = library === 'platform'
    ? {
        libraryScope: 'platform',
        // Platform administrators always manage the full platform library.
        // They have no organizationId by design, so using personal-context
        // detection here would hide every draft from the management screen.
        ...(platformManager ? {} : { status: 'published' }),
      }
    : {
        libraryScope: 'school',
        organizationId: input.user.organizationId,
        ...(requestOrganizationCapabilityScope(input.user, 'problem.manage') === 'all'
          ? {}
          : { OR: [{ status: 'published' }, { ownerId: input.user.userId }] }),
        status: { not: 'archived' },
      }

  const { status, keyword, platform, ownerId } = input.query
  const search = parseProblemSearchInput(typeof keyword === 'string' ? keyword : undefined)
  try {
    where.AND = [...(where.AND || []), difficultyFilter(input.query)]
  } catch (error) {
    fail(400, 'INVALID_DIFFICULTY_FILTER', (error as Error).message)
  }
  if (typeof status === 'string' && ['draft', 'published', 'archived'].includes(status)) {
    where.AND = [...(where.AND || []), { status }]
  }
  if (typeof ownerId === 'string' && library === 'school') where.ownerId = ownerId
  let sourcePlatform: string | null = null
  if (typeof platform === 'string' && platform) {
    sourcePlatform = normalizeOjPlatformKey(platform)
    if (!sourcePlatform) fail(400, 'INVALID_OJ_PLATFORM', '平台名称未注册')
    if (search?.platform && search.platform !== sourcePlatform) {
      // 明确的平台前缀不能绕过用户当前选择的平台范围。
      where.AND = [...(where.AND || []), { id: { in: [] } }]
    }
  } else if (search?.platform) {
    sourcePlatform = search.platform
  }
  if (sourcePlatform) {
    // A qualified search is a source constraint, not merely a primary-field
    // constraint: a problem may expose the requested OJ through ojBindings.
    // Keep the source filter in the same `where` used by exact, fuzzy and
    // count queries so pagination and totals cannot disagree.
    const sourceFilter = await problemSourceFilter(prisma, { ...where }, sourcePlatform)
    where.AND = [...(where.AND || []), sourceFilter]
  }

  const readinessById = new Map<number, 'ready' | 'not_ready' | 'pending'>()
  const canViewLocalEvaluationDetails = platformManager || requestHasOrganizationCapability(input.user, 'problem.manage')
  const projectReadinessState = (state: string): 'ready' | 'not_ready' | 'pending' => state === 'ready'
    ? 'ready'
    : ['checking', 'unavailable', 'unknown'].includes(state)
      ? 'pending'
      : 'not_ready'
  try {
    const learningVisibility = input.query.tagL ? await buildLearningTagFilterWhere(input.user, {
      ...(input.query.tagProblemListId !== undefined ? { problemListId: Number(input.query.tagProblemListId) } : {}),
      ...(input.query.tagTrainingRoundId !== undefined ? { trainingRoundId: Number(input.query.tagTrainingRoundId) } : {}),
    }) : undefined
    const tagFilters = await buildProblemTagFilter(prisma, input.query, learningVisibility)
    if (tagFilters.length) where.AND = [...(where.AND || []), ...tagFilters]
  } catch (error) {
    if (error instanceof ContextualLearningTagError) fail(error.statusCode, error.code, error.message)
    if (error instanceof ProblemTagFilterError) fail(400, 'TAG_FILTER_INVALID', '标签筛选无效，请重新选择')
    throw error
  }
  if (input.query.judgeReadiness !== undefined) {
    if (library !== 'platform' || !platformManager) fail(403, 'JUDGE_READINESS_FILTER_FORBIDDEN', '仅平台题库管理者可按本地评测就绪情况筛选')
    if (!['ready', 'not_ready', 'pending'].includes(String(input.query.judgeReadiness))) fail(400, 'JUDGE_READINESS_FILTER_INVALID', '评测就绪筛选无效')
    const projectionStates = input.query.judgeReadiness === 'ready'
      ? ['ready']
      : input.query.judgeReadiness === 'pending'
        ? ['checking', 'unavailable', 'unknown']
        : ['unconfigured', 'incomplete', 'error']
    // Filter in the database through the durable projection before
    // pagination. A missing or invalidated STABLE projection is itself a
    // pending diagnostic fact, so it must remain visible in the broad
    // `not_ready` queue until the bounded refresh worker rebuilds it. Never
    // let an absent projection look like a healthy/ready problem.
    const healthyProjection = {
      DataStatusProjections: {
        some: { slot: 'STABLE', invalidatedAt: null, state: { in: projectionStates } },
      },
    }
    if (input.query.judgeReadiness === 'not_ready') {
      where.AND = [...(where.AND || []), {
        OR: [
          healthyProjection,
          { DataStatusProjections: { some: { slot: 'STABLE', invalidatedAt: { not: null } } } },
          { DataStatusProjections: { none: { slot: 'STABLE' } } },
        ],
      }]
    } else {
      where.AND = [...(where.AND || []), healthyProjection]
    }
  }
  if (search) {
    const exactCondition = {
      problemId: { equals: search.problemId, mode: 'insensitive' as const },
    }
    const exactWhere = { ...where, AND: [...(where.AND || []), exactCondition] }
    const exactCount = await prisma.problem.count({ where: exactWhere })
    where.AND = [
      ...(where.AND || []),
      exactCount > 0
        ? exactCondition
        : {
            OR: [
              { problemId: { contains: search.problemId, mode: 'insensitive' as const } },
              { title: { contains: search.problemId, mode: 'insensitive' as const } },
            ],
          },
    ]
  }
  const [problems, total] = await Promise.all([
    prisma.problem.findMany({
      where,
      include: {
        Owner: { select: { username: true } },
        DataStatusProjections: {
          where: { slot: 'STABLE', invalidatedAt: null },
          select: { state: true, formalCaseCount: true, sampleCaseCount: true },
        },
      },
      // 题库按对用户可见的题号排序，避免导入时间把小题号挤到后面。
      // problemId 是题库题号；id 只作为同题号时的稳定兜底。
      orderBy: [{ problemId: 'asc' }, { id: 'asc' }],
      skip: input.pagination.skip,
      take: input.pagination.pageSize,
    }),
    prisma.problem.count({ where }),
  ])
  const solveStatuses = library === 'platform'
    ? await loadProblemSolveStatuses(input.user, problems)
    : new Map<number, ProblemSolveStatus>()
  const data = problems.map(({ Owner, DataStatusProjections, ...problem }) => {
    const projectedState = DataStatusProjections[0]?.state
    if (projectedState) readinessById.set(problem.id, projectReadinessState(projectedState))
    const localEvaluation = {
      state: (projectedState || 'unknown') as 'ready' | 'unconfigured' | 'incomplete' | 'checking' | 'unavailable' | 'error' | 'unknown',
      ...(canViewLocalEvaluationDetails && DataStatusProjections[0]
        ? {
            formalCaseCount: DataStatusProjections[0].formalCaseCount,
            sampleCaseCount: DataStatusProjections[0].sampleCaseCount,
          }
        : {}),
    }
    return {
      ...publicDifficultyDto(problem),
      ownerName: Owner.username,
      judgeConfigurationPresent: Boolean(problem.judgeConfig?.trim()),
      localEvaluation,
      ...(readinessById.has(problem.id) ? { judgeReadiness: readinessById.get(problem.id) } : {}),
      ...(solveStatuses.has(problem.id) ? { solveStatus: solveStatuses.get(problem.id) } : {}),
      platforms: problemSourcePlatforms(problem),
      permissions: problemPermissions(input.user, problem),
    }
  })
  return paginatedResponse(
    data,
    total,
    input.pagination.page,
    input.pagination.pageSize,
  )
}

function normalizeOptionalNumber(value: unknown, fieldName: string) {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) fail(400, 'INVALID_PROBLEM_LIMIT', `${fieldName}无效`)
  return parsed
}

function normalizeVersions(statements: unknown, solutions: unknown) {
  if (!Array.isArray(statements) || !Array.isArray(solutions)) {
    fail(400, 'INVALID_PROBLEM_CONTENT', '题面和题解版本格式无效')
  }
  return [
    ...statements.map((item: any) => ({ ...item, type: 'statement' })),
    ...solutions.map((item: any) => ({ ...item, type: 'solution' })),
  ]
}

function validateVersion(version: any) {
  if (!version.content && !version.fileUrl) return false
  if (typeof version.format !== 'string' || !version.format) {
    fail(400, 'INVALID_PROBLEM_CONTENT', '题面或题解格式不能为空')
  }
  return true
}

export async function createProblem(user: JwtPayload, body: any) {
  try { assertNoDirectDifficultyMutation(body ?? {}) } catch (error) {
    fail(400, 'DIRECT_DIFFICULTY_MUTATION', (error as Error).message)
  }
  const platformManager = isPlatformManager(user.accountRole)
  const organizationCreator = Boolean(user.organizationId && requestHasOrganizationCapability(user, 'problem.create'))
  if (!organizationCreator && !platformManager) {
    fail(403, 'TEACHER_ONLY', '只有教师或平台管理员可以创建题目')
  }

  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  if (!title) fail(400, 'PROBLEM_TITLE_REQUIRED', '标题不能为空')
  const status = body?.status ?? 'draft'
  if (!['draft', 'published'].includes(status)) fail(400, 'INVALID_PROBLEM_STATUS', '题目状态无效')
  const statements = body?.statements ?? []
  const solutions = body?.solutions ?? []
  const versions = normalizeVersions(statements, solutions)

  const libraryScope = organizationCreator ? 'school' : 'platform'
  if (libraryScope === 'platform' && status === 'published') {
    fail(409, 'PLATFORM_PUBLISH_REQUIRES_REVIEW', '平台题必须先完成题面、正式数据和评测资格检查后发布')
  }
  const organizationId = libraryScope === 'school' ? user.organizationId! : null
  const libraryKey = problemLibraryKey(libraryScope, user.organizationId)
  const canonicalPlatform = typeof body?.platform === 'string' ? normalizeOjPlatformKey(body.platform) : null
  if (!canonicalPlatform) fail(400, 'INVALID_OJ_PLATFORM', '必须明确选择已注册的主 OJ')
  if (canonicalPlatform === 'carits' && body?.problemId !== undefined) {
    fail(400, 'CARITS_PROBLEM_ID_SERVER_ASSIGNED', 'Carits 题号由服务器分配，创建时不能自行指定')
  }
  const requestedIdentity = canonicalPlatform === 'carits'
    ? null
    : normalizePrimaryProblemIdentity(canonicalPlatform, body?.problemId)
  const ojBindings = normalizeProblemOjBindings(body?.ojBindings)
  let problem
  try {
    problem = await prisma.$transaction(async tx => {
      const identity = requestedIdentity ?? normalizePrimaryProblemIdentity('carits', await generateCaritsProblemId(tx))
      const { platform, problemId } = identity
      await assertPrimaryIdentityAvailable(tx, libraryKey, identity)
      const duplicate = await tx.problem.findUnique({
        where: { libraryKey_platform_problemId: { libraryKey, platform, problemId } },
        select: { id: true },
      })
      if (duplicate) {
        fail(
          409,
          'PROBLEM_EXISTS',
          `${platform}-${problemId} 已存在`,
          { id: duplicate.id },
        )
      }
      const created = await tx.problem.create({
        data: {
          platform,
          problemId,
          title,
          description: body?.description || null,
          statementType: body?.statementType ?? 'none',
          solutionType: body?.solutionType ?? 'none',
          solutionMarkdown: body?.solutionMarkdown || null,
          solutionVisible: Boolean(body?.solutionVisible),
          difficulty: null,
          timeLimit: normalizeOptionalNumber(body?.timeLimit, '时间限制') ?? null,
          memoryLimit: normalizeOptionalNumber(body?.memoryLimit, '内存限制') ?? null,
          ownerId: user.userId,
          ownerType: libraryScope === 'school' ? 'teacher' : 'admin',
          libraryScope,
          libraryKey,
          organizationId,
          visibility: libraryScope === 'school' ? 'private' : 'public',
          status,
          publishedAt: status === 'published' ? new Date() : null,
          ojBindings: Array.isArray(ojBindings) ? JSON.stringify(ojBindings) : null,
        },
      })

      for (const version of versions) {
        if (!validateVersion(version)) continue
        await tx.problemStatement.create({
          data: {
            id: crypto.randomUUID(),
            problemId: created.id,
            type: version.type,
            format: version.format,
            language: version.language || null,
            content: version.content || null,
            fileUrl: version.fileUrl || null,
            isVisible: version.isVisible ?? true,
          },
        })
      }
      if (
        body?.description
        && !statements.some((item: any) => item.format === 'markdown' && item.language === 'zh')
      ) {
        await tx.problemStatement.create({
          data: {
            id: crypto.randomUUID(),
            problemId: created.id,
            type: 'statement',
            format: 'markdown',
            language: 'zh',
            content: body.description,
            isVisible: true,
          },
        })
      }
      if (
        body?.solutionMarkdown
        && !solutions.some((item: any) => item.format === 'markdown' && item.language === 'zh')
      ) {
        await tx.problemStatement.create({
          data: {
            id: crypto.randomUUID(),
            problemId: created.id,
            type: 'solution',
            format: 'markdown',
            language: 'zh',
            content: body.solutionMarkdown,
            isVisible: Boolean(body.solutionVisible),
          },
        })
      }
      return created
    })
  } catch (error: any) {
    if (error instanceof ProblemCrudError) throw error
    if (error?.code === 'P2002') {
      fail(409, 'PROBLEM_EXISTS', '当前题库已存在相同平台题号')
    }
    throw error
  }

  logger.audit('problem_created', {
    userId: String(user.userId),
    action: 'create_problem',
    target: `${libraryKey}:${problem.platform}-${problem.problemId}`,
    metadata: { libraryScope, organizationId, status },
  })
  return { ...withoutDifficultyEvidence(problem), permissions: problemPermissions(user, problem) }
}

export async function copyProblemIntoSchool(user: JwtPayload, problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isInteger(numericProblemId) || numericProblemId <= 0) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const source = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!source || !canCopyProblemToSchool(user, source)) {
    fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  if (!user.organizationId) {
    fail(403, 'ORGANIZATION_REQUIRED', '当前账号未关联学校')
  }
  const result = await copyPlatformProblemToSchool(String(source.id), String(user.userId), String(user.organizationId))
  if (!result) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  if (result.existing) {
    fail(
      409,
      'SCHOOL_PROBLEM_EXISTS',
      '本校题库已存在该题目',
      { id: result.existing.id },
    )
  }
  logger.audit('problem_copied_to_school', {
    userId: String(user.userId),
    action: 'copy_problem_to_school',
    target: String(result.created!.id),
    metadata: {
      sourceProblemId: source.id,
      organizationId: user.organizationId,
      skippedFileCount: result.skippedFiles.length,
      testdataOperationId: result.testdataOperationId,
    },
  })
  return { problem: result.created ? withoutDifficultyEvidence(result.created) : result.created, skippedFiles: result.skippedFiles, testdataOperationId: result.testdataOperationId }
}

export async function listSchoolProblemCreators(user: JwtPayload) {
  if (!requestHasOrganizationCapability(user, 'problem.create')) fail(403, 'TEACHER_ONLY', '校内题库仅对获授权教师开放')
  if (!user.organizationId) {
    fail(403, 'SCHOOL_MEMBERSHIP_REQUIRED', '当前账号未关联学校')
  }
  const where: any = {
    libraryScope: 'school',
    organizationId: user.organizationId,
    status: { not: 'archived' },
    ...(requestOrganizationCapabilityScope(user, 'problem.manage') === 'all'
      ? {}
      : { OR: [{ status: 'published' }, { ownerId: user.userId }] }),
  }
  const owners = await prisma.problem.groupBy({
    by: ['ownerId'],
    where,
    _count: { _all: true },
  })
  const users = await prisma.user.findMany({
    where: { id: { in: owners.map(owner => owner.ownerId) } },
    select: { id: true, username: true },
  })
  const countByOwner = new Map(owners.map(owner => [owner.ownerId, owner._count._all]))
  return users
    .map(owner => ({ id: owner.id, name: owner.username, count: countByOwner.get(owner.id) || 0 }))
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
}

export async function getProblemDetail(user: JwtPayload, problemId: string) {
  const problem = await prisma.problem.findUnique({
    where: { id: Number(problemId) },
    include: {
      Owner: { select: { username: true } },
      ProblemStatement: {
        orderBy: [{ type: 'asc' }, { format: 'asc' }, { language: 'asc' }],
      },
      ProblemHackConfig: { select: { enabled: true } },
      TestSetSlots: { select: { slot: true } },
    },
  })
  if (!problem || !await canReadProblem(user, problem)) {
    fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  const canEdit = canModifyProblem(user, problem)
  const contributorOnly = !canViewProblem(user, problem)
  const contribution = await resolveProblemContributorAccess(user, String(problem.id))
  const statements = problem.ProblemStatement.filter(item => (
    item.type === 'statement' && item.isVisible
  ))
  const solutions = problem.ProblemStatement.filter(item => (
    !contributorOnly && item.type === 'solution' && (canEdit || item.isVisible)
  ))
  const acceptedHackCount = await prisma.problemHackAttempt.count({
    where: { problemId: problem.id, status: 'accepted' },
  })
  const { ProblemStatement, ProblemHackConfig, Owner, TestSetSlots, ...data } = problem
  const permissions = problemPermissions(user, data)
  const judgeConfig = parseJudgeConfig(data.judgeConfig)
  const hackable = isHackableJudgeConfig(judgeConfig)
  const legacyIo = legacySubmissionIoSuggestion(judgeConfig)
  return {
    ...withoutDifficultyEvidence(data),
    // 通用详情与题库统一；旧值和复核状态只由受权难度评定面板展示。
    difficulty: publicDifficulty(data),
    judgeConfig: canEdit ? data.judgeConfig : null,
    solutionMarkdown: !contributorOnly && (canEdit || data.solutionVisible) ? data.solutionMarkdown : null,
    solutionPdfUrl: !contributorOnly && (canEdit || data.solutionVisible) ? data.solutionPdfUrl : null,
    ownerName: Owner.username,
    statements,
    solutions,
    platforms: problemSourcePlatforms(data),
    permissions: {
      ...permissions,
      canView: true,
      canEditIdentity: canEdit && await canChangePrimaryIdentity(prisma, problem),
      canSubmit: data.status === 'published' && permissions.canView,
      canCollaborate: canEdit || Boolean(contribution.grant),
      canContributePrograms: canEdit || contribution.grant?.preset === 'asset_contributor',
      canContributeData: canEdit || Boolean(contribution.grant) || (data.status === 'published' && data.dataContributionEnabled),
    },
    hack: {
      enabled: Boolean(ProblemHackConfig?.enabled) && hackable,
      acceptedCount: acceptedHackCount,
      canHack: Boolean(ProblemHackConfig?.enabled)
        && hackable
        && data.status === 'published'
        && permissions.canView,
      mode: resolveJudgeMode(judgeConfig),
    },
    readiness: { stable: TestSetSlots.some(slot => slot.slot === 'STABLE'), published: data.status === 'published' },
    legacyIoSuggestion: legacyIo ? { inputFilename: legacyIo.inputFilename, outputFilename: legacyIo.outputFilename } : null,
  }
}

async function syncStatements(
  client: any,
  problemId: number,
  statements: unknown,
  solutions: unknown,
) {
  const kinds = [statements !== undefined ? 'statement' : null, solutions !== undefined ? 'solution' : null].filter(Boolean)
  if (!kinds.length) return
  const versions = normalizeVersions(statements ?? [], solutions ?? [])
  const existing = await client.problemStatement.findMany({ where: { problemId, type: { in: kinds } } })
  const retained = new Set<string>()
  for (const version of versions) {
    if (!validateVersion(version)) continue
    const current = version.id && !String(version.id).startsWith('legacy-')
      ? existing.find((item: any) => item.id === version.id)
      : existing.find((item: any) => (
          item.type === version.type
          && item.format === version.format
          && item.language === (version.language || null)
        ))
    if (current) {
      retained.add(current.id)
      await client.problemStatement.update({
        where: { id: current.id },
        data: {
          content: version.content || null,
          fileUrl: version.fileUrl || null,
          isVisible: version.isVisible ?? true,
        },
      })
    } else {
      const created = await client.problemStatement.create({
        data: {
          id: crypto.randomUUID(),
          problemId,
          type: version.type,
          format: version.format,
          language: version.language || null,
          content: version.content || null,
          fileUrl: version.fileUrl || null,
          isVisible: version.isVisible ?? true,
        },
      })
      retained.add(created.id)
    }
  }
  await client.problemStatement.deleteMany({
    where: { problemId, type: { in: kinds }, id: { notIn: Array.from(retained) } },
  })
}

export async function updateProblem(user: JwtPayload, problemId: string, body: any) {
  const numericProblemId = Number(problemId)
  const expected = typeof body?.expectedUpdatedAt === 'string' ? new Date(body.expectedUpdatedAt) : null
  if (!expected || !Number.isFinite(expected.getTime())) fail(428, 'PROBLEM_VERSION_REQUIRED', '请刷新编辑器后保存，缺少题目版本')
  if (body?.status !== undefined && !['draft', 'published', 'archived'].includes(body.status)) fail(400, 'INVALID_PROBLEM_STATUS', '题目状态无效')
  if (body?.title !== undefined && !String(body.title).trim()) fail(400, 'PROBLEM_TITLE_REQUIRED', '题目标题不能为空')
  if (body?.status === 'published') {
    const publishCandidate = await prisma.problem.findUnique({ where: { id: numericProblemId }, select: { id: true, status: true, libraryScope: true, updatedAt: true } })
    if (!publishCandidate) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
    if (publishCandidate.libraryScope === 'platform' && publishCandidate.status !== 'published') {
      const readiness = await getLocalJudgeReadiness(numericProblemId)
      const failed = readiness.checks.filter(check => !check.passed)
      if (readiness.pending || failed.length) {
        const first = failed[0]
        fail(409, 'PLATFORM_PUBLISH_NOT_READY', first ? `平台题暂不能发布：${first.code}` : '平台题正在等待评测数据更新，请稍后重试', { checks: failed })
      }
      const qualification = await prisma.platformProblemQualification.findUnique({ where: { problemId: numericProblemId }, select: { status: true, snapshot: true } })
      const snapshotUpdatedAt = qualification?.snapshot && typeof qualification.snapshot === 'object' && !Array.isArray(qualification.snapshot)
        ? (qualification.snapshot as Record<string, unknown>).problemUpdatedAt
        : null
      if (qualification?.status !== 'qualified' || snapshotUpdatedAt !== publishCandidate.updatedAt.toISOString()) {
        fail(409, 'PLATFORM_PUBLISH_QUALIFICATION_REQUIRED', '平台题必须先完成并通过资格检查；题面或评测条件变化后需要重新检查', { qualificationStatus: qualification?.status || 'pending' })
      }
    }
  }
  const identityRequested = body?.platform !== undefined || body?.problemId !== undefined
  const identity = identityRequested ? normalizePrimaryProblemIdentity(body.platform, body.problemId) : undefined
  const bindings = normalizeProblemOjBindings(body?.ojBindings)
  let problem
  try {
    problem = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${numericProblemId} FOR UPDATE`
      const existing = await tx.problem.findUnique({ where: { id: numericProblemId } })
      if (!existing || !canModifyProblem(user, existing)) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
      try { assertNoDirectDifficultyMutation(body ?? {}, existing) } catch (error) {
        fail(400, 'DIRECT_DIFFICULTY_MUTATION', (error as Error).message)
      }
      if (existing.updatedAt.getTime() !== expected.getTime()) fail(409, 'PROBLEM_STALE', '题目已被修改，当前草稿已保留，请重新加载并核对后保存')
      if (existing.judgeConfig || await tx.problemTestSetSlot.count({ where: { problemId: existing.id } })) {
        const timeLimit = normalizeOptionalNumber(body?.timeLimit, '时间限制')
        const memoryLimit = normalizeOptionalNumber(body?.memoryLimit, '内存限制')
        if ((timeLimit !== undefined && timeLimit !== existing.timeLimit) || (memoryLimit !== undefined && memoryLimit !== existing.memoryLimit)) {
          fail(409, 'JUDGE_SETTINGS_WRITE_REQUIRED', '评测限制必须在评测配置中应用，题目内容未保存')
        }
      }
      const changedIdentity = identity && (identity.platform !== existing.platform || identity.problemId !== existing.problemId)
      if (changedIdentity) {
        if (existing.platform === 'carits' || identity.platform === 'carits') {
          fail(400, 'CARITS_PROBLEM_ID_IMMUTABLE', 'Carits 题号从 1000 起由服务器递增分配，创建后不可修改，也不能从其他平台手工改入')
        }
        if (!await canChangePrimaryIdentity(tx, existing)) fail(409, 'PROBLEM_IDENTITY_LOCKED', '已发布或被业务引用的主身份不能在普通编辑中修改')
        await assertPrimaryIdentityAvailable(tx, existing.libraryKey, identity, existing.id)
      }
      const updated = await tx.problem.update({ where: { id: existing.id }, data: {
        title: body?.title === undefined ? undefined : String(body.title).trim(),
        description: body?.description, statementType: body?.statementType, solutionType: body?.solutionType,
        solutionMarkdown: body?.solutionMarkdown, solutionVisible: body?.solutionVisible,
        timeLimit: normalizeOptionalNumber(body?.timeLimit, '时间限制'),
        memoryLimit: normalizeOptionalNumber(body?.memoryLimit, '内存限制'),
        status: body?.status,
        // Preserve the fact that an identity has been published, including after archival.
        publishedAt: body?.status === 'published' ? existing.publishedAt || new Date() : existing.publishedAt,
        visibility: existing.libraryScope === 'school' ? 'private' : 'public',
        ...(changedIdentity ? identity : {}),
        ...(bindings !== undefined ? { ojBindings: JSON.stringify(bindings) } : {}),
        updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)),
      } })
      await syncStatements(tx, existing.id, body?.statements, body?.solutions)
      if ((body?.description !== undefined && body.description !== existing.description)
        || (body?.statementType !== undefined && body.statementType !== existing.statementType)
        || body?.statements !== undefined) {
        await invalidateAutomaticProblemTags(tx, existing.id, user.userId)
      }
      // 官方题面写入的数据库守卫可能使难度转为需复核；响应不能返回写入前的状态。
      return tx.problem.findUniqueOrThrow({ where: { id: updated.id } })
    })
  } catch (error: any) {
    if (error?.code === 'P2002') fail(409, 'PROBLEM_EXISTS', '当前题库已存在相同平台题号')
    throw error
  }
  logger.audit('problem_updated', { userId: String(user.userId), action: 'update_problem', target: String(problem.id),
    metadata: { organizationId: problem.organizationId, status: problem.status, identityChanged: identityRequested } })
  return { ...withoutDifficultyEvidence(problem), permissions: problemPermissions(user, problem) }
}

export async function archiveProblem(user: JwtPayload, problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isInteger(numericProblemId) || numericProblemId <= 0) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const existing = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!existing || !canModifyProblem(user, existing)) {
    fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  if (existing.status === 'archived') return { changed: false, message: '题目已归档' }
  await prisma.problem.update({ where: { id: existing.id }, data: { status: 'archived' } })
  logger.audit('problem_archived', {
    userId: String(user.userId),
    action: 'archive_problem',
    target: String(existing.id),
    metadata: { organizationId: existing.organizationId, libraryScope: existing.libraryScope },
  })
  return { changed: true, message: '题目已归档' }
}
