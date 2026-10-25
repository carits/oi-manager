import type { Prisma } from '@prisma/client'
import { AccountRoleSchema } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'
import { resolveOrganizationAuthorization, organizationRoleFromRoleKeys } from '../authorization/capabilities'
import { ProblemContributorAccessError, resolveProblemContributorAccess, isProblemContributorPresetAllowed, type ProblemContributorCapability } from './problem-contributor-access'
import { canViewProblem, type ProblemAccessRecord } from './problem.authorization'

export type ContributorExecutionAuthority = { grantId?: number; grantRevision?: number; organizationId?: number }
export function contributorExecutionAuthority(context: Awaited<ReturnType<typeof resolveProblemContributorAccess>>, user: JwtPayload): ContributorExecutionAuthority {
  return { ...(context.grant ? { grantId: context.grant.id, grantRevision: context.grant.revision } : {}),
    ...(user.organizationId ? { organizationId: user.organizationId } : {}) }
}

async function currentExecutionUser(db: Prisma.TransactionClient, userId: number, organizationId?: number): Promise<JwtPayload | null> {
  const account = await db.user.findUnique({ where: { id: userId }, select: { role: true, status: true, username: true } })
  const role = AccountRoleSchema.safeParse(account?.role)
  if (!account || account.status !== 'active' || !role.success) return null
  const user: JwtPayload = { userId, username: account.username, accountRole: role.data }
  if (organizationId) {
    const organization = await resolveOrganizationAuthorization(userId, organizationId, db)
    if (!organization) return null
    user.organizationId = organizationId
    user.organizationCapabilities = [...organization.capabilities]
    user.organizationRole = organizationRoleFromRoleKeys(organization.roleKeys) ?? undefined
  }
  return user
}

/** 反例沿用创建时的已发布题访问规则，不以草稿贡献授权替代提交权限。 */
export async function canExecuteHackJob(db: Prisma.TransactionClient, userId: number, problem: ProblemAccessRecord): Promise<boolean> {
  if (problem.status !== 'published') return false
  const user = await currentExecutionUser(db, userId, problem.libraryScope === 'school' ? problem.organizationId ?? undefined : undefined)
  return user !== null && canViewProblem(user, problem)
}

/** 后台只使用当前账号及组织授权；队列中的旧角色和已撤销授权不能成为执行凭据。 */
export async function canExecuteContributorJob(db: Prisma.TransactionClient, userId: number, problemId: number,
  capability: ProblemContributorCapability, stored: unknown): Promise<boolean> {
  const authority = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as ContributorExecutionAuthority : {}
  const user = await currentExecutionUser(db, userId, authority.organizationId)
  if (!user) return false
  try {
    const current = await resolveProblemContributorAccess(user, String(problemId), db)
    if (authority.grantId && (!current.grant || current.grant.id !== authority.grantId || current.grant.revision !== authority.grantRevision)) return false
    if (current.manager) return true
    if (current.grant && isProblemContributorPresetAllowed(current.grant.preset, capability)) return true
    if (capability === 'problem.view.contributor') return true
    return capability === 'data.submit' && current.problem.status === 'published' && current.problem.dataContributionEnabled
  } catch (error) {
    if (error instanceof ProblemContributorAccessError) return false
    throw error
  }
}
