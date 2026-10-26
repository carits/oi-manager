import { AssignmentError } from './assignment.error'
import { prisma } from '../../prisma'
import { hasOrganizationCapability, hasTeamCapability } from '../authorization/capabilities'

export interface AssignmentPolicyResource {
  organizationId: number
  teamId: number | null
  creatorUserId: number
}

/** Domain policy for managing an assignment. Team administrators are allowed;
 * otherwise organization capability rules apply, preserving the legacy
 * teacher-owns-resource/principal-manages-all semantics. */
export async function canManageAssignmentResource(userId: number, resource: AssignmentPolicyResource) {
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { status: true } })
  if (!account || account.status !== 'active') return false
  if (resource.teamId && await hasTeamCapability(userId, resource.teamId, 'assignment.manage')) return true
  return hasOrganizationCapability(userId, resource.organizationId, 'assignment.manage', {
    resourceCreatedByUserId: resource.creatorUserId,
  })
}

/** 已发布状态不代表已到公开时间；名单成员不能绕过延迟发布。 */
export function isAssignmentVisibleToRecipient(assignment: { status: string; publishAt: Date | null }, now = new Date()) {
  return assignment.status !== 'DRAFT' && assignment.status !== 'CANCELLED'
    && (!assignment.publishAt || assignment.publishAt <= now)
}

/** 只为轻量查询取得鉴权事实，不加载题目正文和整班名单。 */
export async function requireAssignmentReadScope(userId: number, assignmentId: number) {
  const assignment = await loadAssignmentPermissionResource(assignmentId)
  const manager = await canManageAssignmentResource(userId, {
    organizationId: assignment.organizationId, teamId: assignment.teamId,
    creatorUserId: assignment.CreatorMembership.userId,
  })
  if (!manager) {
    const recipient = await prisma.assignmentRecipient.findUnique({
      where: { assignmentId_userId: { assignmentId, userId } }, select: { status: true },
    })
    if (!recipient || recipient.status === 'REMOVED' || !isAssignmentVisibleToRecipient(assignment)) {
      throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
    }
  }
  return { assignment, manager }
}

async function loadAssignmentPermissionResource(assignmentId: number) {
  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    select: { organizationId: true, teamId: true, status: true, publishAt: true, eventSeq: true,
      CreatorMembership: { select: { userId: true } } },
  })
  if (!assignment) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', '作业不存在')
  return assignment
}

/** 管理查询保留原来的 403 边界，但不为拒绝请求读取整班资料。 */
export async function requireAssignmentManagementScope(userId: number, assignmentId: number) {
  const assignment = await loadAssignmentPermissionResource(assignmentId)
  if (!await canManageAssignmentResource(userId, {
    organizationId: assignment.organizationId, teamId: assignment.teamId,
    creatorUserId: assignment.CreatorMembership.userId,
  })) throw new AssignmentError(403, 'ASSIGNMENT_FORBIDDEN', '无权管理该作业')
  return assignment
}
