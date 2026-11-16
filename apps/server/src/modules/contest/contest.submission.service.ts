import { prisma } from '../../prisma'
import { createQueuedSubmissionWithRun } from '../judge/application/judge-run.service'
import { lockRatingParticipantTx } from '../rating/application/contest-rating.service'

export interface QueuedContestSubmissionInput {
  userId: number
  contest: {
    id: number
    canonicalContestId: number
    scope: string
    type: string
    format: string
    organizationId?: number | null
    Team?: { organizationId: number | null } | null
  }
  contestProblem: {
    id: number
    testSetSlot?: 'STABLE' | 'EVOLVING' | null
    testSetGraphHash?: string | null
    testSetFencingToken?: number | null
    testSetJudgeConfigHash?: string | null
  Problem: { id: number; platform: string; problemId: string; allowedLanguages?: string | null }
  }
  language: string
  code: string
  submitMethod: string
  inputFilename?: string | null
  outputFilename?: string | null
  ioAdapterVersion?: number
  createdAt?: Date
  sourceId?: string
}

// Normal and development submissions use one local judge queue path.
export async function createQueuedContestSubmission(input: QueuedContestSubmissionInput) {
  // Platform contests are account-level participation. Keep their submissions
  // visible in the personal account history while the Contest itself retains
  // the explicit `platform` ownership scope.
  const workspaceScope = input.contest.scope === 'platform' ? 'personal' : input.contest.scope
  const canonicalContestIdentity = {
    canonicalContestId: input.contest.canonicalContestId,
    canonicalContestProblemId: input.contestProblem.id,
  }
  const submission = await createQueuedSubmissionWithRun({
      userId: input.userId,
      workspaceScope,
      organizationId: input.contest.scope === 'campus'
        ? input.contest.organizationId || input.contest.Team?.organizationId || null
        : null,
      oj: input.contestProblem.Problem.platform,
      problemId: input.contestProblem.Problem.problemId,
      language: input.language,
      code: input.code,
      codeLength: Buffer.byteLength(input.code, 'utf8'),
            submitMethod: input.submitMethod,
      problemInternalId: String(input.contestProblem.Problem.id),
      submitScope: 'contest',
      // A contest submission must execute the immutable slot captured on the
      // contest problem.  Hard-coding STABLE here would silently run an
      // EVOLVING snapshot against the wrong dataset after the contest has
      // been fixed.
      testSetSlot: input.contestProblem.testSetSlot || 'STABLE',
      testSetGraphHash: input.contestProblem.testSetGraphHash || null,
      testSetFencingToken: input.contestProblem.testSetFencingToken || null,
      judgeConfigHash: input.contestProblem.testSetJudgeConfigHash || null,
      inputFilename: input.inputFilename || null,
      outputFilename: input.outputFilename || null,
      ioAdapterVersion: input.ioAdapterVersion ?? 1,
      ...canonicalContestIdentity,
      isGlobalVisible: false,
      ...(input.createdAt ? { createdAt: input.createdAt, updatedAt: input.createdAt } : {}),
      ...(input.sourceId ? { sourceId: input.sourceId, submitSource: 'demo_scenario' } : {}),
  }, {
    requestedBy: String(input.userId),
    afterSubmissionCreated: (tx, created) => lockRatingParticipantTx(tx, input.contest, String(input.userId), created.createdAt),
  })
  if (input.contestProblem.Problem.platform === 'carits') {
    return prisma.submission.update({ where: { id: submission.id }, data: { ojRemoteId: submission.id.toString() } })
  }
  return submission
}
