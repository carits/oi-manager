import type { Prisma } from '@prisma/client'
import type { JwtPayload, ProblemLibraryScope } from '@oi-manager/shared'
import { requestHasOrganizationCapability, requestOrganizationCapabilityScope } from '../authorization/capabilities'

export type ProblemAccessAction = 'view' | 'use' | 'edit' | 'publish' | 'archive'

export interface ProblemAccessRecord {
  id: number
  libraryScope: string
  organizationId: number | null
  ownerId: number
  status: string
  visibility: string
  personalOwnerUserId?: number | null
  targetPendingTransferId?: string | null
  migratedToProblemId?: number | null
  transferWriteFence?: string | null
}

export const isPlatformManager = (role: string) => role === 'platform_admin' || role === 'super_admin'
const isOrganizationContext = (user: JwtPayload) => Boolean(user.organizationId)
const accountRole = (user: JwtPayload) => user.accountRole

export function problemLibraryKey(scope: ProblemLibraryScope | 'school', ownerId?: number | null): string {
  if (scope === 'platform') return 'platform'
  if (!Number.isSafeInteger(ownerId) || Number(ownerId) <= 0) throw new Error('题库必须有有效属主')
  if (scope === 'school' || scope === 'organization') return `organization:${ownerId}`
  if (scope === 'personal') return `personal:${ownerId}`
  throw new Error('无效题库类型')
}

export const personalLibraryWriteEnabled = () => process.env.OI_PERSONAL_LIBRARY_ENABLED === '1'

export const canAccessPersonalLibrary = (user: JwtPayload) =>
  !isOrganizationContext(user) || requestHasOrganizationCapability(user, 'problem.create')

export function personalProblemOwner(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  return problem.libraryScope === 'personal' && canAccessPersonalLibrary(user)
    && problem.organizationId === null && problem.personalOwnerUserId === user.userId
}

export function listProblemLibraries(user: JwtPayload, hasPersonalAssets = false) {
  const items: Array<{scope: ProblemLibraryScope; organizationId: number | null; canCreate: boolean}> = []
  if (canAccessPersonalLibrary(user) && (personalLibraryWriteEnabled() || hasPersonalAssets)) {
    items.push({ scope: 'personal', organizationId: null, canCreate: personalLibraryWriteEnabled() })
  }
  if (user.organizationId && requestHasOrganizationCapability(user, 'problem.create')) {
    items.push({ scope: 'organization', organizationId: user.organizationId, canCreate: false })
  }
  if (!isOrganizationContext(user) || requestHasOrganizationCapability(user, 'problem.create') || isPlatformManager(user.accountRole)) {
    items.push({ scope: 'platform', organizationId: null, canCreate: isPlatformManager(user.accountRole) && !isOrganizationContext(user) })
  }
  return { transfersEnabled: false, items }
}

export type ProblemAccessOptions = {
  /** 当前用户的组织是否拥有该私有平台题的使用授权。 */
  hasPlatformGrant?: boolean
}

export const isPublicPlatformProblem = (problem: Pick<ProblemAccessRecord, 'libraryScope' | 'status' | 'visibility'>): boolean =>
  problem.libraryScope === 'platform' && problem.status === 'published' && problem.visibility === 'public'

export function canDiscoverPublicPlatformProblem(problem: Pick<ProblemAccessRecord, 'libraryScope' | 'status' | 'visibility'>): boolean {
  return isPublicPlatformProblem(problem)
}

export function canViewProblem(user: JwtPayload, problem: ProblemAccessRecord, options?: ProblemAccessOptions): boolean {
  if (problem.targetPendingTransferId || problem.migratedToProblemId) return false
  if (problem.libraryScope === 'personal') {
    if (personalProblemOwner(user, problem)) return true
    // 个人题已发布（active）且设为公开（public）时，所有个人空间用户与具备建题权限的组织教师均可查看与使用；不进入平台官方题库。
    if (problem.status !== 'active' || problem.visibility !== 'public') return false
    return !isOrganizationContext(user) || requestHasOrganizationCapability(user, 'problem.create')
  }
  if (problem.libraryScope === 'platform') {
    if (isPlatformManager(accountRole(user))) return true
    if (problem.status !== 'published') return false
    if (problem.visibility === 'public') {
      if (!isOrganizationContext(user)) return true
      return requestHasOrganizationCapability(user, 'problem.create')
    }
    // 私有平台题（仅授权使用）：仅平台管理员或已获得该题授权的组织教师可见。
    return isOrganizationContext(user)
      && requestHasOrganizationCapability(user, 'problem.create')
      && options?.hasPlatformGrant === true
  }
  if (problem.libraryScope !== 'school' && problem.libraryScope !== 'organization') return false
  if (!isOrganizationContext(user) || problem.organizationId !== user.organizationId) return false
  if (!requestHasOrganizationCapability(user, 'problem.create')) return false
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
  // 组织题关闭公开（private）：创建者及有管理权限的组织管理员可见可管，其他普通教师不可见。
  if (problem.visibility !== 'public') {
    return scope === 'all' || problem.ownerId === user.userId
  }
  return scope === 'all' || problem.ownerId === user.userId || problem.status === 'published'
}

export function canReadMigratedStatement(user: JwtPayload, problem: ProblemAccessRecord & { publishedAt?: Date | null }, options?: ProblemAccessOptions): boolean {
  if (!problem.migratedToProblemId || problem.status !== 'archived' || problem.targetPendingTransferId) return false
  if (problem.libraryScope === 'personal') return personalProblemOwner(user, problem)
  if (problem.libraryScope === 'platform' && problem.visibility === 'public' && problem.publishedAt) {
    return canViewProblem(user, { ...problem, status: 'published', migratedToProblemId: null }, options)
  }
  // Managers keep their source-side read scope. Activity participants use the original activity snapshot.
  return canViewProblem(user, { ...problem, migratedToProblemId: null }, options)
}

/** 与单项可见性保持同一规则，供数据库在计数和分页前限制范围。 */
export function problemViewWhere(user: JwtPayload): Prisma.ProblemWhereInput {
  const branches: Prisma.ProblemWhereInput[] = []
  if (canAccessPersonalLibrary(user)) {
    branches.push({ libraryScope: 'personal', personalOwnerUserId: user.userId, organizationId: null })
    branches.push({ libraryScope: 'personal', status: 'active', visibility: 'public', organizationId: null })
  }
  if (isPlatformManager(accountRole(user))) {
    branches.push({ libraryScope: 'platform' })
  } else if (!isOrganizationContext(user)) {
    branches.push({ libraryScope: 'platform', status: 'published', visibility: 'public' })
  } else if (requestHasOrganizationCapability(user, 'problem.create')) {
    branches.push({
      libraryScope: 'platform',
      status: 'published',
      OR: [
        { visibility: 'public' },
        { visibility: 'private', AccessGrants: { some: { organizationId: user.organizationId! } } },
      ],
    })
  }
  if (isOrganizationContext(user) && requestHasOrganizationCapability(user, 'problem.create')) {
    const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
    branches.push({
      libraryScope: 'school',
      organizationId: user.organizationId,
      ...(scope === 'all'
        ? {}
        : { OR: [{ ownerId: user.userId }, { visibility: 'public', status: 'published' }] }),
    })
  }
  // 空 OR 在组合查询中可能被 Prisma 省略；使用不可命中的主键集合闭合权限。
  return branches.length ? { targetPendingTransferId: null, migratedToProblemId: null, OR: branches } : { id: { in: [] } }
}

export function problemDiscoveryWhere(user: JwtPayload, ownership?: unknown): { AND: Prisma.ProblemWhereInput[] } {
  const userOwnsPersonal = canAccessPersonalLibrary(user)
    ? { personalOwnerUserId: user.userId }
    : null
  const canUseOwnPersonal = userOwnsPersonal && personalLibraryWriteEnabled()
  const publicPersonal: Prisma.ProblemWhereInput = { visibility: 'public' }
  if (userOwnsPersonal && !canUseOwnPersonal) {
    publicPersonal.OR = [{ personalOwnerUserId: null }, { personalOwnerUserId: { not: user.userId } }]
  }
  const publication: Prisma.ProblemWhereInput = {
    OR: [
      { libraryScope: 'platform', status: 'published', visibility: 'public' },
      // 组织题的公开范围止于所属组织，私有题仍由 problemViewWhere 限制到创建者和管理员。
      ...(user.organizationId && requestHasOrganizationCapability(user, 'problem.create')
        ? [{ libraryScope: 'school', organizationId: user.organizationId, status: 'published' }]
        : []),
      {
        libraryScope: 'personal',
        status: 'active',
        OR: [
          publicPersonal,
          ...(canUseOwnPersonal ? [userOwnsPersonal] : []),
        ],
      },
    ],
  }
  const ownershipFilters: Record<string, Prisma.ProblemWhereInput> = {
    platform: { libraryScope: 'platform' },
    organization: { libraryScope: 'school' },
    personal: { libraryScope: 'personal' },
    mine: userOwnsPersonal ? { libraryScope: 'personal', ...userOwnsPersonal } : { id: { in: [] } },
  }
  const selected = typeof ownership === 'string' && Object.prototype.hasOwnProperty.call(ownershipFilters, ownership)
    ? ownershipFilters[ownership] : undefined
  return { AND: [problemViewWhere(user), publication, { transferWriteFence: null }, ...(selected ? [selected] : [])] }
}

// 活动服务已校验组织、角色和活动管理权限，此处只判断能否新增引用。
export function canReferencePersonalProblem(userId: number, problem: Pick<ProblemAccessRecord,
  'libraryScope' | 'status' | 'visibility' | 'organizationId' | 'personalOwnerUserId' | 'targetPendingTransferId' | 'migratedToProblemId' | 'transferWriteFence'>) {
  return problem.libraryScope === 'personal' && problem.status === 'active' && problem.organizationId === null
    && !problem.targetPendingTransferId && !problem.migratedToProblemId && !problem.transferWriteFence
    && (problem.personalOwnerUserId === userId ? personalLibraryWriteEnabled() : problem.visibility === 'public')
}

export function canUseProblem(user: JwtPayload, problem: ProblemAccessRecord, options?: ProblemAccessOptions): boolean {
  if (problem.targetPendingTransferId || problem.migratedToProblemId || problem.transferWriteFence) return false
  if (problem.libraryScope === 'personal') {
    return canAccessPersonalLibrary(user) && canReferencePersonalProblem(user.userId, problem)
  }
  if (problem.status !== 'published') return false
  if (problem.libraryScope === 'platform') {
    if (isPlatformManager(accountRole(user))) return true
    if (problem.visibility === 'public') return true
    return isOrganizationContext(user)
      && requestHasOrganizationCapability(user, 'problem.create')
      && options?.hasPlatformGrant === true
  }
  if (problem.libraryScope !== 'school' && problem.libraryScope !== 'organization') return false
  if (!isOrganizationContext(user) || !requestHasOrganizationCapability(user, 'problem.create') || problem.organizationId !== user.organizationId) {
    return false
  }
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
  return problem.visibility === 'public' || problem.ownerId === user.userId || scope === 'all'
}

export function canModifyProblem(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  // Platform managers operate in the platform workspace, which intentionally
  // has no organizationId. Requiring a school context here made platform
  // drafts, judge configs, files and checkers impossible to edit.
  if (problem.targetPendingTransferId || problem.migratedToProblemId || problem.transferWriteFence) return false
  if (problem.libraryScope === 'personal') return personalProblemOwner(user, problem) && personalLibraryWriteEnabled()
  if (problem.libraryScope !== 'platform' && problem.libraryScope !== 'organization' && problem.libraryScope !== 'school') return false
  if (problem.libraryScope === 'platform') return isPlatformManager(accountRole(user))
  if (!isOrganizationContext(user)) return false
  if (problem.organizationId !== user.organizationId) return false
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
  // 可见范围不改变编辑权限：组织管理员通过 problem.manage=all 管理组织内全部题目，
  // 教师仅管理本人创建的题目。
  const ownsProblem = problem.ownerId === user.userId
  return scope === 'all' || (ownsProblem && (scope === 'own' || requestHasOrganizationCapability(user, 'problem.create')))
}

export function problemPermissions(user: JwtPayload, problem: ProblemAccessRecord, options?: ProblemAccessOptions) {
  const canEdit = canModifyProblem(user, problem)
  const canView = canViewProblem(user, problem, options)
  const canUse = canUseProblem(user, problem, options)
  const canStartTransfer = false
  const canChangeVisibility = problem.libraryScope === 'platform'
    ? canEdit && isPlatformManager(accountRole(user))
    : problem.libraryScope === 'personal'
      ? canEdit && personalProblemOwner(user, problem)
      : canEdit
  return {
    canStartTransfer,
    canCopyWithinPersonalLibrary: canStartTransfer && problem.libraryScope === 'personal' && personalProblemOwner(user, problem),
    canView,
    canUse,
    canEdit,
    canPublish: canEdit,
    canArchive: canEdit,
    canChangeVisibility,
  }
}
