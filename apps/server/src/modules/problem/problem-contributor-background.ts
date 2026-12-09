import type { Prisma } from '@prisma/client'
import { AccountRoleSchema } from '@oi-manager/contracts'
import type { JwtPayload } from '@oi-manager/shared'
import { resolveOrganizationAuthorization, organizationRoleFromRoleKeys } from '../authorization/capabilities'
import { ProblemContributorAccessError, resolveProblemContributorAccess, isProblemContributorPresetAllowed, type ProblemContributorCapability } from './problem-contributor-access'
import { canUseProblem, canViewProblem, personalLibraryWriteEnabled, type ProblemAccessRecord } from './problem.authorization'

export type ContributorExecutionAuthority = { grantId?: number; grantRevision?: number; organizationId?: number; transferId?: string }
export function contributorExecutionAuthority(context: Awaited<ReturnType<typeof resolveProblemContributorAccess>>, user: JwtPayload): ContributorExecutionAuthority {
  return { ...(context.grant ? { grantId: context.grant.id, grantRevision: context.grant.revision } : {}),
    ...(context.problem.targetPendingTransferId ? {transferId:context.problem.targetPendingTransferId} : {}),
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
  const user = await currentExecutionUser(db, userId, problem.libraryScope === 'school' ? problem.organizationId ?? undefined : undefined)
  return user !== null && canUseProblem(user, problem) && canViewProblem(user, problem)
}

/** 后台只使用当前账号及组织授权；队列中的旧角色和已撤销授权不能成为执行凭据。 */
export async function canExecuteContributorJob(db: Prisma.TransactionClient, userId: number, problemId: number,
  capability: ProblemContributorCapability, stored: unknown): Promise<boolean> {
  const authority = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as ContributorExecutionAuthority : {}
  const user = await currentExecutionUser(db, userId, authority.organizationId)
  if (!user) return false
  if (authority.transferId) {
    if (capability!=='program.verify') return false
    const target=await db.problem.findUnique({where:{id:problemId},select:{id:true,targetPendingTransferId:true}})
    if (!target || target.targetPendingTransferId!==authority.transferId) return false
    const {canManageTransferAssets}=await import('./problem-transfer-candidate')
    return canManageTransferAssets(user,target,db)
  }
  try {
    const current = await resolveProblemContributorAccess(user, String(problemId), db)
    if (current.problem.transferWriteFence || (current.problem.libraryScope === 'personal' && !personalLibraryWriteEnabled())) return false
    if (authority.grantId && (!current.grant || current.grant.id !== authority.grantId || current.grant.revision !== authority.grantRevision)) return false
    if (current.manager) return true
    if (current.grant && isProblemContributorPresetAllowed(current.grant.preset, capability)) return true
    if (capability === 'problem.view.contributor') return true
    const advancedContributionEnabled = Boolean(current.problem.dataContributionEnabled || current.problem.ProblemHackConfig?.enabled)
    return capability === 'data.submit' && current.problem.status === 'published' && advancedContributionEnabled
  } catch (error) {
    if (error instanceof ProblemContributorAccessError) return false
    throw error
  }
}
