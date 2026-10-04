import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const contests = await prisma.contest.findMany({
    where: {
      OR: [
        { teamId: { not: null } },
        { organizationId: { not: null } },
      ],
    },
    orderBy: [{ startAt: 'asc' }, { publicId: 'asc' }],
    select: {
      id: true,
      publicId: true,
      title: true,
      scope: true,
      teamId: true,
      organizationId: true,
      startAt: true,
      endAt: true,
      _count: { select: { ContestParticipant: true } },
      ContestParticipant: {
        select: { userId: true, accessStatus: true, accessSource: true },
      },
      Submissions: {
        where: { submitScope: 'contest' },
        select: { userId: true },
        distinct: ['userId'],
      },
    },
  })

  const reviewRequired = contests.flatMap(contest => {
    const explicitUserIds = new Set(contest.ContestParticipant.map(item => item.userId))
    const missingSubmissionUsers = contest.Submissions
      .map(item => item.userId)
      .filter(userId => !explicitUserIds.has(userId))
    const started = Boolean(contest.startAt && contest.startAt <= new Date())
    if (!missingSubmissionUsers.length && (!started || explicitUserIds.size > 0)) return []
    return [{
      contestId: contest.id,
      publicId: contest.publicId,
      title: contest.title,
      scope: contest.scope,
      teamId: contest.teamId,
      organizationId: contest.organizationId,
      startAt: contest.startAt,
      endAt: contest.endAt,
      participantFacts: explicitUserIds.size,
      submissionFacts: contest.Submissions.length,
      missingSubmissionUsers,
      reason: missingSubmissionUsers.length
        ? '存在提交事实但缺少明确参赛记录'
        : '比赛已开始，但没有可证明的历史参赛名单；不得以当前组织或团队成员回填',
    }]
  })

  const sourceCounts = new Map<string, number>()
  for (const contest of contests) for (const participant of contest.ContestParticipant) {
    sourceCounts.set(participant.accessSource, (sourceCounts.get(participant.accessSource) || 0) + 1)
  }
  const report = {
    generatedAt: new Date().toISOString(),
    privateContestCount: contests.length,
    participantFactCount: contests.reduce((total, contest) => total + contest._count.ContestParticipant, 0),
    participantAccessSources: Object.fromEntries([...sourceCounts].sort(([left], [right]) => left.localeCompare(right))),
    reviewRequiredCount: reviewRequired.length,
    reviewRequired,
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  if (reviewRequired.length) process.exitCode = 2
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
