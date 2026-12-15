import type { Prisma } from '@prisma/client'

/** 首页待分配人数与学生列表共用同一成员范围。协作教练不能代替主教练。 */
export function studentMembershipFilter(
  organizationId: number,
  status?: 'active' | 'disabled' | 'archived',
  coach?: 'unassigned',
): Prisma.OrganizationMembershipWhereInput {
  return {
    organizationId,
    status: status || { in: ['active', 'disabled'] },
    ...(coach === 'unassigned' ? {
      memberRole: 'student',
      LearnerCoachAssignmentsAsLearner: { none: { status: 'active', assignmentType: 'primary' } },
    } : {}),
  }
}
