import type { Prisma } from '@prisma/client'
import type { JwtPayload, ProblemLibraryScope } from '@oi-manager/shared'
import { requestHasOrganizationCapability, requestOrganizationCapabilityScope } from '../authorization/capabilities'

export type ProblemAccessAction = 'view' | 'use' | 'edit' | 'publish' | 'archive' | 'copy'

export interface ProblemAccessRecord {
  id: number
  libraryScope: string
  organizationId: number | null
  ownerId: number
  status: string
  visibility: string
}

export const isPlatformManager = (role: string) => role === 'platform_admin' || role === 'super_admin'
const isOrganizationContext = (user: JwtPayload) => Boolean(user.organizationId)
const accountRole = (user: JwtPayload) => user.accountRole

export function problemLibraryKey(scope: ProblemLibraryScope, organizationId?: number | null): string {
  return scope === 'school' ? `organization:${organizationId}` : 'platform'
}

export function canViewProblem(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  if (problem.libraryScope === 'platform') {
    if (isPlatformManager(accountRole(user))) return true
    if (!isOrganizationContext(user)) return problem.status === 'published'
    return requestHasOrganizationCapability(user, 'problem.create') && problem.status === 'published'
  }
  if (!isOrganizationContext(user) || problem.organizationId !== user.organizationId) return false
  if (!requestHasOrganizationCapability(user, 'problem.create')) return false
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
  return scope === 'all' || (scope === 'own' && problem.ownerId === user.userId) || problem.status === 'published'
}

/** 与单项可见性保持同一规则，供数据库在计数和分页前限制范围。 */
export function problemViewWhere(user: JwtPayload): Prisma.ProblemWhereInput {
  const branches: Prisma.ProblemWhereInput[] = []
  if (isPlatformManager(accountRole(user))) branches.push({ libraryScope: 'platform' })
  else if (!isOrganizationContext(user) || requestHasOrganizationCapability(user, 'problem.create')) {
    branches.push({ libraryScope: 'platform', status: 'published' })
  }
  if (isOrganizationContext(user) && requestHasOrganizationCapability(user, 'problem.create')) {
    const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
    branches.push({
      libraryScope: 'school', organizationId: user.organizationId,
      ...(scope === 'all' ? {} : { OR: [
        { status: 'published' }, ...(scope === 'own' ? [{ ownerId: user.userId }] : []),
      ] }),
    })
  }
  // 空 OR 在组合查询中可能被 Prisma 省略；使用不可命中的主键集合闭合权限。
  return branches.length ? { OR: branches } : { id: { in: [] } }
}

export function canUseProblem(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  if (problem.status !== 'published') return false
  if (problem.libraryScope === 'platform') return true
  return isOrganizationContext(user) && requestHasOrganizationCapability(user, 'problem.create') && problem.organizationId === user.organizationId
}

export function canModifyProblem(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  // Platform managers operate in the platform workspace, which intentionally
  // has no organizationId. Requiring a school context here made platform
  // drafts, judge configs, files and checkers impossible to edit.
  if (problem.libraryScope === 'platform') return isPlatformManager(accountRole(user))
  if (!isOrganizationContext(user)) return false
  if (problem.organizationId !== user.organizationId) return false
  const scope = requestOrganizationCapabilityScope(user, 'problem.manage')
  return scope === 'all' || (scope === 'own' && problem.ownerId === user.userId)
}

export function canCopyProblemToSchool(user: JwtPayload, problem: ProblemAccessRecord): boolean {
  return isOrganizationContext(user) && requestHasOrganizationCapability(user, 'problem.create') && problem.libraryScope === 'platform' && problem.status === 'published'
}

export function problemPermissions(user: JwtPayload, problem: ProblemAccessRecord) {
  const canEdit = canModifyProblem(user, problem)
  return { canView: canViewProblem(user, problem), canUse: canUseProblem(user, problem), canEdit, canPublish: canEdit, canArchive: canEdit, canCopyToSchool: canCopyProblemToSchool(user, problem) }
}
