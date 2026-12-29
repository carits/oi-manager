import { canManageTransferAssets } from '../problem-transfer-candidate'
import { canApplyForAdmission } from '../platform-problem-admission.service'
import { Prisma } from '@prisma/client'
import { assertPlatformPublication, PlatformQualificationError } from '../problem-platform-qualification.service'
import { invalidateAutomaticProblemTags } from '../problem-tags-freshness'
import { resolveProblemContributorAccess } from '../problem-contributor-access'
import { normalizeOjPlatformKey, parseProblemSearchInput } from '@oi-manager/shared'
import { publicDifficulty, difficultyFilter, assertNoDirectDifficultyMutation } from '../problem-difficulty-policy'
import { buildProblemTagFilter, ProblemTagFilterError } from '../problem-tag-filter'
import { buildLearningTagFilterWhere, ContextualLearningTagError } from '../contextual-learning-tags.access'
import { exactSourceBindings, problemSourcePlatforms, problemSourceFilter } from '../problem.sources'
import { validateRelatedSources, findPrimaryProblemIdentities, primaryIdentityKey, normalizePrimaryProblemIdentity, normalizeProblemOjBindings, assertPrimaryIdentityAvailable, canChangePrimaryIdentity } from '../problem.identity'
import crypto from 'crypto'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../../prisma'
import { isPersonalContext } from '../../../middleware/auth'
import { paginatedResponse } from '../../../lib/pagination'
import logger from '../../../lib/logger'
import { generateCaritsProblemId } from '../problem.helpers'
import {
  canModifyProblem,
  canReadMigratedStatement,
  canViewProblem,
  canUseProblem,
  hasPlatformProblemAccessGrant,
  listProblemLibraries,
  personalLibraryWriteEnabled,
  canReadProblem,
  isPlatformManager,
  problemLibraryKey,
  problemDiscoveryWhere,
  problemPermissions,
} from '../problem.access'
import { isHackableJudgeConfig, parseJudgeConfig, resolveJudgeMode } from '../problem.hack.service'
import { legacySubmissionIoSuggestion } from '../../judge/domain/submission-io'
import { requestHasOrganizationCapability, requestOrganizationCapabilityScope } from '../../authorization/capabilities'
import { reservePersonalProblemSlot, PersonalProblemQuotaError } from '../problem-library-quota'
import { getProblemDataStatus } from '../problem-data-readiness.service'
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

export async function getLibraryDirectory(user: JwtPayload) {
  const existing = !user.organizationId && !personalLibraryWriteEnabled()
    && await prisma.problem.findFirst({where:{personalOwnerUserId:user.userId,targetPendingTransferId:null},select:{id:true}})
  return listProblemLibraries(user, Boolean(existing))
}

function resolveRequestedLibrary(
  user: JwtPayload,
  query: Record<string, unknown>,
): 'platform' | 'school' | 'personal' | 'personal_public' | 'discover' {
  if (query.library === 'discover') return 'discover'
  if (query.library === 'personal_public') return 'personal_public'
  if (query.library === 'personal') return 'personal'
  if (query.library === 'organization' || query.library === 'school') return 'school'
  if (query.library === 'platform') return 'platform'
  if (query.library !== undefined) fail(400, 'INVALID_LIBRARY_SCOPE', '请选择有效题库')
  if (query.visibility === 'public') return 'platform'
  if (query.visibility === 'private' && !isPlatformManager(user.accountRole)) return 'school'
  return isPersonalContext(user) || isPlatformManager(user.accountRole) ? 'platform' : 'school'
}

function requireLibraryAccess(user: JwtPayload, library: ReturnType<typeof resolveRequestedLibrary>) {
  if (library === 'personal' && !isPersonalContext(user)) fail(403, 'PERSONAL_WORKSPACE_REQUIRED', '请在个人工作区访问题库')
  if ((library === 'platform' || library === 'personal_public') && user.organizationId && !isPlatformManager(user.accountRole) && !requestHasOrganizationCapability(user, 'problem.create')) {
    fail(403, 'WORKSPACE_FORBIDDEN', '请在个人工作区浏览公开题库')
  }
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
    where: {
      libraryScope: 'platform',
      status: 'published',
      ...(user.organizationId && requestHasOrganizationCapability(user, 'problem.create')
        ? { OR: [{ visibility: 'public' }, { visibility: 'private', AccessGrants: { some: { organizationId: user.organizationId } } }] }
        : { visibility: 'public' }),
      AND: [{ OR: candidateOr }],
    },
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

async function matchingRelatedIds(user: JwtPayload, scope: Prisma.ProblemWhereInput, platform: string | null, number: string) {
  const ids: number[] = []
  let afterId = 0
  for (;;) {
    const rows = await prisma.problem.findMany({
      where: { AND: [scope, { id: { gt: afterId }, ojBindings: { contains: number, mode: 'insensitive' } }] },
      select: { id: true, ojBindings: true }, orderBy: { id: 'asc' }, take: 256,
    })
    const candidates = rows.map(row => ({ id: row.id, bindings: exactSourceBindings(row.ojBindings, platform, number) }))
    const matches = await findPrimaryProblemIdentities(user, candidates.flatMap(row => row.bindings))
    for (const row of candidates) {
      if (row.bindings.some(binding => {
        const match = matches.get(primaryIdentityKey(binding))
        return match?.kind === 'found' && match.usable && match.problem.id !== row.id
      })) ids.push(row.id)
    }
    if (rows.length < 256) return ids
    afterId = rows[rows.length - 1].id
  }
}

export async function listProblems(input: {
  user: JwtPayload
  query: Record<string, unknown>
  pagination: { page: number; pageSize: number; skip: number }
}) {
  const library = resolveRequestedLibrary(input.user, input.query)
  requireLibraryAccess(input.user, library)
  const platformManager = isPlatformManager(input.user.accountRole)

  const where: Prisma.ProblemWhereInput & { AND?: Prisma.ProblemWhereInput[] } = library === 'discover'
    ? problemDiscoveryWhere(input.user, input.query.ownership)
    : library === 'personal_public'
    ? { libraryScope: 'personal', status: 'active', visibility: 'public', organizationId: null }
    : library === 'personal'
    ? { libraryScope: 'personal', personalOwnerUserId: input.user.userId, organizationId: null }
    : library === 'platform'
    ? {
        libraryScope: 'platform',
        // Platform administrators always manage the full platform library.
        // Non-managers see published public problems, plus private platform problems
        // explicitly granted to their organization (for authorized org teachers).
        ...(platformManager
          ? {}
          : input.user.organizationId && requestHasOrganizationCapability(input.user, 'problem.create')
            ? {
                status: 'published',
                OR: [
                  { visibility: 'public' },
                  { visibility: 'private', AccessGrants: { some: { organizationId: input.user.organizationId } } },
                ],
              }
            : { status: 'published', visibility: 'public' }),
      }
    : {
        libraryScope: 'school',
        organizationId: input.user.organizationId,
        ...(requestOrganizationCapabilityScope(input.user, 'problem.manage') === 'all'
          ? {}
          : input.query.managed === 'true' ? { ownerId: input.user.userId }
            : { OR: [{ ownerId: input.user.userId }, { visibility: 'public', status: 'published' }] }),
        status: { not: 'archived' },
      }

  where.targetPendingTransferId = null
  where.migratedToProblemId = null
  if (library === 'personal' && input.query.status !== 'archived') where.status = { not: 'archived' }
  const { status, keyword, platform, ownerId, visibility: visibilityQuery } = input.query
  const search = parseProblemSearchInput(typeof keyword === 'string' ? keyword : undefined)
  try {
    where.AND = [...(where.AND || []), difficultyFilter(input.query)]
  } catch (error) {
    fail(400, 'INVALID_DIFFICULTY_FILTER', (error as Error).message)
  }
  if (library !== 'personal_public' && typeof status === 'string' && ['draft', 'active', 'published', 'archived'].includes(status)) {
    const normalizedStatus = library === 'personal' && status === 'published' ? 'active' : status
    where.AND = [...(where.AND || []), { status: normalizedStatus }]
  }
  if (library !== 'personal_public' && typeof visibilityQuery === 'string' && ['public', 'private'].includes(visibilityQuery)) {
    if (library === 'school' || library === 'personal' || platformManager || input.query.library === 'platform') {
      where.AND = [...(where.AND || []), { visibility: visibilityQuery }]
    }
  }
  if (typeof ownerId === 'string' && library === 'school') {
    if (!Number.isSafeInteger(Number(ownerId)) || Number(ownerId) <= 0) fail(400, 'INVALID_PROBLEM_OWNER', '题目负责人无效')
    where.AND = [...(where.AND || []), { ownerId: Number(ownerId) }]
  }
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
  const canViewLocalEvaluationDetails = library === 'personal' || platformManager || requestHasOrganizationCapability(input.user, 'problem.manage')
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
    const healthyProjection: Prisma.ProblemWhereInput = {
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
  const { skip, pageSize } = input.pagination
  const random = library === 'discover' && input.query.random === 'true'
  const readPage = (filter: Prisma.ProblemWhereInput, offset: number, limit: number) =>
    prisma.problem.findMany({
      where: filter,
      include: {
        Owner: { select: { username: true, avatar: true } },
        DataStatusProjections: {
          where: { slot: 'STABLE', invalidatedAt: null },
          select: { state: true, formalCaseCount: true, sampleCaseCount: true },
        },
      },
      // 题库按对用户可见的题号排序，避免导入时间把小题号挤到后面。
      // problemId 是题库题号；id 只作为同题号时的稳定兜底。
      orderBy: [{ problemId: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: limit,
    })

  const searchPage = async () => {
    if (search) {
      const primary = {
        ...(sourcePlatform ? { platform: sourcePlatform } : {}),
        problemId: { equals: search.problemId, mode: 'insensitive' as const },
      }
      const exactWhere = { AND: [where, primary] }
      const [primaryCount, relatedIds] = await Promise.all([
        prisma.problem.count({ where: exactWhere }),
        matchingRelatedIds(input.user, { AND: [where, { NOT: primary }] }, sourcePlatform, search.problemId),
      ])
      // 主来源优先。跨越两组的页面只补齐剩余条数，两个查询沿用相同权限范围。
      if (primaryCount || relatedIds.length) {
        const total = primaryCount + relatedIds.length
        const offset = random ? crypto.randomInt(total) : skip
        const limit = random ? 1 : pageSize
        const rows = offset < primaryCount ? await readPage(exactWhere, offset, Math.min(limit, primaryCount - offset)) : []
        if (rows.length < limit && relatedIds.length) {
          rows.push(...await readPage({ AND: [where, { id: { in: relatedIds } }] },
            Math.max(0, offset - primaryCount), limit - rows.length))
        }
        return { problems: rows, total }
      }
      where.AND = [...(where.AND || []), {
        OR: [
          { ...(sourcePlatform ? { platform: sourcePlatform } : {}), problemId: { contains: search.problemId, mode: 'insensitive' } },
          { title: { contains: search.problemId, mode: 'insensitive' } },
        ],
      }]
    }
    if (random) {
      const total = await prisma.problem.count({ where })
      return { problems: total ? await readPage(where, crypto.randomInt(total), 1) : [], total }
    }
    const [problems, total] = await Promise.all([readPage(where, skip, pageSize), prisma.problem.count({ where })])
    return { problems, total }
  }
  const { problems, total } = await searchPage()
  const [solveStatuses, tagRows] = await Promise.all([
    library !== 'school' ? loadProblemSolveStatuses(input.user, problems) : new Map<number, ProblemSolveStatus>(),
    input.query.algorithmTags === 'true' && problems.length
      ? prisma.problemTagAssignment.findMany({
          where: {
            problemId: { in: problems.map(problem => problem.id) }, scopeKey: 'problem', status: 'APPROVED',
            Tag: { dimension: { in: ['K', 'T'] }, status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } },
          },
          select: { problemId: true, Tag: { select: { name: true } } },
          orderBy: [{ Tag: { name: 'asc' } }, { id: 'asc' }],
        })
      : [],
  ])
  const tagsByProblem = new Map<number, Set<string>>()
  for (const row of tagRows) {
    const names = tagsByProblem.get(row.problemId) ?? new Set<string>()
    names.add(row.Tag.name)
    tagsByProblem.set(row.problemId, names)
  }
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
      id: problem.id, platform: problem.platform, problemId: problem.problemId, title: problem.title,
      libraryScope: wireScope(problem.libraryScope), status: problem.status, visibility: problem.visibility,
      difficulty: publicDifficulty(problem), timeLimit: problem.timeLimit, memoryLimit: problem.memoryLimit,
      createdAt: problem.createdAt, updatedAt: problem.updatedAt, ojBindings: problem.ojBindings,
      ownerId: problem.ownerId,
      ownerName: Owner.username,
      ownerAvatar: Owner.avatar,
      judgeConfigurationPresent: Boolean(problem.judgeConfig?.trim()),
      localEvaluation,
      ...(readinessById.has(problem.id) ? { judgeReadiness: readinessById.get(problem.id) } : {}),
      ...(solveStatuses.has(problem.id) ? { solveStatus: solveStatuses.get(problem.id) } : {}),
      platforms: problemSourcePlatforms(problem),
      ...(input.query.algorithmTags === 'true' ? { algorithmTags: [...(tagsByProblem.get(problem.id) ?? [])] } : {}),
      permissions: problemPermissions(input.user, problem, {
        hasPlatformGrant: library === 'discover' && !platformManager && Boolean(input.user.organizationId)
          && problem.libraryScope === 'platform' && problem.visibility === 'private',
      }),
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

function wireScope(scope: string) {
  return scope === 'school' ? 'organization' : scope
}

export async function createProblem(user: JwtPayload, body: any) {
  try { assertNoDirectDifficultyMutation(body ?? {}) } catch (error) {
    fail(400, 'DIRECT_DIFFICULTY_MUTATION', (error as Error).message)
  }
  const platformManager = isPlatformManager(user.accountRole)
  const organizationCreator = Boolean(user.organizationId && requestHasOrganizationCapability(user, 'problem.create'))
  const target = body?.targetLibrary
  const requested = target?.scope ?? (organizationCreator ? 'organization' : 'platform')
  if (!['organization', 'platform', 'personal'].includes(requested)) fail(400, 'INVALID_LIBRARY_SCOPE', '请选择有效题库')
  const libraryScope = requested === 'organization' ? 'school' : requested
  if (libraryScope === 'personal') {
    if (!isPersonalContext(user) || !personalLibraryWriteEnabled()) fail(403, 'PERSONAL_CREATION_DISABLED', '当前工作区不能创建个人题目')
    if (body.visibility !== undefined && body.visibility !== 'private') fail(400, 'PERSONAL_PROBLEM_PRIVATE', '个人题目只能保存在私有题库')
  } else if (libraryScope === 'school') {
    if (!organizationCreator || (target && target.organizationId !== user.organizationId)) fail(403, 'ORGANIZATION_CREATE_FORBIDDEN', '无权在该组织题库创建题目')
  } else if (!platformManager || !isPersonalContext(user)) fail(403, 'PLATFORM_CREATE_FORBIDDEN', '无权在当前工作区创建平台题目')

  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  if (!title) fail(400, 'PROBLEM_TITLE_REQUIRED', '标题不能为空')
  const status = body?.status ?? 'draft'
  if (!(libraryScope === 'personal' ? ['draft', 'active'] : ['draft', 'published']).includes(status)) fail(400, 'INVALID_PROBLEM_STATUS', '题目状态无效')
  const statements = body?.statements ?? []
  const solutions = body?.solutions ?? []
  const versions = normalizeVersions(statements, solutions)

  if (libraryScope === 'platform' && status === 'published') {
    fail(409, 'PLATFORM_PUBLISH_REQUIRES_REVIEW', '平台题必须先完成题面、正式数据和评测资格检查后发布')
  }
  const organizationId = libraryScope === 'school' ? user.organizationId! : null
  const libraryKey = problemLibraryKey(libraryScope, libraryScope === 'personal' ? user.userId : organizationId)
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
      if (libraryScope === 'personal') await reservePersonalProblemSlot(tx, user.userId)
      const identity = requestedIdentity ?? normalizePrimaryProblemIdentity('carits', await generateCaritsProblemId(tx))
      const { platform, problemId } = identity
      await assertPrimaryIdentityAvailable(tx, libraryKey, identity)
      await validateRelatedSources(tx, user, identity, ojBindings)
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
          createdByUserId: user.userId,
          ownerId: user.userId,
          ownerType: libraryScope === 'personal' ? 'user' : libraryScope === 'school' ? 'teacher' : 'admin',
          personalOwnerUserId: libraryScope === 'personal' ? user.userId : null,
          libraryScope,
          libraryKey,
          organizationId,
          // 新建题目默认 private，避免创建或普通发布操作导致平台题意外公开。
          visibility: 'private',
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
    if (error instanceof PersonalProblemQuotaError) fail(409, error.code, error.message)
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
  return { id: problem.id, platform: problem.platform, problemId: problem.problemId, title: problem.title, libraryScope: wireScope(problem.libraryScope), visibility: problem.visibility, status: problem.status, publishedAt: problem.publishedAt, updatedAt: problem.updatedAt, permissions: problemPermissions(user, problem) }
}

export async function listSchoolProblemCreators(user: JwtPayload) {
  if (!requestHasOrganizationCapability(user, 'problem.create')) fail(403, 'TEACHER_ONLY', '校内题库仅对获授权教师开放')
  if (!user.organizationId) {
    fail(403, 'SCHOOL_MEMBERSHIP_REQUIRED', '当前账号未关联学校')
  }
  const where: any = {
    libraryScope: 'school', targetPendingTransferId: null, migratedToProblemId: null,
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
  const sourceArchive = Boolean(problem && canReadMigratedStatement(user, problem))
  const transferAssets = Boolean(problem?.targetPendingTransferId && await canManageTransferAssets(user,problem))
  if (!problem || (!sourceArchive && !transferAssets && !await canReadProblem(user, problem))) {
    fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  const migratedTarget = sourceArchive && problem.migratedToProblemId
    ? await prisma.problem.findUnique({ where: { id: problem.migratedToProblemId }, select: {
        id: true, libraryScope: true, organizationId: true, ownerId: true, personalOwnerUserId: true,
        status: true, visibility: true, migratedToProblemId: true, targetPendingTransferId: true,
      } }) : null
  const migration = sourceArchive ? {
    targetProblemId: migratedTarget && canViewProblem(user, migratedTarget) ? migratedTarget.id : null,
  } : null
  const canEdit = canModifyProblem(user, problem) || transferAssets
  const hasPlatformGrant = problem.libraryScope === 'platform' && problem.visibility !== 'public'
    ? await hasPlatformProblemAccessGrant(user, problem.id)
    : false
  const accessOptions = { hasPlatformGrant }
  const contributorOnly = sourceArchive || (!transferAssets && !canViewProblem(user, problem, accessOptions))
  const contribution = sourceArchive || transferAssets ? null : await resolveProblemContributorAccess(user, String(problem.id))
  const statements = problem.ProblemStatement.filter(item => (
    item.type === 'statement' && item.isVisible
  ))
  const solutions = problem.ProblemStatement.filter(item => (
    !contributorOnly && item.type === 'solution' && (canEdit || item.isVisible)
  ))
  const acceptedHackCount = await prisma.problemHackAttempt.count({
    where: { problemId: problem.id, status: 'accepted' },
  })
  const { ProblemHackConfig, Owner, TestSetSlots, ...data } = problem
  const practice = data.libraryScope === 'personal' && !sourceArchive
    ? await getProblemDataStatus(user, data.id, 'practice') : null
  const canApplyAdmission = canApplyForAdmission(user, data)
  const latestAdmission = canApplyAdmission
    ? await prisma.platformProblemAdmission.findFirst({
      where: { sourceProblemId: data.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        revision: true,
        approvedProblemId: true,
        reviewNote: true,
        ApprovedProblem: { select: { id: true, status: true, visibility: true } },
      },
    })
    : null
  const permissions = problemPermissions(user, data, accessOptions)
  const judgeConfig = parseJudgeConfig(data.judgeConfig)
  const hackable = isHackableJudgeConfig(judgeConfig)
  const legacyIo = legacySubmissionIoSuggestion(judgeConfig)
  return {
    migration,
    id: data.id, platform: data.platform, problemId: data.problemId, title: data.title, description: data.description,
    statementType: data.statementType, statementPdfUrl: data.statementPdfUrl, timeLimit: data.timeLimit,
    memoryLimit: data.memoryLimit, visibility: data.visibility, status: data.status, libraryScope: wireScope(data.libraryScope),
    ownerId: data.ownerId, ownerType: data.ownerType, allowedLanguages: data.allowedLanguages, ojBindings: data.ojBindings,
    createdAt: data.createdAt, updatedAt: data.updatedAt, solutionVisible: !contributorOnly && data.solutionVisible,
    solutionType: contributorOnly ? 'none' : data.solutionType, problemType: data.problemType,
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
      canEdit,
      canApplyAdmission,
      canEditIdentity: !transferAssets && canEdit && await canChangePrimaryIdentity(prisma, problem),
      canSubmit: data.libraryScope === 'personal'
        ? canUseProblem(user, data, accessOptions) && practice?.local.canSubmit === true
        : canUseProblem(user, data, accessOptions) && permissions.canView,
      canContributePrograms: canEdit,
      canContributeData: canEdit || (data.status === 'published' && canUseProblem(user, data, accessOptions) && (data.dataContributionEnabled || Boolean(ProblemHackConfig?.enabled))),
    },
    platformAdmission: latestAdmission
      ? {
        id: latestAdmission.id,
        status: latestAdmission.status,
        revision: latestAdmission.revision,
        approvedProblemId: latestAdmission.approvedProblemId,
        approvedProblemPublic: Boolean(latestAdmission.ApprovedProblem && latestAdmission.ApprovedProblem.status === 'published' && latestAdmission.ApprovedProblem.visibility === 'public'),
        reviewNote: latestAdmission.reviewNote,
      }
      : null,
    hack: {
      enabled: Boolean(ProblemHackConfig?.enabled) && hackable,
      acceptedCount: acceptedHackCount,
      canHack: Boolean(ProblemHackConfig?.enabled)
        && hackable
        && canUseProblem(user, data)
        && permissions.canView,
      mode: resolveJudgeMode(judgeConfig),
    },
    readiness: { stable: data.libraryScope === 'personal' ? practice?.local.canSubmit === true : TestSetSlots.some(slot => slot.slot === 'STABLE'), published: data.status === 'published' },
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
  if (body?.status !== undefined && !['draft', 'active', 'published', 'archived'].includes(body.status)) fail(400, 'INVALID_PROBLEM_STATUS', '题目状态无效')
  if (body?.title !== undefined && !String(body.title).trim()) fail(400, 'PROBLEM_TITLE_REQUIRED', '题目标题不能为空')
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
      if (existing.libraryScope === 'personal' && body.status === 'published') fail(400, 'INVALID_PROBLEM_STATUS', '个人题目请使用启用练习状态')
      if (existing.libraryScope !== 'personal' && body.status === 'active') fail(400, 'INVALID_PROBLEM_STATUS', '组织及平台题目应使用发布流程')
      if (existing.updatedAt.getTime() !== expected.getTime()) fail(409, 'PROBLEM_STALE', '题目已被修改，当前草稿已保留，请重新加载并核对后保存')
      if (existing.judgeConfig || await tx.problemTestSetSlot.count({ where: { problemId: existing.id } })) {
        const timeLimit = normalizeOptionalNumber(body?.timeLimit, '时间限制')
        const memoryLimit = normalizeOptionalNumber(body?.memoryLimit, '内存限制')
        if ((timeLimit !== undefined && timeLimit !== existing.timeLimit) || (memoryLimit !== undefined && memoryLimit !== existing.memoryLimit)) {
          fail(409, 'JUDGE_SETTINGS_WRITE_REQUIRED', '评测限制必须在评测配置中应用，题目内容未保存')
        }
      }
      if (existing.libraryScope === 'platform' && (body?.status === 'published' || (existing.status === 'published' && body?.status !== 'archived' && body?.status !== 'draft'))) {
        const contentChanges = Object.entries(body || {}).filter(([key, value]) => !['status', 'expectedUpdatedAt', 'visibility'].includes(key) && value !== undefined)
          .some(([key, value]) => !['title', 'description', 'statementType', 'solutionType', 'solutionMarkdown', 'solutionVisible', 'statements', 'solutions'].includes(key) && (existing as Record<string, unknown>)[key] !== value)
        if (contentChanges) fail(409, 'PLATFORM_REQUALIFICATION_REQUIRED', '请先撤回发布保存修改，重新通过发布前质量检查后再发布')
        const readiness = await getLocalJudgeReadiness(existing.id)
        if (!readiness.ready || readiness.pending) fail(409, 'PLATFORM_LOCAL_JUDGE_NOT_READY', '当前物理评测数据未就绪，请恢复评测节点和库存核验后再发布')
        try { await assertPlatformPublication(tx, existing.id) }
        catch (error) {
          if (error instanceof PlatformQualificationError) fail(error.statusCode, error.code, error.message)
          throw error
        }
      }
      await validateRelatedSources(tx, user, identity ?? existing, bindings, existing)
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
        // 普通编辑与发布/撤回操作不得覆盖可见范围；可见范围统一通过独立接口修改。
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
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
  } catch (error: any) {
    if (error?.code === 'P2002') fail(409, 'PROBLEM_EXISTS', '当前题库已存在相同平台题号')
    throw error
  }
  logger.audit('problem_updated', { userId: String(user.userId), action: 'update_problem', target: String(problem.id),
    metadata: { organizationId: problem.organizationId, status: problem.status, identityChanged: identityRequested } })
  return { id: problem.id, platform: problem.platform, problemId: problem.problemId, title: problem.title, libraryScope: wireScope(problem.libraryScope), visibility: problem.visibility, status: problem.status, publishedAt: problem.publishedAt, updatedAt: problem.updatedAt, permissions: problemPermissions(user, problem) }
}

export async function archiveProblem(user: JwtPayload, problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isInteger(numericProblemId) || numericProblemId <= 0) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const existing = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!existing || !canModifyProblem(user, existing)) {
    fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  }
  if (existing.status === 'archived') return { changed: false, message: '题目已归档' }
  const changed = await prisma.problem.updateMany({
    where: { id: existing.id, updatedAt: existing.updatedAt, targetPendingTransferId: null, migratedToProblemId: null, transferWriteFence: null },
    data: { status: 'archived' },
  })
  if (!changed.count) fail(409, 'PROBLEM_STALE', '题目状态已变更，请刷新后重试')
  logger.audit('problem_archived', {
    userId: String(user.userId),
    action: 'archive_problem',
    target: String(existing.id),
    metadata: { organizationId: existing.organizationId, libraryScope: existing.libraryScope },
  })
  return { changed: true, message: '题目已归档' }
}

/**
 * 独立修改题目可见范围（public <-> private），支持平台题库、组织题库与个人题库；
 * 不改变发布/启用状态，也不影响测试数据槽或已有活动引用。
 */
export async function updateProblemVisibility(
  user: JwtPayload,
  problemId: string,
  body: { visibility: 'public' | 'private'; expectedUpdatedAt: string },
) {
  const numericProblemId = Number(problemId)
  if (!Number.isInteger(numericProblemId) || numericProblemId <= 0) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const expected = new Date(String(body.expectedUpdatedAt))
  if (Number.isNaN(expected.getTime())) fail(400, 'PROBLEM_VERSION_REQUIRED', '请先重新加载题目后再修改可见范围')
  const nextVisibility = body.visibility === 'public' ? 'public' : 'private'

  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${numericProblemId} FOR UPDATE`
    const existing = await tx.problem.findUnique({ where: { id: numericProblemId } })
    if (!existing) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
    if (existing.libraryScope === 'platform' && !isPlatformManager(user.accountRole)) {
      fail(403, 'PLATFORM_MANAGER_REQUIRED', '仅平台管理员可以修改平台题目的可见范围')
    }
    const perms = problemPermissions(user, existing)
    if (!perms.canChangeVisibility) {
      fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
    }
    if (existing.updatedAt.getTime() !== expected.getTime()) {
      fail(409, 'PROBLEM_STALE', '题目已被其他操作更新，请刷新后重试')
    }
    if (existing.visibility === nextVisibility) {
      return existing
    }
    // 仅平台题库在已发布状态下切换为公开题库时，复核评测数据与发布前质量检查门禁。
    if (existing.libraryScope === 'platform' && nextVisibility === 'public' && existing.status === 'published') {
      const readiness = await getLocalJudgeReadiness(existing.id)
      if (!readiness.ready || readiness.pending) {
        fail(409, 'PLATFORM_LOCAL_JUDGE_NOT_READY', '当前物理评测数据未就绪，暂不能公开到平台题库')
      }
      try {
        await assertPlatformPublication(tx, existing.id)
      } catch (error) {
        if (error instanceof PlatformQualificationError) fail(error.statusCode, error.code, error.message)
        throw error
      }
    }
    const nextUpdatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1))
    const row = await tx.problem.update({
      where: { id: existing.id },
      data: {
        visibility: nextVisibility,
        updatedAt: nextUpdatedAt,
      },
    })
    await tx.platformAuditLog.create({
      data: {
        action: 'problem_visibility_updated',
        targetType: 'Problem',
        targetId: String(existing.id),
        metadata: {
          actorUserId: user.userId,
          libraryScope: existing.libraryScope,
          organizationId: existing.organizationId,
          fromVisibility: existing.visibility,
          toVisibility: nextVisibility,
          problemStatus: existing.status,
          changedAt: nextUpdatedAt.toISOString(),
        },
      },
    })
    return row
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })

  logger.audit('problem_visibility_updated', {
    userId: String(user.userId),
    action: 'update_problem_visibility',
    target: String(updated.id),
    metadata: { libraryScope: updated.libraryScope, visibility: updated.visibility, status: updated.status },
  })
  return {
    id: updated.id,
    libraryScope: wireScope(updated.libraryScope),
    status: updated.status,
    visibility: updated.visibility === 'public' ? 'public' as const : 'private' as const,
    updatedAt: updated.updatedAt,
  }
}

async function requirePlatformProblemForGrant(user: JwtPayload, problemId: string) {
  if (!isPlatformManager(user.accountRole)) {
    fail(403, 'PLATFORM_MANAGER_REQUIRED', '仅平台管理员可以管理平台题目的组织使用授权')
  }
  const numericProblemId = Number(problemId)
  if (!Number.isInteger(numericProblemId) || numericProblemId <= 0) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  const problem = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!problem || !canModifyProblem(user, problem)) fail(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  if (problem.libraryScope !== 'platform') {
    fail(400, 'ACCESS_GRANT_PLATFORM_ONLY', '只有平台题库题目支持配置组织授权')
  }
  return problem
}

export async function listProblemAccessGrants(user: JwtPayload, problemId: string) {
  const problem = await requirePlatformProblemForGrant(user, problemId)
  const [grants, organizations] = await Promise.all([
    prisma.platformProblemAccessGrant.findMany({
      where: { problemId: problem.id },
      include: {
        Organization: { select: { id: true, name: true } },
        GrantedBy: { select: { id: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.organization.findMany({
      where: { status: 'active' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 200,
    }),
  ])
  const grantedOrgIds = new Set(grants.map(item => item.organizationId))
  return {
    grants: grants.map(item => ({
      id: item.id,
      problemId: item.problemId,
      organizationId: item.organizationId,
      organizationName: item.Organization.name,
      grantedById: item.grantedById,
      grantedByUsername: item.GrantedBy?.username ?? null,
      note: item.note,
      createdAt: item.createdAt,
    })),
    availableOrganizations: organizations.filter(org => !grantedOrgIds.has(org.id)),
  }
}

export async function grantProblemAccess(
  user: JwtPayload,
  problemId: string,
  body: { organizationId: number; note?: string },
) {
  const problem = await requirePlatformProblemForGrant(user, problemId)
  const org = await prisma.organization.findUnique({
    where: { id: body.organizationId },
    select: { id: true, name: true, status: true },
  })
  if (!org || org.status !== 'active') {
    fail(404, 'ORGANIZATION_NOT_FOUND', '目标组织不存在或未启用')
  }
  const grant = await prisma.$transaction(async tx => {
    const row = await tx.platformProblemAccessGrant.upsert({
      where: { problemId_organizationId: { problemId: problem.id, organizationId: org.id } },
      create: {
        problemId: problem.id,
        organizationId: org.id,
        grantedById: user.userId,
        note: body.note?.trim() || null,
      },
      update: {
        grantedById: user.userId,
        note: body.note?.trim() || null,
      },
      include: {
        Organization: { select: { id: true, name: true } },
        GrantedBy: { select: { id: true, username: true } },
      },
    })
    await tx.platformAuditLog.create({
      data: {
        action: 'problem_access_granted',
        targetType: 'Problem',
        targetId: String(problem.id),
        metadata: {
          actorUserId: user.userId,
          organizationId: org.id,
          organizationName: org.name,
          note: row.note,
        },
      },
    })
    return row
  })
  return {
    id: grant.id,
    problemId: grant.problemId,
    organizationId: grant.organizationId,
    organizationName: grant.Organization.name,
    grantedById: grant.grantedById,
    grantedByUsername: grant.GrantedBy?.username ?? null,
    note: grant.note,
    createdAt: grant.createdAt,
  }
}

export async function revokeProblemAccess(user: JwtPayload, problemId: string, organizationIdRaw: string) {
  const problem = await requirePlatformProblemForGrant(user, problemId)
  const organizationId = Number(organizationIdRaw)
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    fail(400, 'INVALID_ORGANIZATION_ID', '组织编号无效')
  }
  await prisma.$transaction(async tx => {
    await tx.platformProblemAccessGrant.deleteMany({
      where: { problemId: problem.id, organizationId },
    })
    await tx.platformAuditLog.create({
      data: {
        action: 'problem_access_revoked',
        targetType: 'Problem',
        targetId: String(problem.id),
        metadata: {
          actorUserId: user.userId,
          organizationId,
        },
      },
    })
  })
  return { revoked: true as const }
}
