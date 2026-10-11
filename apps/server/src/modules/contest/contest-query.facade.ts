import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { contestInclude, toContestView } from './contest-view'
import { canAccessContest } from './contest.helpers'

async function findContestByPublicId(publicId: number) {
  return prisma.contest.findUnique({
    where: { id: publicId },
    include: contestInclude,
  })
}

export async function findContestForRating(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  if (!contest) return null
  return { canonical: contest, contest: toContestView(contest), source: 'contest' as const }
}

export async function listPlatformContests() {
  const contests = await prisma.contest.findMany({
    where: {
      OR: [
        { scope: 'platform', teamId: null, organizationId: null },
        { scope: 'public' },
      ],
    },
    include: contestInclude,
  })
  return contests.map(toContestView)
}

export async function listContestsForMaintenance(input: {
  publicIds?: number[]
  teamId?: number
  titlePrefix?: string
  scope?: string
}) {
  if (input.publicIds && input.publicIds.length === 0) return []
  const contests = await prisma.contest.findMany({
    where: {
      ...(input.publicIds && { id: { in: input.publicIds } }),
      ...(input.teamId !== undefined && { teamId: input.teamId }),
      ...(input.titlePrefix !== undefined && { title: { startsWith: input.titlePrefix } }),
      ...(input.scope !== undefined && { scope: input.scope }),
    },
    include: contestInclude,
    orderBy: { id: 'asc' },
  })
  return contests.map(toContestView)
}

export async function listTeamContests(teamId: number, scope: string) {
  const contests = await prisma.contest.findMany({
    where: { teamId, scope },
    include: contestInclude,
    orderBy: { startAt: 'desc' },
  })
  return contests.map(toContestView)
}

export async function listFinishedContestPublicIds() {
  const rows = await prisma.contest.findMany({
    where: { status: 'finished' },
    select: { id: true },
  })
  return rows.map(row => row.id)
}

export async function listFinishedContestIds() {
  const rows = await prisma.contest.findMany({
    where: { status: 'finished' },
    select: { id: true },
  })
  return rows.map(row => row.id)
}

export async function findContestForLicense(publicId: number) {
  const contest = await prisma.contest.findUnique({
    where: { id: publicId },
    include: {
      ...contestInclude,
      Team: { include: { TeamMember: true } },
    },
  })
  if (!contest) return null
  return { canonical: contest, contest: toContestView(contest), source: 'contest' as const }
}

export async function listContestIdsForLicenseScopes(input: {
  organizationIds: number[]
  teamIds: number[]
}) {
  if (!input.organizationIds.length && !input.teamIds.length) return []
  const rows = await prisma.contest.findMany({
    where: {
      OR: [
        ...(input.teamIds.length ? [{ teamId: { in: input.teamIds } }] : []),
        ...(input.organizationIds.length ? [{ organizationId: { in: input.organizationIds } }] : []),
      ],
    },
    select: { id: true },
  })
  return rows.map(row => row.id)
}

export async function listContestsForDashboard(input: {
  userId: number
  teamIds: number[]
  resourceScope: 'campus' | 'personal'
  organizationId?: number | null
}) {
  const scopes: Prisma.ContestWhereInput[] = [
    {
      ContestParticipant: {
        some: {
          userId: String(input.userId),
          accessStatus: 'active',
          accessRevokedAt: null,
        },
      },
    },
    ...(input.teamIds.length ? [{ teamId: { in: input.teamIds }, scope: input.resourceScope }] : []),
    ...(input.resourceScope === 'campus' && input.organizationId
      ? [{ organizationId: input.organizationId, teamId: null, scope: 'campus' }]
      : []),
    ...(input.resourceScope === 'personal'
      ? [
          // 公开比赛的历史数据使用 scope=public 保存；它们仍通过
          // canAccessContest 进行最终成员/权限校验，不能因为新规范使用
          // scope=platform 就从个人比赛列表中消失。
          { teamId: null, organizationId: null, scope: 'platform' },
          { scope: 'public' },
        ]
      : []),
  ]
  const contests = await prisma.contest.findMany({
    where: { OR: scopes },
    include: contestInclude,
  })
  const views = contests.map(toContestView)
  const access = await Promise.all(views.map(contest => canAccessContest(input.userId, contest)))
  return views.filter((_, index) => access[index])
}

export async function findContestForRanking(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  return contest ? { canonical: contest, contest: toContestView(contest), source: 'contest' as const } : null
}

export async function findContestForBlogReview(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  if (!contest) return null
  return { canonical: contest, contest: toContestView(contest), source: 'contest' as const }
}

export async function listDueRatedContests(now = new Date(), limit = 20) {
  const rows = await prisma.contest.findMany({
    where: {
      endAt: { lte: now },
      finalizationStatus: { in: ['LIVE', 'JUDGING'] },
      RatingConfig: { isNot: null },
    },
    select: { id: true, createdBy: true, endAt: true },
    orderBy: [{ endAt: 'asc' }, { id: 'asc' }],
    take: Math.max(1, Math.min(100, Math.trunc(limit))),
  })
  return rows.flatMap(row => !row.endAt ? [] : [{
    id: row.id,
    createdBy: row.createdBy || '',
    endTime: row.endAt,
  }])
}

export async function findContestForSubmission(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  return contest ? { canonical: contest, contest: toContestView(contest), source: 'contest' as const } : null
}

export async function findContestForAccess(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  return contest ? { canonical: contest, contest: toContestView(contest), source: 'contest' as const } : null
}

export async function findContestForDetail(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  return contest ? toContestView(contest) : null
}

export async function findContestForOverview(publicId: number) {
  const contest = await findContestByPublicId(publicId)
  return contest ? { canonical: contest, contest: toContestView(contest), source: 'contest' as const } : null
}
