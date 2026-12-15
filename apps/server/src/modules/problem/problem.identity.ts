import type { Prisma } from '@prisma/client'
import { normalizeOjPlatformKey, type JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { canUseProblem, canViewProblem } from './problem.authorization'
import { getGrantedPlatformProblemIds } from './problem.access'

export class ProblemIdentityError extends Error {
  constructor(public readonly statusCode: number, public readonly code: string, message: string, public readonly data?: unknown) {
    super(message)
    this.name = 'ProblemIdentityError'
  }
}

export type PrimaryProblemIdentity = { platform: string; problemId: string }
export const primaryIdentityKey = (value: PrimaryProblemIdentity) => JSON.stringify([value.platform, value.problemId])

export function normalizePrimaryProblemIdentity(platformInput: unknown, numberInput: unknown): PrimaryProblemIdentity {
  const platform = typeof platformInput === 'string' ? normalizeOjPlatformKey(platformInput) : null
  if (!platform) throw new ProblemIdentityError(400, 'INVALID_OJ_PLATFORM', '平台名称未注册，请选择有效的 OJ 平台')
  if (typeof numberInput !== 'string' || !numberInput.trim() || numberInput.trim().length > 128) {
    throw new ProblemIdentityError(400, 'INVALID_PROBLEM_NUMBER', '题号必须是 1 至 128 个字符的字符串')
  }
  return { platform, problemId: numberInput.trim() }
}

export function normalizeProblemOjBindings(input: unknown) {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length > 3) throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '关联来源必须是数组，最多 3 项')
  return input.map(item => {
    if (!item || typeof item !== 'object') throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '关联来源格式无效')
    const identity = normalizePrimaryProblemIdentity(item.platform, item.problemId)
    if (item.url !== undefined && typeof item.url !== 'string') throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '来源链接必须是字符串')
    return { ...identity, ...(item.url !== undefined ? { url: item.url as string } : {}) }
  })
}

const identitySelect = {
  id: true, platform: true, problemId: true, title: true, difficulty: true, difficultyStatus: true,
  libraryScope: true, personalOwnerUserId: true, targetPendingTransferId: true, migratedToProblemId: true, transferWriteFence: true, organizationId: true, ownerId: true, status: true, visibility: true,
  judgeConfig: true,
} as const satisfies Prisma.ProblemSelect
export type PrimaryProblemRecord = Prisma.ProblemGetPayload<{ select: typeof identitySelect }>
export type PrimaryProblemMatch =
  | { kind: 'found'; problem: PrimaryProblemRecord; usable: boolean }
  | { kind: 'not_found' | 'identity_conflict' }

/** Only primary columns are searched. Authorization may hide a result, never substitute another identity. */
export async function findPrimaryProblemIdentities(
  user: JwtPayload,
  identities: readonly PrimaryProblemIdentity[],
  client: Prisma.TransactionClient = prisma,
): Promise<Map<string, PrimaryProblemMatch>> {
  const unique = new Map(identities.map(identity => [primaryIdentityKey(identity), identity]))
  const matches = new Map<string, PrimaryProblemRecord[]>()
  if (unique.size) {
    const rows = await client.problem.findMany({
      where: { AND: [
        { problemId: { in: [...new Set([...unique.values()].map(identity => identity.problemId))] } },
        { OR: [
          { libraryScope: 'platform' },
          { libraryScope: 'personal', status: 'active', visibility: 'public' },
          ...(!user.organizationId ? [{ libraryScope: 'personal', personalOwnerUserId: user.userId }] : []),
          ...(user.organizationId ? [{ libraryScope: 'school', organizationId: user.organizationId }] : []),
        ] },
      ] },
      select: identitySelect,
    })
    const privatePlatformIds = rows
      .filter(row => row.libraryScope === 'platform' && row.status === 'published' && row.visibility !== 'public')
      .map(row => row.id)
    const grantedIds = await getGrantedPlatformProblemIds(user, privatePlatformIds, client)
    for (const row of rows) {
      const options = { hasPlatformGrant: grantedIds.has(row.id) }
      if (!canViewProblem(user, row, options) && !canUseProblem(user, row, options)) continue
      const normalizedPlatform = normalizeOjPlatformKey(row.platform)
      if (!normalizedPlatform || typeof row.problemId !== 'string') continue
      const key = primaryIdentityKey({ platform: normalizedPlatform, problemId: row.problemId })
      const group = matches.get(key) || []
      group.push(row)
      matches.set(key, group)
    }
    return new Map([...unique.keys()].map(key => {
      const group = matches.get(key) || []
      const usable = group.filter(row => canUseProblem(user, row, { hasPlatformGrant: grantedIds.has(row.id) }))
      // 历史数据可能同时存在大小写不同的平台记录。配置完整的唯一记录优先；
      // 仍有多个可用记录时必须显式报告冲突，避免把旧空配置当成正式题目。
      const configured = usable.filter(row => typeof row.judgeConfig === 'string' && row.judgeConfig.trim().length > 0)
      const selected = configured.length === 1 ? configured : usable
      const result: PrimaryProblemMatch = !group.length ? { kind: 'not_found' }
        : selected.length > 1 ? { kind: 'identity_conflict' }
        : selected.length === 1 ? { kind: 'found', problem: selected[0], usable: true }
        : { kind: 'found', problem: group[0], usable: false }
      return [key, result]
    }))
  }
  return new Map([...unique.keys()].map(key => [key, { kind: 'not_found' as const }]))
}

export async function findPrimaryUsableProblem(user: JwtPayload, rawPlatform: unknown, rawNumber: unknown, client: Prisma.TransactionClient = prisma) {
  const identity = normalizePrimaryProblemIdentity(rawPlatform, rawNumber)
  const result = (await findPrimaryProblemIdentities(user, [identity], client)).get(primaryIdentityKey(identity))!
  if (result.kind === 'identity_conflict') throw new ProblemIdentityError(409, 'PROBLEM_IDENTITY_CONFLICT', '相同平台和题号存在多个可访问记录，系统未自动选择')
  if (result.kind !== 'found' || !result.usable) return null
  const problem = await client.problem.findUnique({ where: { id: result.problem.id } })
  if (!problem) return null
  const grantedIds = problem.libraryScope === 'platform' && problem.visibility !== 'public'
    ? await getGrantedPlatformProblemIds(user, [problem.id], client)
    : new Set<number>()
  return canUseProblem(user, problem, { hasPlatformGrant: grantedIds.has(problem.id) }) ? problem : null
}

/** Write-time collision detection only; never used as a lookup fallback. Does not repair legacy rows. */
export async function assertPrimaryIdentityAvailable(client: Prisma.TransactionClient, libraryKey: string, identity: PrimaryProblemIdentity, exceptId?: number) {
  const candidates = await client.problem.findMany({
    where: { libraryKey, problemId: identity.problemId }, select: { id: true, platform: true },
  })
  if (candidates.some(row => row.id !== exceptId && normalizeOjPlatformKey(row.platform) === identity.platform)) {
    throw new ProblemIdentityError(409, 'PROBLEM_EXISTS', '当前题库存在相同主身份或待清理的历史平台名称，未创建或覆盖题目')
  }
}

export async function canChangePrimaryIdentity(client: Prisma.TransactionClient, problem: { id: number; platform: string; status: string; publishedAt: Date | null }) {
  if (normalizeOjPlatformKey(problem.platform) === 'carits' || problem.status !== 'draft' || problem.publishedAt) return false
  const [references, submissions] = await Promise.all([
    client.problem.findUnique({ where: { id: problem.id }, select: { _count: { select: {
      ProblemListEntry: true, AssignmentProblem: true, ContestProblems: true,
      TrainingSessionProblem: true, CopiedProblems: true, BlogReferences: true,
    } } } }),
    client.submission.count({ where: { problemInternalId: String(problem.id) } }),
  ])
  return Boolean(references) && submissions === 0 && Object.values(references!._count).every(count => count === 0)
}

type Binding = NonNullable<ReturnType<typeof normalizeProblemOjBindings>>[number]

/** 仅校验新加入的来源。未改动的旧记录即使已下架也不应阻断题面保存。 */
export async function validateRelatedSources(
  client: Prisma.TransactionClient, user: JwtPayload, primary: PrimaryProblemIdentity,
  bindings: Binding[] | undefined, existing?: PrimaryProblemIdentity & { id: number; ojBindings: string | null },
) {
  const keyOf = (item: PrimaryProblemIdentity) => primaryIdentityKey({
    platform: normalizeOjPlatformKey(item.platform) ?? item.platform, problemId: item.problemId.trim(),
  })
  const primaryKey = keyOf(primary)
  const changedPrimary = existing && primaryKey !== keyOf(existing)
  if (!bindings && !changedPrimary) return
  let old: Binding[] = []
  if (existing?.ojBindings) {
    try {
      old = normalizeProblemOjBindings(JSON.parse(existing.ojBindings)) ?? []
    } catch {
      if (changedPrimary && !bindings) throw new ProblemIdentityError(409, 'INVALID_OJ_BINDINGS', '历史关联来源无法读取，请先核对来源')
    }
  }
  const previous = [...old]
  const pending: Binding[] = []
  for (const binding of bindings ?? old) {
    const key = keyOf(binding)
    const index = previous.findIndex(item => keyOf(item) === key && item.url === binding.url)
    const unchanged = index >= 0
    if (key === primaryKey && (changedPrimary || !unchanged)) {
      throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '不能关联当前题目的主来源')
    }
    if (unchanged) previous.splice(index, 1)
    else {
      if ((bindings ?? old).filter(item => keyOf(item) === key).length > 1) {
        throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '该来源已添加')
      }
      pending.push(binding)
    }
  }
  if (!pending.length) return
  const matches = await findPrimaryProblemIdentities(user, pending, client)
  for (const item of pending) {
    const match = matches.get(primaryIdentityKey(item))
    if (match?.kind === 'identity_conflict') throw new ProblemIdentityError(409, 'PROBLEM_IDENTITY_CONFLICT', '对应题目不唯一，请核对关联来源')
    if (match?.kind !== 'found' || !match.usable || match.problem.id === existing?.id) {
      throw new ProblemIdentityError(400, 'INVALID_OJ_BINDINGS', '未找到可用的关联题目，请检查平台和题号')
    }
  }
}
