import { prisma } from '../../../prisma'
import { canManageAssignmentResource } from '../../assignment/assignment.policy'
import { canManageSession } from '../../training-engine/training-engine.service'

const candidateLimit = 40
const displayLimit = 5

/** 档案可见不等于教学资源可见；只投影近期、逐项鉴权后的行动，不返回成绩。 */
export async function getLearnerTeachingActivities(viewerUserId: number, organizationId: number, learnerUserId: number) {
  const [recipients, participants] = await Promise.all([
    prisma.assignmentRecipient.findMany({
      where: {
        userId: learnerUserId, status: { not: 'REMOVED' },
        Assignment: { organizationId, status: { in: ['SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED'] } },
      },
      orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }], take: candidateLimit,
      select: {
        status: true, dueAtEffective: true,
        Assignment: { select: { id: true, title: true, status: true, organizationId: true, teamId: true, CreatorMembership: { select: { userId: true } } } },
      },
    }),
    prisma.trainingSessionParticipant.findMany({
      where: { userId: learnerUserId, status: 'active', accessRevokedAt: null, Session: { organizationId } },
      orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }], take: candidateLimit,
      select: {
        Session: { select: {
          id: true, title: true, organizationId: true, teamId: true, createdBy: true,
          Rounds: {
            where: { Members: { some: { status: 'confirmed', Participant: { userId: learnerUserId } } } },
            orderBy: { orderIndex: 'desc' }, take: 1,
            select: {
              id: true, name: true, lifecycle: true,
              Members: {
                where: { status: 'confirmed', Participant: { userId: learnerUserId } }, take: 1,
                select: { groupId: true },
              },
            },
          },
        } },
      },
    }),
  ])

  const assignments: Array<{ id: number; title: string; status: string; learnerStatus: string; dueAt: string }> = []
  for (const recipient of recipients) {
    const resource = recipient.Assignment
    if (resource.organizationId !== organizationId) continue
    if (!await canManageAssignmentResource(viewerUserId, {
      organizationId: resource.organizationId, teamId: resource.teamId, creatorUserId: resource.CreatorMembership.userId,
    })) continue
    assignments.push({
      id: resource.id, title: resource.title, status: resource.status,
      learnerStatus: recipient.status, dueAt: recipient.dueAtEffective.toISOString(),
    })
    if (assignments.length === displayLimit) break
  }

  const trainings: Array<{ id: number; title: string; stageId: number; stageName: string; stageStatus: string; groupId: number }> = []
  for (const participant of participants) {
    const resource = participant.Session
    const stage = resource.Rounds[0]
    const member = stage?.Members[0]
    if (resource.organizationId !== organizationId || !stage || !member) continue
    if (!await canManageSession(viewerUserId, resource)) continue
    trainings.push({
      id: resource.id, title: resource.title, stageId: stage.id, stageName: stage.name,
      stageStatus: stage.lifecycle, groupId: member.groupId,
    })
    if (trainings.length === displayLimit) break
  }
  // 有界近期窗口不是总数；不从截断数据推算参与量或完成量。
  return { assignments, trainings }
}
