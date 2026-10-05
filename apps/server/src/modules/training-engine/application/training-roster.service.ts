import { prisma } from '../../../prisma'
import { TrainingEngineError } from '../training-engine.errors'
import { hasOrganizationCapability, hasTeamCapability } from '../../authorization/capabilities'

export type TrainingScope = { organizationId: string | null; teamId: string | null }
export type TrainingJoinAction = 'DIRECT' | 'INVITE' | 'EXISTING'

const MAX_TRAINING_GROUP_MEMBERS = 5000
const MAX_TRAINING_SEARCH_RESULTS = 100

export async function assertTrainingScopeManagement(userId: string, input: { organizationId?: string | null; teamId?: string | null }) {
  const organizationId = input.organizationId ? String(input.organizationId) : null
  const teamId = input.teamId ? String(input.teamId) : null
  if (Boolean(organizationId) === Boolean(teamId)) {
    throw new TrainingEngineError(422, 'TRAINING_SCOPE_REQUIRED', '必须且只能选择一个校园或个人团队')
  }
  if (organizationId && !await hasOrganizationCapability(userId, organizationId, 'contest.manage')) {
    throw new TrainingEngineError(403, 'TRAINING_SCOPE_FORBIDDEN', '当前身份无权管理该校园训练')
  }
  if (teamId && !await hasTeamCapability(userId, teamId, 'contest.manage')) {
    throw new TrainingEngineError(403, 'TRAINING_SCOPE_FORBIDDEN', '当前身份无权管理该团队训练')
  }
  return { organizationId, teamId }
}

async function organizationStudents(organizationId: string, userIds?: string[]) {
  return prisma.organizationMembership.findMany({
    where: {
      organizationId,
      status: 'active',
      memberRole: 'student',
      ...(userIds?.length ? { userId: { in: userIds } } : {}),
    },
    select: {
      userId: true,
      StudentProfile: { select: { name: true, avatar: true } },
      User: { select: { username: true, avatar: true, status: true } },
    },
  })
}

async function directlyManagedStudentIds(userId: string, organizationId: string, teamIds: string[]) {
  if (await hasOrganizationCapability(userId, organizationId, 'organization.settings')) {
    return new Set((await organizationStudents(organizationId)).map(item => item.userId))
  }
  const teams = await prisma.team.findMany({
    where: {
      organizationId,
      scope: 'campus',
      ...(teamIds.length ? { id: { in: teamIds } } : {}),
    },
    select: { id: true },
  })
  const managed: string[] = []
  for (const team of teams) if (await hasTeamCapability(userId, team.id, 'contest.manage')) managed.push(team.id)
  if (!managed.length) return new Set<string>()
  return new Set((await prisma.teamMember.findMany({
    where: { teamId: { in: managed }, status: 'active', userType: 'student' },
    select: { userId: true },
  })).map(item => item.userId))
}

export async function listTrainingParticipantCandidates(
  userId: string,
  input: { organizationId?: string | null; teamId?: string | null; teamIds?: string[]; query?: string; selectedUserIds?: string[] },
  existingSessionId?: string,
) {
  const scope = await assertTrainingScopeManagement(userId, input)
  const selectedTeamIds = [...new Set([...(input.teamIds || []), ...(scope.teamId ? [scope.teamId] : [])])]
  const query = String(input.query || '').trim().toLowerCase()
  const selected = [...new Set((input.selectedUserIds || []).map(String))]
  const organizationId = scope.organizationId || (scope.teamId
    ? (await prisma.team.findUnique({ where: { id: scope.teamId }, select: { organizationId: true } }))?.organizationId || null
    : null)

  if (!organizationId) {
    const members = await prisma.teamMember.findMany({
      where: { teamId: scope.teamId!, status: 'active', userType: 'student' },
      include: { User: { select: { username: true, avatar: true, status: true } } },
    })
    const matched = members
      .filter(item => item.User.status === 'active')
      .filter(item => !query || item.User.username.toLowerCase().includes(query))
    if (!query && !selected.length && matched.length > MAX_TRAINING_GROUP_MEMBERS) {
      throw new TrainingEngineError(422, 'TRAINING_TEAM_TOO_LARGE', `团队学生超过 ${MAX_TRAINING_GROUP_MEMBERS} 人，请按姓名搜索后分批加入`)
    }
    const items = matched
      .slice(0, query ? MAX_TRAINING_SEARCH_RESULTS : MAX_TRAINING_GROUP_MEMBERS)
      .map(item => ({
        userId: item.userId,
        displayName: item.User.username,
        username: item.User.username,
        avatar: item.User.avatar,
        className: null,
        teamNames: [] as string[],
        action: 'DIRECT' as const,
      }))
    return { items, directCount: items.length, inviteCount: 0 }
  }

  if (!query && !selected.length && !selectedTeamIds.length) {
    return { items: [], directCount: 0, inviteCount: 0 }
  }

  const [memberships, managedIds, existing, teamMemberships] = await Promise.all([
    organizationStudents(organizationId, selected.length ? selected : undefined),
    directlyManagedStudentIds(userId, organizationId, selectedTeamIds),
    existingSessionId ? prisma.trainingSessionParticipant.findMany({
      where: { sessionId: existingSessionId, status: 'active' },
      select: { userId: true },
    }) : Promise.resolve([]),
    prisma.teamMember.findMany({
      where: { teamId: { in: selectedTeamIds }, status: 'active', userType: 'student' },
      select: { userId: true, Team: { select: { name: true } } },
    }),
  ])
  const existingIds = new Set(existing.map(item => item.userId))
  const teamNames = new Map<string, string[]>()
  for (const membership of teamMemberships) teamNames.set(membership.userId, [...(teamNames.get(membership.userId) || []), membership.Team.name])

  let candidates = memberships
  if (!selected.length && selectedTeamIds.length) {
    const teamUserIds = new Set(teamMemberships.map(item => item.userId))
    candidates = candidates.filter(item => teamUserIds.has(item.userId))
  }
  const matched = candidates
    .filter(item => item.User.status === 'active')
    .map(item => {
      const displayName = item.StudentProfile?.name || item.User.username
      return {
        userId: item.userId,
        displayName,
        username: item.User.username,
        avatar: item.StudentProfile?.avatar || item.User.avatar || null,
        className: null,
        teamNames: teamNames.get(item.userId) || [],
        action: existingIds.has(item.userId) ? 'EXISTING' as const : managedIds.has(item.userId) ? 'DIRECT' as const : 'INVITE' as const,
      }
    })
    .filter(item => !query || item.displayName.toLowerCase().includes(query) || item.username.toLowerCase().includes(query))
  if (!query && !selected.length && matched.length > MAX_TRAINING_GROUP_MEMBERS) {
    throw new TrainingEngineError(422, 'TRAINING_TEAM_TOO_LARGE', `所选团队学生超过 ${MAX_TRAINING_GROUP_MEMBERS} 人，请缩小团队范围后再加入`)
  }
  const items = matched.slice(0, query ? MAX_TRAINING_SEARCH_RESULTS : MAX_TRAINING_GROUP_MEMBERS)
  return {
    items,
    directCount: items.filter(item => item.action !== 'INVITE').length,
    inviteCount: items.filter(item => item.action === 'INVITE').length,
  }
}

export async function validateTrainingStageMembers(
  userId: string,
  session: { id?: string; organizationId: string | null; teamId: string | null },
  members: Array<{ userId: string; requestedAction: TrainingJoinAction }>,
) {
  const uniqueIds = [...new Set(members.map(item => item.userId))]
  if (uniqueIds.length !== members.length) throw new TrainingEngineError(422, 'TRAINING_MEMBER_DUPLICATED', '同一学生不能出现在多个分组')
  const candidates = await listTrainingParticipantCandidates(
    userId,
    {
      organizationId: session.organizationId,
      teamId: session.teamId,
      selectedUserIds: uniqueIds,
      teamIds: session.teamId ? [session.teamId] : undefined,
    },
    session.id,
  )
  const byUser = new Map(candidates.items.map(item => [item.userId, item]))
  if (byUser.size !== uniqueIds.length) throw new TrainingEngineError(422, 'TRAINING_MEMBER_OUT_OF_SCOPE', '名单中包含当前校园或团队以外的学生')
  for (const member of members) {
    const actual = byUser.get(member.userId)!.action
    if (actual !== member.requestedAction) {
      throw new TrainingEngineError(409, 'TRAINING_MEMBER_ACTION_CHANGED', `学生“${byUser.get(member.userId)!.displayName}”的加入方式已变化，请重新确认`)
    }
  }
  return byUser
}
