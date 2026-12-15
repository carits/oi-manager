import type { PersonalLearningTask } from '@oi-manager/contracts'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { resolveOrganizationAuthorizationsForUser } from '../../authorization/capabilities'

const LIMIT = 100

/** 仅聚合本人业务事实；跳转后仍由原作业或训练服务重新鉴权。 */
export async function getMyLearningTasks(userId: number, organizationId?: number) {
  const now = new Date()
  const authorizations = await resolveOrganizationAuthorizationsForUser(userId)
  const scopedAuthorizations = organizationId === undefined
    ? authorizations
    : authorizations.filter(item => item.organizationId === organizationId)
  const organizationIds = scopedAuthorizations.map(item => item.organizationId)
  const membershipIds = scopedAuthorizations.map(item => item.membershipId)
  const recipientWhere: Prisma.AssignmentRecipientWhereInput = {
    userId, membershipId: { in: membershipIds }, status: { notIn: ['REMOVED', 'EXEMPT'] },
  }
  const visibleAssignment: Prisma.AssignmentWhereInput = {
    organizationId: { in: organizationIds },
    status: { not: 'CANCELLED' },
    OR: [{ publishAt: null }, { publishAt: { lte: now } }],
  }
  const [recipients, corrections, participants] = await Promise.all([
    prisma.assignmentRecipient.findMany({
      where: { ...recipientWhere, status: { in: ['ASSIGNED', 'ACTIVE'] }, closeAtEffective: { gte: now },
        Assignment: { ...visibleAssignment, status: { in: ['SCHEDULED', 'OPEN', 'OVERDUE'] } } },
      orderBy: [{ dueAtEffective: 'asc' }, { id: 'asc' }], take: LIMIT + 1,
      select: { id: true, dueAtEffective: true, Membership: { select: { organizationId: true } },
        Assignment: { select: { id: true, title: true, organizationId: true, status: true, openAt: true,
          Organization: { select: { name: true } },
          Problems: { orderBy: { orderIndex: 'asc' }, select: { id: true, category: true } } } },
        Progress: { select: { assignmentProblemId: true, learningStatus: true } } },
    }),
    prisma.assignmentCorrection.findMany({
      where: { status: { in: ['NEEDS_CORRECTION', 'CORRECTING'] },
        OR: [{ dueAt: null }, { dueAt: { gte: now } }],
        Recipient: recipientWhere,
        // A released/closed assignment can still have an active correction.
        // Keep it reachable until the correction is completed or expires;
        // only cancelled assignments are ineligible for follow-up.
        Assignment: { ...visibleAssignment, status: { not: 'CANCELLED' } } },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: LIMIT + 1,
      select: { id: true, recipientId: true, assignmentProblemId: true, dueAt: true, createdAt: true,
        Recipient: { select: { Membership: { select: { organizationId: true } } } },
        AssignmentProblem: { select: { assignmentId: true } },
        Assignment: { select: { id: true, title: true, organizationId: true, Organization: { select: { name: true } } } } },
    }),
    prisma.trainingSessionParticipant.findMany({
      where: { userId, status: 'active', accessRevokedAt: null, User: { status: 'active' },
        Session: organizationId === undefined
          ? { OR: [{ organizationId: null }, { organizationId: { in: organizationIds } }] }
          : { organizationId: { in: organizationIds } },
        RoundMembers: { some: { status: 'confirmed', Group: { status: 'active' },
          Round: { lifecycle: { in: ['RUNNING', 'PAUSED'] }, CurrentForSession: { isNot: null } } } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: LIMIT + 1,
      select: { id: true, currentSessionProblemId: true,
        Session: { select: { id: true, title: true, organizationId: true, Organization: { select: { name: true } } } },
        RoundMembers: { where: { status: 'confirmed', Group: { status: 'active' },
          Round: { lifecycle: { in: ['RUNNING', 'PAUSED'] }, CurrentForSession: { isNot: null } } },
          select: { roundId: true, groupId: true, Round: { select: { sessionId: true, lifecycle: true, startedAt: true } },
            Group: { select: { Assignments: { where: { active: true }, orderBy: { orderIndex: 'asc' },
              select: { sessionProblemId: true } } } } } } },
    }),
  ])
  const items: PersonalLearningTask[] = []
  const correctionRecipients = new Set(corrections.map(item => item.recipientId))
  for (const recipient of recipients) {
    const assignment = recipient.Assignment
    if (recipient.Membership.organizationId !== assignment.organizationId) continue
    const completed = new Set(recipient.Progress.filter(item => ['COMPLETED', 'EXEMPT'].includes(item.learningStatus)).map(item => item.assignmentProblemId))
    const requiredProblems = assignment.Problems.filter(item => item.category === 'REQUIRED')
    const hasCorrection = correctionRecipients.has(recipient.id)
    if (hasCorrection || (requiredProblems.length > 0 && requiredProblems.every(item => completed.has(item.id)))) continue
    const next = requiredProblems.find(item => !completed.has(item.id))
    items.push({ id: 'assignment:' + assignment.id, kind: 'assignment', resourceId: assignment.id,
      title: assignment.title, organizationId: assignment.organizationId, organizationName: assignment.Organization.name,
      status: assignment.status as 'SCHEDULED' | 'OPEN' | 'OVERDUE', problemId: next?.id ?? null,
      problemCount: assignment.Problems.length, actionAt: assignment.openAt.toISOString(), dueAt: recipient.dueAtEffective.toISOString() })
  }
  for (const correction of corrections) {
    const assignment = correction.Assignment
    if (correction.Recipient.Membership.organizationId !== assignment.organizationId
      || correction.AssignmentProblem.assignmentId !== assignment.id) continue
    items.push({ id: 'correction:' + correction.id, kind: 'correction', resourceId: assignment.id,
      title: assignment.title, organizationId: assignment.organizationId, organizationName: assignment.Organization.name,
      status: 'REVIEWING', problemId: correction.assignmentProblemId, problemCount: 1,
      actionAt: correction.createdAt.toISOString(), dueAt: correction.dueAt?.toISOString() ?? null })
  }
  for (const participant of participants) {
    const member = participant.RoundMembers.find(item => item.Round.sessionId === participant.Session.id)
    if (!member) continue
    const problems = member.Group.Assignments
    const next = problems.find(item => item.sessionProblemId === participant.currentSessionProblemId) || problems[0]
    const session = participant.Session
    items.push({ id: 'training:' + session.id, kind: 'training', resourceId: session.id,
      title: session.title, organizationId: session.organizationId, organizationName: session.Organization?.name ?? null,
      status: member.Round.lifecycle as 'RUNNING' | 'PAUSED', stageId: member.roundId, groupId: member.groupId,
      problemId: next?.sessionProblemId ?? null, problemCount: problems.length,
      actionAt: member.Round.startedAt?.toISOString() ?? null, dueAt: null })
  }
  const priority = (item: PersonalLearningTask) => item.kind === 'correction' ? 0 : item.kind === 'training' ? 1 : 2
  items.sort((a, b) => priority(a) - priority(b) || (a.dueAt ?? '').localeCompare(b.dueAt ?? '') || a.id.localeCompare(b.id))
  return { items: items.slice(0, LIMIT), hasMore: items.length > LIMIT || [recipients, corrections, participants].some(rows => rows.length > LIMIT), checkedAt: now.toISOString() }
}
