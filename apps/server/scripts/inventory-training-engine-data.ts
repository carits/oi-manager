import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const [sessions, problems, rounds, assignments, groups, members, problemAccess, participants, invitations, progress, drafts, submissions, roundStates] = await Promise.all([
    prisma.trainingSession.count(),
    prisma.trainingSessionProblem.count(),
    prisma.trainingSessionRound.count(),
    prisma.trainingRoundProblemAssignment.count(),
    prisma.trainingSessionGroup.count(),
    prisma.trainingRoundMember.count(),
    prisma.trainingRoundProblemAccess.count(),
    prisma.trainingSessionParticipant.count(),
    prisma.trainingInvitation.count(),
    prisma.trainingSessionProblemProgress.count(),
    prisma.trainingSessionProblemDraft.count(),
    prisma.submission.count({ where: { trainingSessionId: { not: null } } }),
    prisma.trainingSessionRound.groupBy({ by: ['lifecycle'], _count: { _all: true }, orderBy: { lifecycle: 'asc' } }),
  ])

  process.stdout.write(JSON.stringify({
    generatedAt: new Date().toISOString(),
    model: 'training-stage-container',
    totals: { sessions, problems, rounds, assignments, groups, members, problemAccess, participants, invitations, progress, drafts, submissions },
    roundStates,
  }, null, 2) + '\n')
}

main().finally(() => prisma.$disconnect())
