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

export function personalProblemOwner(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  return problem.libraryScope === 'personal' && !isOrganizationContext(user)
    && problem.organizationId === null && problem.personalOwnerUserId === user.userId
}

export function listProblemLibraries(user: JwtPayload, hasPersonalAssets = false) {
  const items: Array<{scope: ProblemLibraryScope; organizationId: number | null; canCreate: boolean}> = []
  if (!isOrganizationContext(user) && (personalLibraryWriteEnabled() || hasPersonalAssets)) {
    items.push({ scope: 'personal', organizationId: null, canCreate: personalLibraryWriteEnabled() })
  }
  if (user.organizationId && requestHasOrganizationCapability(user, 'problem.create')) {
    items.push({ scope: 'organization', organizationId: user.organizationId, canCreate: true })
  }
  if (!isOrganizationContext(user) || requestHasOrganizationCapability(user, 'problem.create') || isPlatformManager(user.accountRole)) {
    items.push({ scope: 'platform', organizationId: null, canCreate: isPlatformManager(user.accountRole) && !isOrganizationContext(user) })
  }
  return { transfersEnabled: process.env.OI_PROBLEM_TRANSFERS_ENABLED === '1', items }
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
    // 个人题开启链接公开且已启用练习时，允许其他个人空间登录用户凭链接查看与练习（不进入公开题库列表）。
    return !isOrganizationContext(user) && problem.status === 'active' && problem.visibility === 'public'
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
  // 组织私密题（private）：仅创建者本人可见，连组织管理员默认也不可见。
  if (problem.visibility !== 'public') {
    return problem.ownerId === user.userId
  }
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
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
  if (!isOrganizationContext(user)) branches.push({ libraryScope: 'personal', personalOwnerUserId: user.userId, organizationId: null })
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
      OR: [
        { ownerId: user.userId },
        ...(scope === 'all'
          ? [{ visibility: 'public' }]
          : [{ visibility: 'public', status: 'published' }]),
      ],
    })
  }
  // 空 OR 在组合查询中可能被 Prisma 省略；使用不可命中的主键集合闭合权限。
  return branches.length ? { targetPendingTransferId: null, migratedToProblemId: null, OR: branches } : { id: { in: [] } }
}

export function canUseProblem(user: JwtPayload, problem: ProblemAccessRecord, options?: ProblemAccessOptions): boolean {
  if (problem.targetPendingTransferId || problem.migratedToProblemId || problem.transferWriteFence) return false
  if (problem.libraryScope === 'personal') {
    if (problem.status !== 'active') return false
    if (personalProblemOwner(user, problem)) return personalLibraryWriteEnabled()
    return !isOrganizationContext(user) && problem.visibility === 'public'
  }
  if (problem.status !== 'published') return false
  if (problem.libraryScope === 'platform') {
    if (isPlatformManager(accountRole(user))) return true
    if (problem.visibility === 'public') return true
    return isOrganizationContext(user)
      && requestHasOrganizationCapability(user, 'problem.create')
      && options?.hasPlatformGrant === true
  }
  return (problem.libraryScope === 'school' || problem.libraryScope === 'organization')
    && isOrganizationContext(user)
    && requestHasOrganizationCapability(user, 'problem.create')
    && problem.organizationId === user.organizationId
    && (problem.visibility === 'public' || problem.ownerId === user.userId)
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
  // 题目创建者必须能够继续维护自己创建的题目。组织私密题仅创建者本人可维护；
  // 组织内公开题允许组织管理员（problem.manage=all）协同维护。
  const ownsProblem = problem.ownerId === user.userId
  const canOwnerEdit = ownsProblem && (scope === 'own' || requestHasOrganizationCapability(user, 'problem.create'))
  if (problem.visibility !== 'public') return canOwnerEdit
  return scope === 'all' || canOwnerEdit
}

export function problemPermissions(user: JwtPayload, problem: ProblemAccessRecord, options?: ProblemAccessOptions) {
  const canEdit = canModifyProblem(user, problem)
  const canView = canViewProblem(user, problem, options)
  const canUse = canUseProblem(user, problem, options)
  const canStartTransfer = process.env.OI_PROBLEM_TRANSFERS_ENABLED === '1' && (canEdit || (problem.libraryScope === 'platform' && problem.status === 'published' && canView))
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
