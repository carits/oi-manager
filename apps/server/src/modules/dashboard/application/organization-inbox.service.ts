import type { AssignmentStatus, Prisma } from '@prisma/client'
import { prisma } from '../../../prisma'
import { studentMembershipFilter } from '../../organization/application/student-membership-filter'
import type { OrganizationActor } from '../../organization/application/organization-member.service'

const organizationPath = (organizationId: string, path: string) => '/org/' + organizationId + '/' + path

const ORGANIZATION_INBOX_ASSIGNMENT_STATUSES: AssignmentStatus[] = ['SCHEDULED', 'OPEN', 'OVERDUE', 'REVIEWING']

export async function getOrganizationInbox(actor: OrganizationActor) {
  const organizationId = Number(actor.organizationId)
  const canManageTeachers = actor.capabilities.has('membership.manage.teachers')
  const manageOrganization = canManageTeachers || actor.capabilities.has('organization.settings')
  const manageStudents = actor.capabilities.has('membership.manage.students')
  const userId = Number(actor.userId)
  const teamWhere: Prisma.TeamWhereInput = { organizationId, scope: 'campus', ...(!manageOrganization ? { TeamMember: { some: {
    userId, status: 'active', ...(manageStudents ? { role: { in: ['owner', 'admin'] } } : {}),
  } } } : {}) }
  const managedTeams = await prisma.team.findMany({ where: teamWhere, select: { id: true } })
  const teamIds = managedTeams.map(team => team.id)
  const assignmentWhere: Prisma.AssignmentWhereInput = { organizationId, status: { in: ORGANIZATION_INBOX_ASSIGNMENT_STATUSES },
    ...(!manageOrganization ? manageStudents
      ? { OR: [{ createdByMembershipId: Number(actor.organizationMembershipId) }, { teamId: { in: teamIds } }] }
      : { Recipients: { some: { userId } } } : {}),
  }
  const trainingWhere: Prisma.TrainingSessionWhereInput = { organizationId,
    ...(!manageOrganization ? manageStudents
      ? { OR: [{ createdBy: actor.userId }, { teamId: { in: teamIds } }] }
      : { Participants: { some: { userId, status: 'active' } } } : {}),
  }
  const contestWhere: Prisma.ContestWhereInput = { organizationId, status: { in: ['upcoming', 'running'] },
    ...(!manageOrganization ? manageStudents
      ? { OR: [{ createdBy: actor.userId }, { teamId: { in: teamIds } }] }
      : { ContestParticipant: { some: { userId: actor.userId, accessStatus: 'active' } } } : {}),
  }
  const pendingJoinWhere = { organizationId, status: 'pending' as const, ...(canManageTeachers ? {} : { requestedRole: 'student' as const }) }
  const pendingInvitationWhere = { organizationId, status: 'pending' as const, ...(canManageTeachers ? {} : { memberRole: 'student' as const, invitedByMembershipId: Number(actor.organizationMembershipId) }) }
  const [pendingJoinCount, unassignedLearnerCount, pendingTeamRequestCount, pendingInvitationCount, teamCount, teamMemberCount, assignmentCount, trainingCount, contestCount, teams, assignments, trainings, contests] = await Promise.all([
    manageOrganization ? prisma.organizationJoinApplication.count({ where: pendingJoinWhere }) : Promise.resolve(0),
    manageOrganization && actor.capabilities.has('membership.view.students') ? prisma.organizationStudentProfile.count({
      where: { Membership: studentMembershipFilter(organizationId, 'active', 'unassigned') },
    }) : Promise.resolve(0),
    manageStudents ? prisma.teamJoinRequest.count({ where: { status: 'pending', Team: teamWhere } }) : Promise.resolve(0),
    manageStudents ? prisma.organizationInvitation.count({ where: pendingInvitationWhere }) : Promise.resolve(0),
    prisma.team.count({ where: teamWhere }),
    prisma.teamMember.count({ where: { status: 'active', Team: teamWhere } }),
    prisma.assignment.count({ where: assignmentWhere }),
    prisma.trainingSession.count({ where: trainingWhere }),
    prisma.contest.count({ where: contestWhere }),
    prisma.team.findMany({
      where: teamWhere,
      orderBy: { updatedAt: 'desc' },
      take: 6,
      select: { id: true, name: true, description: true, _count: { select: { TeamMember: { where: { status: 'active' } } } } },
    }),
    prisma.assignment.findMany({
      where: assignmentWhere,
      orderBy: [{ dueAt: 'asc' }, { updatedAt: 'desc' }],
      take: 8,
      select: { id: true, title: true, status: true, dueAt: true },
    }),
    prisma.trainingSession.findMany({
      where: trainingWhere,
      orderBy: { updatedAt: 'desc' },
      take: 8,
      select: { id: true, title: true, currentRoundId: true },
    }),
    prisma.contest.findMany({
      where: contestWhere,
      orderBy: [{ startAt: 'asc' }, { contestDate: 'asc' }],
      take: 8,
      select: { id: true, title: true, status: true, startAt: true, endAt: true, contestDate: true },
    }),
  ])

  const trainingIds = trainings.map(item => item.id)
  const [trainingRounds, trainingProblemCounts] = await Promise.all([
    trainingIds.length ? prisma.trainingSessionRound.findMany({ where: { sessionId: { in: trainingIds }, id: { in: trainings.map(item => item.currentRoundId).filter((id): id is number => id !== null) } }, select: { id: true, lifecycle: true } }) : Promise.resolve([]),
    trainingIds.length ? prisma.trainingSessionProblem.groupBy({ by: ['sessionId'], where: { sessionId: { in: trainingIds } }, _count: { _all: true } }) : Promise.resolve([]),
  ])
  const currentRoundById = new Map(trainingRounds.map(item => [item.id, String(item.lifecycle)]))
  const problemCountBySession = new Map(trainingProblemCounts.map(item => [item.sessionId, item._count._all]))
  const tasks: Array<{ id: string; kind: 'join_application' | 'unassigned_learner' | 'assignment' | 'training' | 'contest'; title: string; href: string; status: string; actionLabel: string; detail: string; dueAt: string | null }> = []
  if (pendingJoinCount > 0) tasks.push({
    id: 'join-applications', kind: 'join_application', title: pendingJoinCount + ' 条加入申请',
    href: organizationPath(actor.organizationId, 'management?tab=applications'), status: 'pending',
    actionLabel: '审核加入申请', detail: '核实身份并确认成员关系', dueAt: null,
  })
  if (unassignedLearnerCount > 0) tasks.push({
    id: 'unassigned-learners', kind: 'unassigned_learner', title: unassignedLearnerCount + ' 名学员待分配',
    href: organizationPath(actor.organizationId, 'management?tab=students&coach=unassigned&status=active'), status: 'pending',
    actionLabel: '分配教练', detail: '为在读学员指定主教练', dueAt: null,
  })
  for (const item of assignments) tasks.push({
    id: 'assignment-' + item.id, kind: 'assignment', title: item.title,
    href: organizationPath(actor.organizationId, 'homeworks/' + item.id), status: String(item.status),
    actionLabel: item.status === 'SCHEDULED' ? '待开放' : item.status === 'REVIEWING' ? '待批改' : item.status === 'OVERDUE' ? '已截止' : '进行中',
    detail: '截止 ' + item.dueAt.toLocaleString('zh-CN'), dueAt: item.dueAt.toISOString(),
  })
  for (const item of trainings) {
    const status = item.currentRoundId ? currentRoundById.get(item.currentRoundId) || 'PENDING' : 'IDLE'
    tasks.push({
      id: 'training-' + item.id, kind: 'training', title: item.title,
      href: organizationPath(actor.organizationId, 'training-sessions/' + item.id), status,
      actionLabel: status === 'IDLE' || status === 'PENDING' ? '等待开始阶段' : status === 'ENDED' ? '阶段已结束' : status === 'PAUSED' ? '已暂停' : '训练进行中',
      detail: '训练阶段 · ' + (problemCountBySession.get(item.id) || 0) + ' 道训练题', dueAt: null,
    })
  }
  for (const item of contests) tasks.push({
    id: 'contest-' + item.id, kind: 'contest', title: item.title,
    href: organizationPath(actor.organizationId, 'contests/' + item.id), status: String(item.status),
    actionLabel: item.status === 'running' ? '比赛进行中' : '比赛待开始',
    detail: (item.startAt || item.contestDate).toLocaleString('zh-CN'), dueAt: item.endAt?.toISOString() || null,
  })
  return {
    pendingJoinCount, unassignedLearnerCount, pendingTeamRequestCount, pendingInvitationCount,
    teamCount, teamMemberCount, assignmentCount, trainingCount, contestCount,
    taskHasMore: assignments.length < assignmentCount || trainings.length < trainingCount || contests.length < contestCount,
    teamHasMore: teams.length < teamCount,
    teams: teams.map(item => ({ id: String(item.id), name: item.name, description: item.description, memberCount: item._count.TeamMember })),
    tasks,
  }
}
