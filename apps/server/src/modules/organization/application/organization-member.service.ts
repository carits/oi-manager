import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { calculateGrade, getAllGrades } from '@oi-manager/shared/utils/grade'
import { paginatedResponse } from '../../../lib/pagination'
import { prisma } from '../../../prisma'
import { listContestsForDashboard } from '../../contest/contest-query.facade'
import { createContestTx } from '../../contest/contest-command.service'
import { materializeContestParticipantIntents, notifyContestInvitees, validateContestParticipantIntents, type ContestParticipantIntent } from '../../contest/application/contest-roster.service'
import { syncOrganizationMembershipBaseRole } from '../../authorization/membership-role-assignment'
import { normalizeSchoolName } from './school-creation.service'
import { studentMembershipFilter } from './student-membership-filter'
import { getLearnerTeachingActivities } from './learner-teaching-query'
import { isOrganizationV3Enabled } from './organization-rollout'
import type { OrganizationCapability } from '../../authorization/capabilities'
import type { Prisma } from '@prisma/client'

export class OrganizationMemberError extends Error {
  constructor(public readonly statusCode: number, message: string, public readonly code?: string) {
    super(message)
    this.name = 'OrganizationMemberError'
  }
}

export interface OrganizationActor {
  organizationId: string
  userId: string
  organizationMembershipId: string
  capabilities: ReadonlySet<OrganizationCapability>
}

function canManageAllStudents(actor: OrganizationActor) {
  return actor.capabilities.has('membership.manage.teachers') || actor.capabilities.has('organization.settings')
}

function notFound(message: string): never { throw new OrganizationMemberError(404, message) }
function numericId(value: string, label: string) {
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) badRequest(label + '标识无效')
  return parsed
}
function badRequest(message: string): never { throw new OrganizationMemberError(400, message) }
function forbidden(message: string): never { throw new OrganizationMemberError(403, message) }

function normalizeEducationSystemDetail(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const detail = value as Record<string, unknown>
  return {
    primaryYears: typeof detail.primaryYears === 'number' ? detail.primaryYears : undefined,
    middleYears: typeof detail.middleYears === 'number' ? detail.middleYears : undefined,
    highYears: typeof detail.highYears === 'number' ? detail.highYears : undefined,
  }
}

function maskContact(value: string | null) {
  if (!value) return null
  return value.length > 7 ? `${value.slice(0, 3)} **** ${value.slice(-4)}` : '已隐藏'
}

function maskEmail(value: string | null) {
  if (!value) return null
  const [name, domain] = value.split('@')
  return domain ? `${name.slice(0, 2) || '*'}***@${domain}` : '已隐藏'
}

function activityStatus(startTime: Date, endTime: Date) {
  const now = Date.now()
  if (now < startTime.getTime()) return 'upcoming'
  if (now <= endTime.getTime()) return 'ongoing'
  return 'finished'
}

async function schoolFor(organizationId: string) {
  return prisma.school.findUnique({ where: { id: numericId(organizationId, '组织') } })
}

async function organizationProfileFor(organizationId: string) {
  return prisma.organization.findUnique({
    where: { id: numericId(organizationId, '组织') },
    include: { InstitutionProfile: true, CoachStudioProfile: true },
  })
}

export async function getCampus(actor: OrganizationActor) {
  const organizationId = numericId(actor.organizationId, '组织')
  const school = await schoolFor(actor.organizationId)
  const organization = await organizationProfileFor(actor.organizationId)
  if (!organization) notFound('未找到组织资料')
  if (!isOrganizationV3Enabled(organization.type, organization.id)) notFound('未找到组织资料')
  const canViewContact = actor.capabilities.has('organization.settings')
  const principal = school?.currentPrincipalMembershipId
    ? await prisma.organizationTeacherProfile.findUnique({
        where: { membershipId: school.currentPrincipalMembershipId },
        select: { name: true, title: true },
      })
    : await prisma.organizationMembership.findFirst({
        where: { organizationId, memberRole: 'organization_admin', status: 'active' },
        orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
        include: { TeacherProfile: { select: { name: true, title: true } } },
      }).then(item => item?.TeacherProfile || null)
  if (school) {
    return {
      id: organization.id,
      organizationType: 'school' as const,
      name: school.name,
      shortName: school.shortName,
      description: school.description,
      announcement: organization.announcement,
      region: school.region,
      contactPerson: school.contactPerson,
      contactPhone: canViewContact ? school.contactPhone : maskContact(school.contactPhone),
      contactEmail: canViewContact ? school.contactEmail : maskEmail(school.contactEmail),
      contactMasked: !canViewContact,
      status: school.status,
      joinPolicy: organization.joinPolicy || 'invite_only',
      owner: principal,
      profile: {
        type: 'school' as const,
        schoolType: school.schoolType,
        schoolNature: school.schoolNature,
        educationSystem: school.educationSystem,
        educationSystemDetail: normalizeEducationSystemDetail(school.educationSystemDetail) || null,
      },
    }
  }
  const profile = organization.type === 'training_institution' ? organization.InstitutionProfile : organization.CoachStudioProfile
  return {
    id: organization.id,
    organizationType: organization.type as 'training_institution' | 'coach_studio',
    name: organization.name,
    shortName: profile?.shortName || null,
    description: organization.description,
    announcement: organization.announcement,
    region: profile && 'region' in profile ? profile.region : null,
    contactPerson: profile?.contactPerson || null,
    contactPhone: canViewContact ? profile?.contactPhone || null : maskContact(profile?.contactPhone || null),
    contactEmail: canViewContact ? profile?.contactEmail || null : maskEmail(profile?.contactEmail || null),
    contactMasked: !canViewContact,
    status: organization.status,
    joinPolicy: organization.joinPolicy || 'invite_only',
    owner: principal,
    profile: organization.type === 'training_institution'
      ? { type: 'training_institution' as const, educationFocus: organization.InstitutionProfile?.educationFocus || null }
      : { type: 'coach_studio' as const, focus: organization.CoachStudioProfile?.focus || null },
  }
}

export async function updateCampus(actor: OrganizationActor, body: any) {
  const organizationId = numericId(actor.organizationId, '组织')
  const school = await schoolFor(actor.organizationId)
  const organization = await organizationProfileFor(actor.organizationId)
  if (!organization) notFound('未找到组织资料')
  if (!isOrganizationV3Enabled(organization.type, organization.id)) notFound('未找到组织资料')
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) badRequest('请填写组织名称')
  const text = (key: string) => body[key] === undefined ? undefined : typeof body[key] === 'string' ? body[key].trim() || null : null
  const educationSystem = ['6-3-3', '5-4-3', '6-3', '5-4', 'custom'].includes(body.educationSystem) ? body.educationSystem : undefined
  await prisma.$transaction(async tx => {
    if (school) {
      const nameKey = normalizeSchoolName(name)
      const duplicate = await tx.school.findFirst({ where: { nameKey, id: { not: school.id }, directoryStatus: { not: 'legacy' } }, select: { id: true } })
      if (duplicate) throw new OrganizationMemberError(409, '已存在同名学校，请使用完整正式名称', 'SCHOOL_NAME_CONFLICT')
      await tx.school.update({ where: { id: school.id }, data: {
        name, nameKey, shortName: text('shortName'), description: text('description'), region: text('region'),
        schoolType: text('schoolType'), schoolNature: text('schoolNature'), contactPerson: text('contactPerson'),
        contactPhone: text('contactPhone'), contactEmail: text('contactEmail'), educationSystem,
        educationSystemDetail: body.educationSystem === 'custom' ? body.educationSystemDetail : educationSystem ? null : undefined,
      } })
    } else {
      const duplicate = await tx.organization.findFirst({ where: { id: { not: organizationId }, name, status: { not: 'archived' } }, select: { id: true } })
      if (duplicate) throw new OrganizationMemberError(409, '已存在同名组织，请使用完整正式名称', 'ORGANIZATION_NAME_CONFLICT')
      await tx.organization.update({ where: { id: organizationId }, data: { name, description: text('description') } })
      if (organization.type === 'training_institution') {
        await tx.organizationInstitutionProfile.update({ where: { organizationId }, data: {
          shortName: text('shortName'), region: text('region'), educationFocus: text('educationFocus'), contactPerson: text('contactPerson'),
          contactPhone: text('contactPhone'), contactEmail: text('contactEmail'),
        } })
      } else if (organization.type === 'coach_studio') {
        await tx.organizationCoachStudioProfile.update({ where: { organizationId }, data: {
          shortName: text('shortName'), focus: text('focus'), contactPerson: text('contactPerson'),
          contactPhone: text('contactPhone'), contactEmail: text('contactEmail'),
        } })
      }
    }
  }, { isolationLevel: 'Serializable' })
}

export async function updateCampusAnnouncement(actor: OrganizationActor, announcement: unknown) {
  const organization = await organizationProfileFor(actor.organizationId)
  if (!organization) notFound('未找到组织资料')
  await prisma.organization.update({
    where: { id: organization.id },
    data: { announcement: typeof announcement === 'string' ? announcement.trim() || null : null },
  })
}

async function memberTeamIds(actor: OrganizationActor) {
  const members = await prisma.teamMember.findMany({
    where: { userId: numericId(actor.userId, '用户'), status: 'active', Team: { organizationId: numericId(actor.organizationId, '组织'), scope: 'campus' } },
    select: { teamId: true },
  })
  return members.map(item => item.teamId)
}

export async function listOrganizationActivities(actor: OrganizationActor, type: 'homework' | 'contest') {
  const teamIds = await memberTeamIds(actor)
  if (type === 'contest') {
    const contests = await listContestsForDashboard({
      userId: numericId(actor.userId, '用户'),
      teamIds,
      resourceScope: 'campus',
      organizationId: numericId(actor.organizationId, '组织'),
    })
    return contests.map(contest => ({
      id: contest.id, title: contest.title, description: contest.description,
      startTime: contest.startTime, endTime: contest.endTime,
      status: activityStatus(contest.startTime, contest.endTime),
      format: contest.format, teamId: contest.teamId,
      problemCount: contest._count.ContestProblem,
      source: contest.teamId ? 'team' : 'school', createdAt: contest.createdAt,
    })).sort((a, b) => b.startTime.getTime() - a.startTime.getTime())
  }
  if (!teamIds.length) return []
  const assignments = await prisma.assignment.findMany({
    where: {
      organizationId: numericId(actor.organizationId, '组织'),
      teamId: { in: teamIds },
      status: { not: 'CANCELLED' },
    },
    orderBy: { openAt: 'desc' },
    select: { id: true, title: true, description: true, openAt: true, dueAt: true, status: true, teamId: true, createdAt: true, _count: { select: { Problems: true } } },
  })
  return assignments.map(assignment => ({
    id: assignment.id, title: assignment.title, description: assignment.description,
    startTime: assignment.openAt, endTime: assignment.dueAt,
    status: assignment.status.toLowerCase(), format: 'assignment', teamId: assignment.teamId,
    problemCount: assignment._count.Problems, createdAt: assignment.createdAt,
  }))
}

export async function createOrganizationContest(actor: OrganizationActor, body: any) {
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const format = ['oi', 'ioi', 'icpc'].includes(body.format) ? body.format : 'ioi'
  const startTime = new Date(body.startTime)
  const endTime = new Date(body.endTime)
  if (!title || Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime()) || endTime <= startTime) {
    badRequest('请填写有效的比赛名称和时间范围')
  }
  const intents = Array.isArray(body.participants)
    ? body.participants.map((item: any) => ({ userId: Number(item.userId), requestedAction: item.requestedAction })) as ContestParticipantIntent[]
    : []
  try {
    await validateContestParticipantIntents(Number(actor.userId), { organizationId: Number(actor.organizationId), teamId: null }, intents, body.sourceTeamIds || [])
  } catch (error: any) {
    throw new OrganizationMemberError(error.statusCode || 422, error.message || '参赛名单无效', error.code)
  }
  const contest = await prisma.$transaction(async tx => {
    const row = await createContestTx(tx, {
      title, description: typeof body.description === 'string' ? body.description.trim() || null : null,
      format, scope: 'campus', teamId: null, organizationId: Number(actor.organizationId), startTime, endTime,
      createdBy: String(actor.userId), problemIdVisible: Boolean(body.problemIdVisible), solutionVisible: Boolean(body.solutionVisible),
      includeAdminInRanking: Boolean(body.includeAdminInRanking), status: activityStatus(startTime, endTime),
    })
    await materializeContestParticipantIntents(tx, {
      contestId: row.id,
      actorUserId: Number(actor.userId),
      organizationId: Number(actor.organizationId),
      contestEndAt: row.endTime,
      intents,
    })
    return row
  })
  await notifyContestInvitees(contest.id)
  return contest
}

export async function listOrganizationStudents(actor: OrganizationActor, query: any, page: number, pageSize: number) {
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  const status = ['active', 'disabled', 'archived'].includes(query.status) ? query.status : undefined
  const requestedTeacher = typeof query.headTeacherMembershipId === 'string' && query.headTeacherMembershipId ? numericId(query.headTeacherMembershipId, '教师') : undefined
  const headTeacherMembershipId = canManageAllStudents(actor) ? requestedTeacher : undefined
  const school = await schoolFor(actor.organizationId)
  const teamId = typeof query.teamId === 'string' && query.teamId ? numericId(query.teamId, '团队') : undefined
  if (teamId) {
    const team = await prisma.team.findFirst({ where: { id: teamId, organizationId: numericId(actor.organizationId, '组织'), scope: 'campus' }, select: { id: true } })
    if (!team) badRequest('筛选团队不存在或不属于当前学校')
  }
  const actorMembershipId = numericId(actor.organizationMembershipId, '成员')
  const profileWhere: Prisma.OrganizationStudentProfileWhereInput = {
    Membership: {
      ...studentMembershipFilter(numericId(actor.organizationId, '组织'), status, query.coach),
      ...(headTeacherMembershipId ? {
        LearnerCoachAssignmentsAsLearner: {
          some: { coachMembershipId: headTeacherMembershipId, status: 'active', assignmentType: 'primary' },
        },
      } : {}),
      ...(q ? { OR: [{ User: { username: { contains: q, mode: 'insensitive' as const } } }, { StudentProfile: { name: { contains: q, mode: 'insensitive' as const } } }] } : {}),
      ...(teamId ? { User: { TeamMember: { some: { teamId, status: 'active', userType: 'student' } } } } : {}),
    },
    ...(status === 'archived' ? { status: 'archived' } : {}),
    ...(!canManageAllStudents(actor) ? {
      OR: [
        { headTeacherMembershipId: actorMembershipId },
        { Membership: { LearnerCoachAssignmentsAsLearner: { some: { coachMembershipId: actorMembershipId, status: 'active' } } } },
      ],
    } : {}),
  }
  const grade = typeof query.grade === 'string' && query.grade ? query.grade : undefined
  const educationDetail = normalizeEducationSystemDetail(school?.educationSystemDetail)
  // 年级是由入学年份、当前学年和组织教育设置确定的派生值。
  // 非学校组织没有学校学制，不按年级筛选，也不伪造学校年级选项。
  const gradeEnrollmentYears = grade && grade !== '未设置' && school
    ? Array.from({ length: Math.max(0, new Date().getFullYear() + 2 - 1900) }, (_, index) => 1900 + index)
      .filter(year => calculateGrade({
        enrollmentYear: year,
        educationSystem: school.educationSystem,
        educationSystemDetail: educationDetail,
        schoolType: school.schoolType,
      }) === grade)
    : null
  const gradeWhere: Prisma.OrganizationStudentProfileWhereInput = grade
    ? grade === '未设置'
      ? { enrollmentYear: null }
      : { enrollmentYear: { in: gradeEnrollmentYears || [] } }
    : {}
  const filteredProfileWhere = { ...profileWhere, ...gradeWhere }
  const [profiles, total] = await Promise.all([prisma.organizationStudentProfile.findMany({
    where: filteredProfileWhere,
    orderBy: [{ enrollmentYear: 'desc' }, { name: 'asc' }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    include: {
      Membership: {
        include: {
          User: { select: { id: true, username: true, avatar: true, status: true } },
          LearnerCoachAssignmentsAsLearner: {
            where: { status: 'active', assignmentType: 'primary' },
            select: { coachMembershipId: true },
            take: 1,
          },
        },
      },
    },
  }), prisma.organizationStudentProfile.count({ where: filteredProfileWhere })])
  const primaryCoachByProfile = new Map(
    profiles.map(item => [item.id, item.Membership.LearnerCoachAssignmentsAsLearner[0]?.coachMembershipId ?? null]),
  )
  const teacherIds = [...new Set([...primaryCoachByProfile.values()].filter((id): id is number => id !== null))]
  const teachers = teacherIds.length ? await prisma.organizationTeacherProfile.findMany({ where: { membershipId: { in: teacherIds } }, select: { membershipId: true, name: true } }) : []
  const names = new Map(teachers.map(item => [item.membershipId, item.name]))
  const rows = profiles.map(profile => {
    const primaryCoachId = primaryCoachByProfile.get(profile.id) ?? null
    return {
      id: profile.id, membershipId: profile.membershipId, userId: profile.Membership.userId, name: profile.name,
      gender: profile.gender, enrollmentYear: profile.enrollmentYear, rating: profile.rating, status: profile.Membership.status,
      profileStatus: profile.status, membershipStatus: profile.Membership.status,
      headTeacherMembershipId: primaryCoachId,
      coachAssignmentVersion: profile.coachAssignmentVersion,
      headTeacher: primaryCoachId ? { id: primaryCoachId, name: names.get(primaryCoachId) || '-' } : null,
      user: profile.Membership.User,
    }
  })
  return {
    ...paginatedResponse(rows, total, page, pageSize),
    filters: { grades: school ? getAllGrades(school.schoolType, school.educationSystem, educationDetail).filter(Boolean) : [] },
  }
}

function canManageCoachAssignments(actor: OrganizationActor) {
  return actor.capabilities.has('membership.manage.teachers') || actor.capabilities.has('organization.settings')
}

function serializeCoachAssignment(assignment: any) {
  return {
    id: assignment.id,
    organizationId: assignment.organizationId,
    learnerMembershipId: assignment.learnerMembershipId,
    coachMembershipId: assignment.coachMembershipId,
    assignmentType: assignment.assignmentType,
    status: assignment.status,
    validFrom: assignment.validFrom,
    validTo: assignment.validTo,
    assignedByMembershipId: assignment.assignedByMembershipId,
    reason: assignment.reason,
    version: assignment.version,
    coach: assignment.CoachMembership?.TeacherProfile ? {
      id: assignment.CoachMembership.TeacherProfile.id,
      name: assignment.CoachMembership.TeacherProfile.name,
      title: assignment.CoachMembership.TeacherProfile.title,
    } : undefined,
    learner: assignment.LearnerMembership?.StudentProfile ? {
      id: assignment.LearnerMembership.StudentProfile.id,
      name: assignment.LearnerMembership.StudentProfile.name,
    } : undefined,
  }
}

async function findAssignmentLearner(client: Prisma.TransactionClient | typeof prisma, actor: OrganizationActor, learnerMembershipId: number) {
  const profile = await client.organizationStudentProfile.findFirst({
    where: { membershipId: learnerMembershipId, Membership: { organizationId: numericId(actor.organizationId, '组织'), memberRole: 'student', status: { in: ['active', 'disabled'] } } },
    select: { id: true, membershipId: true, name: true, headTeacherMembershipId: true, coachAssignmentVersion: true },
  })
  if (!profile) notFound('学员档案不存在')
  return profile
}

async function loadAssignment(client: Prisma.TransactionClient | typeof prisma, actor: OrganizationActor, assignmentId: number) {
  const assignment = await client.organizationLearnerCoachAssignment.findFirst({
    where: { id: assignmentId, organizationId: numericId(actor.organizationId, '组织') },
    include: {
      LearnerMembership: { include: { StudentProfile: { select: { id: true, name: true } } } },
      CoachMembership: { include: { TeacherProfile: { select: { id: true, name: true, title: true } } } },
    },
  })
  if (!assignment) notFound('教练归属不存在')
  return assignment
}

export async function listLearnerCoachAssignments(actor: OrganizationActor, learnerMembershipIdValue: unknown) {
  const learnerMembershipId = typeof learnerMembershipIdValue === 'number' ? learnerMembershipIdValue : numericId(String(learnerMembershipIdValue), '学员成员')
  const learner = await findAssignmentLearner(prisma, actor, learnerMembershipId)
  if (!canManageAllStudents(actor)) {
    const linked = await prisma.organizationLearnerCoachAssignment.findFirst({
      where: { organizationId: numericId(actor.organizationId, '组织'), learnerMembershipId, coachMembershipId: numericId(actor.organizationMembershipId, '成员'), status: 'active' },
      select: { id: true },
    })
    if (!linked) forbidden('当前教练未被分配给该学员')
  }
  const items = await prisma.organizationLearnerCoachAssignment.findMany({
    where: { organizationId: numericId(actor.organizationId, '组织'), learnerMembershipId },
    orderBy: [{ status: 'asc' }, { assignmentType: 'asc' }, { validFrom: 'desc' }],
    include: {
      LearnerMembership: { include: { StudentProfile: { select: { id: true, name: true } } } },
      CoachMembership: { include: { TeacherProfile: { select: { id: true, name: true, title: true } } } },
    },
  })
  return { items: items.map(serializeCoachAssignment), learnerMembershipId, assignmentVersion: learner.coachAssignmentVersion }
}

export async function assignLearnerCoach(actor: OrganizationActor, body: any) {
  if (!canManageCoachAssignments(actor)) forbidden('当前组织身份无权调整教练归属')
  const learnerMembershipId = numericId(String(body.learnerMembershipId), '学员成员')
  const coachMembershipId = numericId(String(body.coachMembershipId), '教练成员')
  const assignmentType = body.assignmentType === 'collaborator' ? 'collaborator' : body.assignmentType === 'primary' ? 'primary' : null
  if (!assignmentType) badRequest('教练归属类型无效')
  const expectedVersion = Number(body.expectedAssignmentVersion)
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) badRequest('教练归属版本无效')
  const organizationId = numericId(actor.organizationId, '组织')
  const assignedByMembershipId = numericId(actor.organizationMembershipId, '成员')
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${organizationId} AS text) || ':' || CAST(${learnerMembershipId} AS text), 0))`
    const learner = await findAssignmentLearner(tx, actor, learnerMembershipId)
    if (learner.coachAssignmentVersion !== expectedVersion) throw new OrganizationMemberError(409, '教练归属已被其他管理员修改，请刷新后重试', 'COACH_ASSIGNMENT_VERSION_CONFLICT')
    const coach = await tx.organizationMembership.findFirst({
      where: { id: coachMembershipId, organizationId, status: 'active', memberRole: { in: ['teacher', 'school_principal', 'organization_admin', 'assistant'] }, TeacherProfile: { is: { status: 'active' } } },
      select: { id: true },
    })
    if (!coach) badRequest('指定教练不存在或当前不可用')
    const activeSameCoach = await tx.organizationLearnerCoachAssignment.findFirst({ where: { organizationId, learnerMembershipId, coachMembershipId, status: 'active' }, select: { id: true } })
    if (activeSameCoach) throw new OrganizationMemberError(409, '该教练已经属于当前学员', 'COACH_ASSIGNMENT_EXISTS')
    if (assignmentType === 'primary') {
      await tx.organizationLearnerCoachAssignment.updateMany({ where: { organizationId, learnerMembershipId, assignmentType: 'primary', status: 'active' }, data: { status: 'ended', validTo: new Date(), version: { increment: 1 } } })
    }
    const created = await tx.organizationLearnerCoachAssignment.create({
      data: { organizationId, learnerMembershipId, coachMembershipId, assignmentType, status: 'active', assignedByMembershipId, reason: typeof body.reason === 'string' ? body.reason.trim() || null : null },
      include: { LearnerMembership: { include: { StudentProfile: { select: { id: true, name: true } } } }, CoachMembership: { include: { TeacherProfile: { select: { id: true, name: true, title: true } } } } },
    })
    await tx.organizationStudentProfile.update({ where: { id: learner.id }, data: { coachAssignmentVersion: { increment: 1 }, ...(assignmentType === 'primary' ? { headTeacherMembershipId: coachMembershipId } : {}) } })
    await tx.organizationAuditLog.create({ data: { organizationId, actorUserId: actor.userId, actorMembershipId: actor.organizationMembershipId, action: assignmentType === 'primary' ? 'learner_primary_coach_assigned' : 'learner_collaborator_coach_assigned', targetUserId: String(learnerMembershipId), sourceType: 'learner_coach_assignment', sourceId: String(created.id), metadata: { coachMembershipId, reason: created.reason } } })
    return serializeCoachAssignment(created)
  }, { isolationLevel: 'Serializable' })
}

export async function endLearnerCoachAssignment(actor: OrganizationActor, assignmentIdValue: unknown, body: any, learnerMembershipIdValue?: unknown) {
  if (!canManageCoachAssignments(actor)) forbidden('当前组织身份无权调整教练归属')
  const assignmentId = typeof assignmentIdValue === 'number' ? assignmentIdValue : numericId(String(assignmentIdValue), '教练归属')
  const expectedVersion = Number(body.expectedAssignmentVersion)
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) badRequest('教练归属版本无效')
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!reason) badRequest('结束教练归属必须填写原因')
  const organizationId = numericId(actor.organizationId, '组织')
  return prisma.$transaction(async tx => {
    const current = await loadAssignment(tx, actor, assignmentId)
    if (learnerMembershipIdValue !== undefined && current.learnerMembershipId !== numericId(String(learnerMembershipIdValue), '学员成员')) badRequest('学员成员与路径不一致')
    if (current.status !== 'active') throw new OrganizationMemberError(409, '该教练归属已经结束', 'COACH_ASSIGNMENT_ALREADY_ENDED')
    const learner = await findAssignmentLearner(tx, actor, current.learnerMembershipId)
    if (learner.coachAssignmentVersion !== expectedVersion) throw new OrganizationMemberError(409, '教练归属已被其他管理员修改，请刷新后重试', 'COACH_ASSIGNMENT_VERSION_CONFLICT')
    const ended = await tx.organizationLearnerCoachAssignment.update({ where: { id: assignmentId }, data: { status: 'ended', validTo: new Date(), reason, version: { increment: 1 } }, include: { LearnerMembership: { include: { StudentProfile: { select: { id: true, name: true } } } }, CoachMembership: { include: { TeacherProfile: { select: { id: true, name: true, title: true } } } } } })
    const nextPrimary = current.assignmentType === 'primary' ? null : undefined
    await tx.organizationStudentProfile.update({ where: { id: learner.id }, data: { coachAssignmentVersion: { increment: 1 }, ...(nextPrimary === null ? { headTeacherMembershipId: null } : {}) } })
    await tx.organizationAuditLog.create({ data: { organizationId, actorUserId: actor.userId, actorMembershipId: actor.organizationMembershipId, action: 'learner_coach_assignment_ended', targetUserId: String(learner.membershipId), sourceType: 'learner_coach_assignment', sourceId: String(assignmentId), metadata: { reason } } })
    return serializeCoachAssignment(ended)
  }, { isolationLevel: 'Serializable' })
}

type LearnerImportRow = {
  rowKey: string
  username: string
  name: string
  enrollmentYear?: number | null
  coachMembershipId?: number
}

function importRows(body: any): LearnerImportRow[] {
  if (!body || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 100) badRequest('导入行数必须在 1 到 100 行之间')
  const seen = new Set<string>()
  return body.rows.map((row: any, index: number) => {
    const rowKey = typeof row.rowKey === 'string' && row.rowKey.trim() ? row.rowKey.trim() : `row-${index + 1}`
    const username = typeof row.username === 'string' ? row.username.trim() : ''
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!username || !name) badRequest(`第 ${index + 1} 行缺少用户名或姓名`)
    if (seen.has(rowKey)) badRequest(`导入行标识重复：${rowKey}`)
    seen.add(rowKey)
    const enrollmentYear = row.enrollmentYear === null || row.enrollmentYear === undefined || row.enrollmentYear === '' ? null : Number(row.enrollmentYear)
    if (enrollmentYear !== null && (!Number.isInteger(enrollmentYear) || enrollmentYear < 1900 || enrollmentYear > 2200)) badRequest(`第 ${index + 1} 行入学年份无效`)
    const coachMembershipId = row.coachMembershipId === undefined || row.coachMembershipId === null || row.coachMembershipId === '' ? undefined : numericId(String(row.coachMembershipId), '教练成员')
    return { rowKey, username, name, enrollmentYear, coachMembershipId }
  })
}

export async function previewOrganizationLearnerImport(actor: OrganizationActor, body: any) {
  if (!canManageAllStudents(actor)) forbidden('当前组织身份无权导入学员')
  const rows = importRows(body)
  const usernames = [...new Set(rows.map(row => row.username))]
  const organizationId = numericId(actor.organizationId, '组织')
  const users = await prisma.user.findMany({ where: { username: { in: usernames } }, select: { id: true, username: true } })
  const userByName = new Map(users.map(user => [user.username, user]))
  const memberships = users.length ? await prisma.organizationMembership.findMany({ where: { organizationId, userId: { in: users.map(user => user.id) } }, select: { id: true, userId: true, memberRole: true, status: true } }) : []
  const membershipByUser = new Map(memberships.map(item => [item.userId, item]))
  const items = rows.map(row => {
    const user = userByName.get(row.username)
    if (!user) return { rowKey: row.rowKey, username: row.username, name: row.name, status: 'needs_invitation' as const, message: '平台没有该账号，需要先发送邀请' }
    const membership = membershipByUser.get(user.id)
    if (!membership) return { rowKey: row.rowKey, username: row.username, name: row.name, status: 'ready' as const, message: '可加入当前组织' }
    if (membership.memberRole === 'student' && membership.status === 'active') return { rowKey: row.rowKey, username: row.username, name: row.name, status: 'already_member' as const, existingMembershipId: membership.id, message: '已经是当前组织学员' }
    return { rowKey: row.rowKey, username: row.username, name: row.name, status: 'conflict' as const, existingMembershipId: membership.id, message: '已有不可自动覆盖的组织成员关系' }
  })
  return { items, total: items.length }
}

export async function confirmOrganizationLearnerImport(actor: OrganizationActor, body: any) {
  if (!canManageAllStudents(actor)) forbidden('当前组织身份无权导入学员')
  const rows = importRows(body)
  const organizationId = numericId(actor.organizationId, '组织')
  const actorUserId = numericId(String(actor.userId), '账号')
  const actorMembershipId = numericId(actor.organizationMembershipId, '成员')
  const created: Array<{ rowKey: string; membershipId: number }> = []
  const skipped: Array<{ rowKey: string; reason: string }> = []
  const conflicts: Array<{ rowKey: string; reason: string }> = []
  const needsInvitation: Array<{ rowKey: string; username: string }> = []
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${organizationId} AS text) || ':learner-import', 0))`
    for (const row of rows) {
      const user = await tx.user.findUnique({ where: { username: row.username }, select: { id: true, username: true } })
      if (!user) { needsInvitation.push({ rowKey: row.rowKey, username: row.username }); continue }
      const existing = await tx.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId, userId: user.id } }, select: { id: true, memberRole: true, status: true } })
      if (existing) {
        if (existing.memberRole === 'student' && existing.status === 'active') skipped.push({ rowKey: row.rowKey, reason: '已经是当前组织学员' })
        else conflicts.push({ rowKey: row.rowKey, reason: '已有不可自动覆盖的组织成员关系' })
        continue
      }
      let coachMembershipId: number | null = null
      if (row.coachMembershipId) {
        const coach = await tx.organizationMembership.findFirst({ where: { id: row.coachMembershipId, organizationId, status: 'active', memberRole: { in: ['teacher', 'school_principal', 'organization_admin'] }, TeacherProfile: { is: { status: 'active' } } }, select: { id: true } })
        if (!coach) { conflicts.push({ rowKey: row.rowKey, reason: '指定教练不存在或不可用' }); continue }
        coachMembershipId = coach.id
      }
      const membership = await tx.organizationMembership.create({ data: { organizationId, userId: user.id, memberRole: 'student', relationType: 'enrolled', status: 'active', joinedAt: new Date() } })
      await syncOrganizationMembershipBaseRole(tx, membership.id, 'student', { source: 'learner_import', grantedBy: actor.userId })
      const profile = await tx.organizationStudentProfile.create({ data: { membershipId: membership.id, name: row.name, enrollmentYear: row.enrollmentYear ?? null, headTeacherMembershipId: coachMembershipId } })
      if (coachMembershipId) await tx.organizationLearnerCoachAssignment.create({ data: { organizationId, learnerMembershipId: membership.id, coachMembershipId, assignmentType: 'primary', status: 'active', assignedByMembershipId: actorMembershipId } })
      await tx.organizationAuditLog.create({ data: { organizationId, actorUserId: String(actorUserId), actorMembershipId: String(actorMembershipId), action: 'learner_import_created', targetUserId: String(user.id), sourceType: 'learner_import', sourceId: row.rowKey, metadata: { idempotencyKey: body.idempotencyKey, profileId: profile.id } } })
      created.push({ rowKey: row.rowKey, membershipId: membership.id })
    }
  }, { isolationLevel: 'Serializable' })
  return { created, skipped, conflicts, needsInvitation }
}

export async function getOrganizationLearnerDetailByMembership(actor: OrganizationActor, membershipId: string) {
  const numericMembershipId = numericId(membershipId, '学员成员')
  const profile = await prisma.organizationStudentProfile.findFirst({
    where: {
      membershipId: numericMembershipId,
      Membership: { organizationId: numericId(actor.organizationId, '组织') },
    },
    select: { id: true },
  })
  if (!profile) notFound('学生档案不存在')
  return getOrganizationLearnerDetail(actor, String(profile.id))
}

export async function getOrganizationLearnerDetail(actor: OrganizationActor, profileId: string) {
  const access = await studentAccess(actor, profileId, true)
  const profile = await prisma.organizationStudentProfile.findUnique({
    where: { id: access.id },
    include: { Membership: { include: { User: { select: { id: true, username: true, avatar: true, status: true }, }, Organization: { select: { type: true } } } } },
  })
  if (!profile) notFound('学生档案不存在')
  const [assignmentPage, teaching, auditEvents] = await Promise.all([
    listLearnerCoachAssignments(actor, profile.membershipId),
    getLearnerTeachingActivities(numericId(actor.userId, '账号'), numericId(actor.organizationId, '组织'), profile.Membership.userId),
    prisma.organizationAuditLog.findMany({
      where: { organizationId: numericId(actor.organizationId, '组织'), OR: [
        { targetUserId: String(profile.Membership.userId) },
        { sourceId: String(profile.id) },
        { sourceId: String(profile.membershipId) },
      ] },
      orderBy: { createdAt: 'desc' }, take: 20,
      select: { id: true, action: true, sourceType: true, createdAt: true },
    }),
  ])
  let tags: string[] = []
  if (profile.tags) {
    try { const parsed = JSON.parse(profile.tags); if (Array.isArray(parsed)) tags = parsed.filter((item): item is string => typeof item === 'string') } catch { tags = [] }
  }
  return {
    id: profile.id, membershipId: profile.membershipId, userId: profile.Membership.userId, name: profile.name,
    gender: profile.gender, enrollmentYear: profile.enrollmentYear, rating: profile.rating, status: profile.Membership.status,
    profileStatus: profile.status, membershipStatus: profile.Membership.status,
    headTeacherMembershipId: profile.headTeacherMembershipId, coachAssignmentVersion: profile.coachAssignmentVersion,
    headTeacher: null, user: profile.Membership.User, organizationType: profile.Membership.Organization.type,
    targetContest: profile.targetContest, tags, notes: profile.notes, assignments: assignmentPage.items,
    joinedAt: profile.Membership.joinedAt?.toISOString() ?? null,
    canManageCoaches: canManageAllStudents(actor),
    summary: { ...teaching, auditEvents: auditEvents.map(item => ({ ...item, createdAt: item.createdAt.toISOString() })) },
  }
}

export async function listOrganizationTeachers(actor: OrganizationActor, query: any, page: number, pageSize: number) {
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  const status = ['active', 'disabled', 'archived'].includes(query.status) ? query.status : undefined
  const role = ['school_principal', 'organization_admin', 'teacher'].includes(query.role) ? query.role : undefined
  const profiles = await prisma.organizationTeacherProfile.findMany({
    where: { Membership: { organizationId: numericId(actor.organizationId, '组织'), status: status || 'active', ...(role ? { memberRole: role } : {}), ...(q ? { OR: [{ User: { username: { contains: q, mode: 'insensitive' } } }, { TeacherProfile: { name: { contains: q, mode: 'insensitive' } } }] } : {}) }, ...(status === 'archived' ? { status: 'archived' } : {}) },
    orderBy: { name: 'asc' }, include: { Membership: { include: { User: { select: { id: true, username: true, avatar: true, status: true } } } } },
  })
  const rows = profiles.map(profile => ({ id: profile.id, membershipId: profile.membershipId, userId: profile.Membership.userId, name: profile.name, title: profile.title, email: profile.email, phone: profile.phone, status: profile.Membership.status, profileStatus: profile.status, membershipStatus: profile.Membership.status, memberRole: profile.Membership.memberRole, user: profile.Membership.User }))
  const start = (page - 1) * pageSize
  return paginatedResponse(rows.slice(start, start + pageSize), rows.length, page, pageSize)
}

async function validateTeacher(organizationId: string, membershipId?: string | number | null) {
  if (!membershipId) return
  const teacher = await prisma.organizationMembership.findFirst({ where: { id: typeof membershipId === 'number' ? membershipId : numericId(membershipId, '教师'), organizationId: numericId(organizationId, '组织'), status: 'active', memberRole: { in: ['teacher', 'school_principal', 'organization_admin'] } } })
  if (!teacher) badRequest('指定的主教练不存在')
}

async function studentAccess(actor: OrganizationActor, profileId: string, allowInactive = false) {
  const profile = await prisma.organizationStudentProfile.findUnique({
    where: { id: numericId(profileId, '学生') },
    include: { Membership: true },
  })
  const allowedMembershipStatus = allowInactive ? ['active', 'disabled'] : ['active']
  if (!profile || profile.Membership.organizationId !== numericId(actor.organizationId, '组织') || !allowedMembershipStatus.includes(profile.Membership.status)) notFound('学生档案不存在')
  if (!canManageAllStudents(actor)) {
    const actorMembershipId = numericId(actor.organizationMembershipId, '成员')
    const linked = profile.headTeacherMembershipId === actorMembershipId || Boolean(await prisma.organizationLearnerCoachAssignment.findFirst({
      where: { organizationId: numericId(actor.organizationId, '组织'), learnerMembershipId: profile.membershipId, coachMembershipId: actorMembershipId, status: 'active' },
      select: { id: true },
    }))
    if (!linked) forbidden('无权管理该学生')
  }
  return profile
}

export async function createOrganizationStudent(actor: OrganizationActor, body: any) {
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!username || !password || !name) badRequest('请填写用户名、密码和姓名')
  if (password.length < 6) badRequest('密码至少 6 位')
  const headTeacherMembershipId = canManageAllStudents(actor) && typeof body.headTeacherMembershipId === 'string' ? numericId(body.headTeacherMembershipId, '教师') : numericId(actor.organizationMembershipId, '成员')
  await validateTeacher(actor.organizationId, headTeacherMembershipId)
  if (await prisma.user.findUnique({ where: { username }, select: { id: true } })) throw new OrganizationMemberError(409, '用户名已存在')
  const organizationId = numericId(actor.organizationId, '组织')
  const actorMembershipId = numericId(actor.organizationMembershipId, '成员')
  return prisma.$transaction(async tx => {
    const user = await tx.user.create({ data: { username, passwordHash: await bcrypt.hash(password, 10), role: 'user', avatar: body.avatar || null } })
    const membership = await tx.organizationMembership.create({ data: { organizationId, userId: user.id, memberRole: 'student', relationType: 'enrolled', status: 'active', joinedAt: new Date() } })
    await syncOrganizationMembershipBaseRole(tx, membership.id, 'student', { source: 'organization_member', grantedBy: actor.userId })
    const profile = await tx.organizationStudentProfile.create({ data: { membershipId: membership.id, name, gender: body.gender || null, enrollmentYear: body.enrollmentYear ? Number(body.enrollmentYear) : null, targetContest: body.targetContest || null, headTeacherMembershipId: headTeacherMembershipId || null, tags: body.tags ? JSON.stringify(body.tags) : null, notes: body.notes || null, avatar: body.avatar || null } })
    if (headTeacherMembershipId) {
      await tx.organizationLearnerCoachAssignment.create({
        data: { organizationId, learnerMembershipId: membership.id, coachMembershipId: headTeacherMembershipId, assignmentType: 'primary', status: 'active', assignedByMembershipId: actorMembershipId },
      })
    }
    return { id: profile.id, membershipId: membership.id, userId: user.id }
  })
}

export async function updateOrganizationStudent(actor: OrganizationActor, profileId: string, body: any) {
  const profile = await studentAccess(actor, profileId)
  const hasTeacherPatch = canManageAllStudents(actor) && body.headTeacherMembershipId !== undefined
  const requestedTeacher = !hasTeacherPatch
    ? undefined
    : body.headTeacherMembershipId === null || body.headTeacherMembershipId === ''
      ? null
      : numericId(String(body.headTeacherMembershipId), '教师')
  if (requestedTeacher !== undefined && requestedTeacher !== null) await validateTeacher(actor.organizationId, requestedTeacher)
  const expectedVersion = body.expectedVersion === undefined ? undefined : Number(body.expectedVersion)
  if (expectedVersion !== undefined && (!Number.isInteger(expectedVersion) || expectedVersion < 0)) badRequest('档案版本无效')
  const organizationId = numericId(actor.organizationId, '组织')
  const actorMembershipId = numericId(actor.organizationMembershipId, '成员')
  const data = {
    name: typeof body.name === 'string' ? body.name.trim() || profile.name : undefined,
    gender: body.gender === undefined ? undefined : body.gender || null,
    enrollmentYear: body.enrollmentYear === undefined ? undefined : body.enrollmentYear ? Number(body.enrollmentYear) : null,
    targetContest: body.targetContest === undefined ? undefined : body.targetContest || null,
    headTeacherMembershipId: requestedTeacher, tags: body.tags === undefined ? undefined : body.tags ? JSON.stringify(body.tags) : null,
    notes: body.notes === undefined ? undefined : body.notes || null, avatar: body.avatar === undefined ? undefined : body.avatar || null,
  }
  return prisma.$transaction(async tx => {
    let nextVersion = profile.coachAssignmentVersion
    if (expectedVersion === undefined) {
      await tx.organizationStudentProfile.update({ where: { id: profile.id }, data })
    } else {
      const result = await tx.organizationStudentProfile.updateMany({ where: { id: profile.id, coachAssignmentVersion: expectedVersion }, data: { ...data, coachAssignmentVersion: { increment: 1 } } })
      if (result.count !== 1) throw new OrganizationMemberError(409, '学员档案已被其他人修改，请刷新后重试', 'LEARNER_PROFILE_VERSION_CONFLICT')
      nextVersion = expectedVersion + 1
    }
    if (requestedTeacher !== undefined) {
      await tx.organizationLearnerCoachAssignment.updateMany({
        where: {
          organizationId,
          learnerMembershipId: profile.membershipId,
          assignmentType: 'primary',
          status: 'active',
          ...(requestedTeacher !== null ? { coachMembershipId: { not: requestedTeacher } } : {}),
        },
        data: { status: 'ended', validTo: new Date(), version: { increment: 1 } },
      })
      if (requestedTeacher !== null) {
        const existingSameCoach = await tx.organizationLearnerCoachAssignment.findFirst({
          where: { organizationId, learnerMembershipId: profile.membershipId, coachMembershipId: requestedTeacher, status: 'active' },
          select: { id: true, assignmentType: true },
        })
        if (!existingSameCoach) {
          await tx.organizationLearnerCoachAssignment.create({
            data: { organizationId, learnerMembershipId: profile.membershipId, coachMembershipId: requestedTeacher, assignmentType: 'primary', status: 'active', assignedByMembershipId: actorMembershipId },
          })
        } else if (existingSameCoach.assignmentType !== 'primary') {
          await tx.organizationLearnerCoachAssignment.update({
            where: { id: existingSameCoach.id },
            data: { assignmentType: 'primary', version: { increment: 1 } },
          })
        }
      }
    }
    return { updated: true, version: nextVersion }
  })
}

export async function setOrganizationStudentStatus(actor: OrganizationActor, profileId: string, status: unknown) {
  if (!['active', 'disabled'].includes(String(status))) badRequest('状态参数无效')
  const profile = await studentAccess(actor, profileId, true)
  await prisma.organizationMembership.update({ where: { id: profile.membershipId }, data: { status: String(status) } })
}

export async function archiveOrganizationStudent(actor: OrganizationActor, profileId: string) {
  const profile = await studentAccess(actor, profileId)
  await prisma.$transaction(async tx => {
    await tx.organizationStudentProfile.update({ where: { id: profile.id }, data: { status: 'archived' } })
    await tx.organizationMembership.update({ where: { id: profile.membershipId }, data: { status: 'archived' } })
    await tx.organizationAuditLog.create({ data: { organizationId: numericId(actor.organizationId, '组织'), actorUserId: actor.userId, actorMembershipId: actor.organizationMembershipId, action: 'learner_membership_archived', targetUserId: String(profile.Membership.userId), sourceType: 'organization_student', sourceId: String(profile.id), metadata: { membershipId: profile.membershipId } } })
  })
}

export async function restoreOrganizationStudent(actor: OrganizationActor, profileId: string) {
  if (!canManageAllStudents(actor)) forbidden('当前组织身份无权恢复学员')
  const profile = await prisma.organizationStudentProfile.findUnique({ where: { id: numericId(profileId, '学生') }, include: { Membership: true } })
  if (!profile || profile.Membership.organizationId !== numericId(actor.organizationId, '组织')) notFound('学生档案不存在')
  if (profile.status !== 'archived' || profile.Membership.status !== 'archived') throw new OrganizationMemberError(409, '该学员当前不是已归档状态', 'LEARNER_NOT_ARCHIVED')
  await prisma.$transaction(async tx => {
    await tx.organizationStudentProfile.update({ where: { id: profile.id }, data: { status: 'active' } })
    await tx.organizationMembership.update({ where: { id: profile.membershipId }, data: { status: 'active' } })
    await tx.organizationAuditLog.create({ data: { organizationId: numericId(actor.organizationId, '组织'), actorUserId: actor.userId, actorMembershipId: actor.organizationMembershipId, action: 'learner_membership_restored', targetUserId: String(profile.Membership.userId), sourceType: 'organization_student', sourceId: String(profile.id), metadata: { membershipId: profile.membershipId } } })
  })
}

export async function transferOrganizationPrincipal(actor: OrganizationActor, newPrincipalMembershipId: unknown) {
  const targetId = typeof newPrincipalMembershipId === 'number'
    ? newPrincipalMembershipId
    : typeof newPrincipalMembershipId === 'string'
      ? numericId(newPrincipalMembershipId, '负责人')
      : 0
  if (!targetId || !actor.organizationMembershipId) badRequest('请选择新的组织负责人')
  const organizationId = numericId(actor.organizationId, '组织')
  const currentMembershipId = numericId(actor.organizationMembershipId, '成员')
  const created = await prisma.$transaction(async tx => {
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { type: true } })
    if (!organization) notFound('未找到组织资料')
    const school = organization.type === 'school'
      ? await tx.school.findUnique({ where: { id: organizationId }, select: { currentPrincipalMembershipId: true } })
      : null
    let ownerMembershipId: number | null = school?.currentPrincipalMembershipId ?? null
    if (!school) {
      const owners = await tx.organizationMembership.findMany({
        where: { organizationId, memberRole: 'organization_admin', status: 'active' },
        select: { id: true }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      })
      if (owners.length !== 1) throw new OrganizationMemberError(409, '当前组织负责人状态不明确，请先修复负责人数据', 'ORGANIZATION_OWNER_INVALID')
      ownerMembershipId = owners[0].id
    }
    if (ownerMembershipId !== currentMembershipId) forbidden(school ? '只有当前学校负责人可以发起负责人交接' : '只有当前组织负责人可以发起负责人交接')
    const [target, currentTransfer, currentProfile] = await Promise.all([
      tx.organizationMembership.findFirst({
        where: {
          id: targetId, organizationId, status: 'active',
          memberRole: school ? 'teacher' : { in: ['teacher', 'organization_admin'] },
        },
        select: { id: true, memberRole: true, TeacherProfile: { select: { name: true } } },
      }),
      tx.principalTransferLog.findFirst({ where: { organizationId, result: 'pending' }, select: { id: true } }),
      tx.organizationTeacherProfile.findUnique({ where: { membershipId: currentMembershipId }, select: { name: true } }),
    ])
    if (!target) badRequest(school ? '新负责人必须是当前校园的有效教师' : '新负责人必须是当前组织的有效教师或管理员')
    if (target.id === currentMembershipId) badRequest('新负责人不能是当前负责人')
    if (currentTransfer) throw new OrganizationMemberError(409, '已有一项待确认的负责人交接', 'PRINCIPAL_TRANSFER_PENDING')
    const row = await tx.principalTransferLog.create({
      data: {
        organizationId,
        oldPrincipalMembershipId: currentMembershipId,
        newPrincipalMembershipId: target.id,
        oldPrincipalNameSnapshot: currentProfile?.name || null,
        newPrincipalNameSnapshot: target.TeacherProfile?.name || '新负责人',
        result: 'pending',
        operatorId: actor.userId,
      },
      select: { id: true },
    })
    await tx.organizationAuditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        actorMembershipId: actor.organizationMembershipId,
        action: 'principal_transfer_proposed',
        sourceType: 'principal_transfer',
        sourceId: String(row.id),
        metadata: { targetMembershipId: target.id, organizationType: organization.type },
      },
    })
    return row
  }, { isolationLevel: 'Serializable' })
  return { transferId: created.id, status: 'pending' as const }
}

export async function listPendingOrganizationPrincipalTransfers(actor: OrganizationActor) {
  const organizationId = numericId(actor.organizationId, '组织')
  const membershipId = numericId(actor.organizationMembershipId, '成员')
  await prisma.principalTransferLog.updateMany({
    where: { organizationId, newPrincipalMembershipId: membershipId, result: 'pending', createdAt: { lte: new Date(Date.now() - 7 * 24 * 60 * 60_000) } },
    data: { result: 'expired', message: '负责人交接提议已过期' },
  })
  const rows = await prisma.principalTransferLog.findMany({
    where: { organizationId, newPrincipalMembershipId: membershipId, result: 'pending' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, oldPrincipalMembershipId: true, newPrincipalMembershipId: true, oldPrincipalNameSnapshot: true, newPrincipalNameSnapshot: true, result: true, createdAt: true },
  })
  return {
    items: rows.map(row => ({
      id: row.id,
      oldPrincipalMembershipId: row.oldPrincipalMembershipId,
      newPrincipalMembershipId: row.newPrincipalMembershipId,
      oldPrincipalName: row.oldPrincipalNameSnapshot,
      newPrincipalName: row.newPrincipalNameSnapshot,
      status: row.result as 'pending',
      createdAt: row.createdAt.toISOString(),
    })),
  }
}

export async function acceptOrganizationPrincipalTransfer(actor: OrganizationActor, transferId: string) {
  const id = numericId(transferId, '交接提议')
  const organizationId = numericId(actor.organizationId, '组织')
  const membershipId = numericId(actor.organizationMembershipId, '成员')
  const result = await prisma.$transaction(async tx => {
    const transfer = await tx.principalTransferLog.findFirst({
      where: { id, organizationId, newPrincipalMembershipId: membershipId, result: 'pending' },
    })
    if (!transfer) throw new OrganizationMemberError(409, '负责人交接提议不存在、已处理或已过期', 'PRINCIPAL_TRANSFER_NOT_PENDING')
    if (transfer.createdAt.getTime() <= Date.now() - 7 * 24 * 60 * 60_000) {
      await tx.principalTransferLog.update({ where: { id }, data: { result: 'expired', message: '负责人交接提议已过期' } })
      return { status: 'expired' as const }
    }
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { type: true } })
    if (!organization) throw new OrganizationMemberError(409, '组织不存在', 'ORGANIZATION_NOT_FOUND')
    const school = organization.type === 'school'
      ? await tx.school.findUnique({ where: { id: organizationId }, select: { currentPrincipalMembershipId: true } })
      : null
    let ownerMembershipId: number | null = school?.currentPrincipalMembershipId ?? null
    if (!school) {
      const owners = await tx.organizationMembership.findMany({ where: { organizationId, memberRole: 'organization_admin', status: 'active' }, select: { id: true } })
      if (owners.length !== 1) ownerMembershipId = null
      else ownerMembershipId = owners[0].id
    }
    if (ownerMembershipId !== transfer.oldPrincipalMembershipId) {
      await tx.principalTransferLog.update({ where: { id }, data: { result: 'expired', message: '原负责人已发生变化' } })
      return { status: 'stale' as const }
    }
    const target = await tx.organizationMembership.findFirst({
      where: {
        id: membershipId, organizationId, status: 'active',
        memberRole: school ? 'teacher' : { in: ['teacher', 'organization_admin'] },
      },
      select: { id: true },
    })
    if (!target || !transfer.oldPrincipalMembershipId) throw new OrganizationMemberError(409, '当前账号已不是可接任的有效负责人', 'PRINCIPAL_TRANSFER_TARGET_INVALID')
    const nextRole = school ? 'school_principal' : 'organization_admin'
    const previousRole = school ? 'teacher' : 'teacher'
    await tx.organizationMembership.update({ where: { id: transfer.oldPrincipalMembershipId }, data: { memberRole: previousRole } })
    await tx.organizationMembership.update({ where: { id: membershipId }, data: { memberRole: nextRole } })
    await syncOrganizationMembershipBaseRole(tx, transfer.oldPrincipalMembershipId, previousRole, { source: 'principal_transfer', grantedBy: actor.userId })
    await syncOrganizationMembershipBaseRole(tx, membershipId, nextRole, { source: 'principal_transfer', grantedBy: actor.userId })
    if (school) await tx.school.update({ where: { id: organizationId }, data: { currentPrincipalMembershipId: membershipId } })
    await tx.principalTransferLog.update({ where: { id }, data: { result: 'accepted', message: null } })
    await tx.organizationAuditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        actorMembershipId: actor.organizationMembershipId,
        action: 'principal_transfer_accepted',
        sourceType: 'principal_transfer',
        sourceId: String(id),
        metadata: { oldPrincipalMembershipId: transfer.oldPrincipalMembershipId, newPrincipalMembershipId: membershipId, organizationType: organization.type },
      },
    })
    return { principalMembershipId: membershipId, status: 'accepted' as const }
  }, { isolationLevel: 'Serializable' })
  if (result.status === 'expired') throw new OrganizationMemberError(409, '负责人交接提议已过期', 'PRINCIPAL_TRANSFER_EXPIRED')
  if (result.status === 'stale') throw new OrganizationMemberError(409, '原负责人已发生变化，请重新发起交接', 'PRINCIPAL_TRANSFER_STALE')
  return result
}

export async function declineOrganizationPrincipalTransfer(actor: OrganizationActor, transferId: string) {
  const id = numericId(transferId, '交接提议')
  const organizationId = numericId(actor.organizationId, '组织')
  const membershipId = numericId(actor.organizationMembershipId, '成员')
  const changed = await prisma.principalTransferLog.updateMany({
    where: { id, organizationId, newPrincipalMembershipId: membershipId, result: 'pending' },
    data: { result: 'declined', message: '被提议人拒绝负责人交接' },
  })
  if (changed.count !== 1) throw new OrganizationMemberError(409, '负责人交接提议不存在或已处理', 'PRINCIPAL_TRANSFER_NOT_PENDING')
  await prisma.organizationAuditLog.create({
    data: {
      organizationId,
      actorUserId: actor.userId,
      actorMembershipId: actor.organizationMembershipId,
      action: 'principal_transfer_declined',
      sourceType: 'principal_transfer',
      sourceId: String(id),
    },
  })
  return { declined: true as const }
}
export async function createOrganizationTeacher(actor: OrganizationActor, body: any) {
  const username = typeof body.username === 'string' ? body.username.trim() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!username || !password || !name) badRequest('请填写用户名、密码和姓名')
  if (password.length < 6) badRequest('密码至少 6 位')
  if (await prisma.user.findUnique({ where: { username }, select: { id: true } })) throw new OrganizationMemberError(409, '用户名已存在')
  return prisma.$transaction(async tx => {
    const user = await tx.user.create({ data: { username, passwordHash: await bcrypt.hash(password, 10), role: 'user', avatar: body.avatar || null, email: body.email || null, phone: body.phone || null } })
    const membership = await tx.organizationMembership.create({ data: { organizationId: numericId(actor.organizationId, '组织'), userId: user.id, memberRole: 'teacher', relationType: 'employee', status: 'active', joinedAt: new Date() } })
    await syncOrganizationMembershipBaseRole(tx, membership.id, 'teacher', { source: 'organization_member', grantedBy: actor.userId })
    const profile = await tx.organizationTeacherProfile.create({ data: { id: crypto.randomUUID(), membershipId: membership.id, name, email: body.email || null, phone: body.phone || null, title: body.title || null, avatar: body.avatar || null, bio: body.bio || null } })
    return { id: profile.id, membershipId: membership.id, userId: user.id }
  })
}

async function teacherProfile(actor: OrganizationActor, profileId: string, allowInactive = false) {
  const profile = await prisma.organizationTeacherProfile.findUnique({ where: { id: profileId }, include: { Membership: true } })
  const allowedMembershipStatus = allowInactive ? ['active', 'disabled'] : ['active']
  if (!profile || profile.Membership.organizationId !== numericId(actor.organizationId, '组织') || !allowedMembershipStatus.includes(profile.Membership.status)) notFound('教师档案不存在')
  return profile
}

export async function updateOrganizationTeacher(actor: OrganizationActor, profileId: string, body: any) {
  const profile = await teacherProfile(actor, profileId)
  await prisma.organizationTeacherProfile.update({ where: { id: profile.id }, data: {
      name: typeof body.name === 'string' ? body.name.trim() || profile.name : undefined,
      email: body.email === undefined ? undefined : body.email || null, phone: body.phone === undefined ? undefined : body.phone || null,
      title: body.title === undefined ? undefined : body.title || null, avatar: body.avatar === undefined ? undefined : body.avatar || null,
      bio: body.bio === undefined ? undefined : body.bio || null,
    } })
}

export async function setOrganizationTeacherStatus(actor: OrganizationActor, profileId: string, status: unknown) {
  if (!['active', 'disabled'].includes(String(status))) badRequest('状态参数无效')
  const profile = await teacherProfile(actor, profileId, true)
  if (profile.Membership.id === numericId(actor.organizationMembershipId, '成员')) badRequest('不能修改自己的状态')
  await prisma.organizationMembership.update({ where: { id: profile.membershipId }, data: { status: String(status) } })
}

export async function archiveOrganizationTeacher(actor: OrganizationActor, profileId: string) {
  const profile = await teacherProfile(actor, profileId)
  const school = await schoolFor(actor.organizationId)
  if (school?.currentPrincipalMembershipId === profile.Membership.id || profile.Membership.memberRole === 'organization_admin') badRequest('不能移出组织负责人')
  await prisma.$transaction([
    prisma.organizationTeacherProfile.update({ where: { id: profile.id }, data: { status: 'archived' } }),
    prisma.organizationMembership.update({ where: { id: profile.membershipId }, data: { status: 'archived' } }),
  ])
}
