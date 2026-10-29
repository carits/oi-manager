import { publicDifficulty } from '../../problem/problem-difficulty-policy'
import { prisma } from '../../../prisma'
import { UserApplicationError, userIdFromRoute, type UserActor } from './user.service'

const PUBLIC_CONTEST_SCOPES = ['public', 'platform']
const PASSED_RESULTS = new Set(['AC', 'ACCEPTED', 'ACCEPT', 'PASSED', 'OK'])
const DEFAULT_PRIVACY = { profile: true, rating: true, practice: true, activity: true, contests: true, submissions: true } as const

function dayKey(value: Date) {
  return value.toISOString().slice(0, 10)
}

function isPassed(result: string | null) {
  return result ? PASSED_RESULTS.has(result.trim().toUpperCase()) : false
}

function safeProblemId(value: string | null) {
  if (!value || !/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null
}

export async function getPersonalProfileOverview(actor: UserActor | null, rawUserId: string) {
  const userId = userIdFromRoute(rawUserId)
  const viewerId = actor?.userId ?? null
  const isSelf = viewerId === userId
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, avatar: true, bio: true, status: true, PersonalProfile: { select: { privacySettings: true } } },
  })
  if (!user || user.status !== 'active') {
    throw new UserApplicationError(404, '用户不存在', 'USER_NOT_FOUND')
  }

  const privacy = { ...DEFAULT_PRIVACY, ...((user.PersonalProfile?.privacySettings as Record<string, unknown> | null) || {}) }
  if (!isSelf && !privacy.profile) throw new UserApplicationError(404, '用户资料不可见', 'PROFILE_PRIVATE')
  const submissionWhere = {
    userId,
    workspaceScope: 'personal',
    ...(isSelf ? {} : { isGlobalVisible: true }),
  }
  const ratingWhere = {
    userId,
    Pool: {
      status: 'active',
      ...(isSelf || privacy.rating ? {} : { scopeType: 'GLOBAL' as const }),
    },
  }

  const [submissionCount, submissions, accounts] = await Promise.all([
    prisma.submission.count({ where: submissionWhere }),
    prisma.submission.findMany({
      where: submissionWhere,
      select: {
        id: true,
        problemId: true,
        problemInternalId: true,
        oj: true,
        createdAt: true,
        organizationId: true,
        assignmentId: true,
        assignmentProblemId: true,
        trainingSessionId: true,
        trainingSessionProblemId: true,
        CurrentJudgeRun: { select: { result: true, score: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10000,
    }),
    prisma.ratingAccount.findMany({
      where: ratingWhere,
      include: {
        Pool: {
          include: {
            Organization: { include: { School: { select: { name: true, shortName: true } } } },
          },
        },
      },
      orderBy: [{ Pool: { scopeType: 'asc' } }, { Pool: { track: 'asc' } }],
    }),
  ])

  const attemptedKeys = new Set<string>()
  const passedKeys = new Set<string>()
  const problemInternalIds = new Set<number>()
  const activity = new Map<string, number>()
  for (const submission of submissions) {
    const key = submission.problemInternalId || `${submission.oj}:${submission.problemId}`
    attemptedKeys.add(key)
    if (isPassed(submission.CurrentJudgeRun?.result || null)) passedKeys.add(key)
    const problemId = safeProblemId(submission.problemInternalId)
    if (problemId) problemInternalIds.add(problemId)
    const date = dayKey(submission.createdAt)
    activity.set(date, (activity.get(date) || 0) + 1)
  }

  const problems = problemInternalIds.size
    ? await prisma.problem.findMany({
        where: {
          id: { in: [...problemInternalIds] },
          ...(isSelf ? {} : { status: 'published' }),
        },
        select: { id: true, difficulty: true, difficultyStatus: true },
      })
    : []
  const difficultyByProblem = new Map(problems.map(problem => [problem.id, publicDifficulty(problem) || '未确认']))
  const difficultyCounts = new Map<string, number>()
  const difficultyProblemKeys = new Set<string>()
  for (const submission of submissions) {
    const problemId = safeProblemId(submission.problemInternalId)
    const difficulty = problemId ? difficultyByProblem.get(problemId) : undefined
    const key = submission.problemInternalId || `${submission.oj}:${submission.problemId}`
    if (!difficulty || difficultyProblemKeys.has(key)) continue
    difficultyProblemKeys.add(key)
    difficultyCounts.set(difficulty, (difficultyCounts.get(difficulty) || 0) + 1)
  }

  // Only approved public knowledge tags are used as evidence. This is a practice signal,
  // never a mastery claim, and follows the same profile privacy gate as the other practice metrics.
  const knowledgeEvidence = problemInternalIds.size
    ? await prisma.problemTagAssignment.findMany({
        where: {
          problemId: { in: [...problemInternalIds] },
          status: 'APPROVED',
          solutionVersionId: null,
          problemListEntryId: null,
          trainingRoundId: null,
          Tag: { dimension: 'K', status: 'ACTIVE', Taxonomy: { status: 'ACTIVE' } },
        },
        select: { problemId: true, Tag: { select: { name: true } } },
      })
    : []
  const knowledgeByName = new Map<string, Set<number>>()
  for (const assignment of knowledgeEvidence) {
    const name = assignment.Tag.name.trim()
    if (!name) continue
    const problemsForTag = knowledgeByName.get(name) || new Set<number>()
    problemsForTag.add(assignment.problemId)
    knowledgeByName.set(name, problemsForTag)
  }

  const ratings = await Promise.all(accounts.map(async account => {
    const history = await prisma.ratingChange.findMany({
      where: {
        accountId: account.id,
        Batch: {
          status: 'APPLIED',
          Contest: { scope: { in: PUBLIC_CONTEST_SCOPES } },
        },
      },
      include: { Batch: { include: { Contest: { select: { id: true, title: true, endAt: true } } } } },
      orderBy: [{ Batch: { sequenceAt: 'desc' } }, { createdAt: 'desc' }],
      take: 20,
    })
    const organization = account.Pool.Organization
    return {
      scope: account.Pool.scopeType,
      organizationId: account.Pool.organizationId,
      organizationName: organization?.School?.shortName || organization?.School?.name || organization?.name || null,
      track: account.Pool.track,
      rating: account.rating,
      peakRating: account.peakRating,
      ratedContestCount: account.ratedContestCount,
      provisional: account.provisional,
      history: history.map(change => ({
        contestId: change.Batch.Contest.id,
        contestTitle: change.Batch.Contest.title,
        ratingBefore: change.ratingBefore,
        ratingAfter: change.ratingAfter,
        appliedDelta: change.appliedDelta,
        rank: change.rank,
        fieldSize: change.fieldSize,
        at: change.createdAt,
      })),
    }
  }))

  const contestChanges = await prisma.ratingChange.findMany({
    where: {
      userId,
      Batch: {
        status: 'APPLIED',
        Contest: { scope: { in: PUBLIC_CONTEST_SCOPES } },
      },
    },
    include: {
      Batch: {
        include: {
          Contest: { select: { id: true, title: true, endAt: true } },
          Pool: { select: { track: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 8,
  })

  const visiblePractice = isSelf || privacy.practice
  const visibleActivity = isSelf || privacy.activity
  const visibleContests = isSelf || privacy.contests
  const visibleSubmissions = isSelf || privacy.submissions
  return {
    user: { id: user.id, username: user.username, avatar: user.avatar, bio: user.bio },
    viewer: { isSelf, visibility: isSelf ? 'private' as const : 'public' as const },
    ratings: isSelf || privacy.rating ? ratings : [],
    practice: visiblePractice ? {
      submissionCount,
      attemptedProblemCount: attemptedKeys.size,
      passedProblemCount: passedKeys.size,
      difficultyDistribution: [...difficultyCounts.entries()]
        .map(([difficulty, problemCount]) => ({ difficulty, problemCount }))
        .sort((left, right) => right.problemCount - left.problemCount),
      knowledgeEvidence: [...knowledgeByName.entries()]
        .map(([name, problemSet]) => ({ name, problemCount: problemSet.size }))
        .sort((left, right) => right.problemCount - left.problemCount || left.name.localeCompare(right.name))
        .slice(0, 8),
    } : { submissionCount: 0, attemptedProblemCount: 0, passedProblemCount: 0, difficultyDistribution: [], knowledgeEvidence: [] },
    activity: visibleActivity ? [...activity.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(-180)
      .map(([date, submissionCount]) => ({ date, submissionCount })) : [],
    recentContests: visibleContests ? contestChanges.map(change => ({
      id: change.Batch.Contest.id,
      title: change.Batch.Contest.title,
      endedAt: change.Batch.Contest.endAt,
      rank: change.rank,
      ratingDelta: change.appliedDelta,
      track: change.Batch.Pool.track,
    })) : [],
    recentSubmissions: visibleSubmissions ? submissions.slice(0, 8).map(submission => ({
      id: submission.id,
      problemId: submission.problemId,
      problemResourceId: safeProblemId(submission.problemInternalId),
      platform: submission.oj,
      result: submission.CurrentJudgeRun?.result || null,
      score: submission.CurrentJudgeRun?.score ?? null,
      submittedAt: submission.createdAt,
      organizationId: isSelf ? submission.organizationId : null,
      assignmentId: isSelf ? submission.assignmentId : null,
      assignmentProblemId: isSelf ? submission.assignmentProblemId : null,
      trainingSessionId: isSelf ? submission.trainingSessionId : null,
      trainingSessionProblemId: isSelf ? submission.trainingSessionProblemId : null,
    })) : [],
    checkedAt: new Date(),
  }
}

export async function getPersonalProfilePrivacy(userId: number) {
  const profile = await prisma.personalProfile.findUnique({ where: { userId }, select: { privacySettings: true } })
  return { ...DEFAULT_PRIVACY, ...((profile?.privacySettings as Record<string, unknown> | null) || {}) }
}

export async function updatePersonalProfilePrivacy(userId: number, settings: Record<string, boolean>) {
  const privacySettings = { ...DEFAULT_PRIVACY, ...settings }
  await prisma.personalProfile.upsert({
    where: { userId },
    create: { userId, privacySettings },
    update: { privacySettings },
  })
  return privacySettings
}
