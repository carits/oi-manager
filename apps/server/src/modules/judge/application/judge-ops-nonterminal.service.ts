import { Prisma, type PrismaClient } from '@prisma/client'

/** All six durable execution lanes. A local consumer map is never a substitute for this query. */
export async function judgeServerNonterminal(database: PrismaClient | Prisma.TransactionClient, judgeId: string) {
  const rows = await database.$queryRaw<Array<{
    submission: bigint; hack: bigint; data_generation: bigint; candidate_evaluation: bigint;
    judge_program_verification: bigint; quality_evaluation_verification: bigint;
  }>>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM "JudgeAttempt" WHERE "judgeId" = ${judgeId}
        AND state IN ('CLAIMED','COMPILING','RUNNING','FINALIZING')) AS submission,
      (SELECT count(*) FROM "ProblemHackAttempt" WHERE "judgeId" = ${judgeId}
        AND status IN ('judging','finalizing')) AS hack,
      (SELECT count(*) FROM "ProblemDataGenerationJob" WHERE "judgeId" = ${judgeId}
        AND status IN ('running','finalizing')) AS data_generation,
      (SELECT count(*) FROM "CandidateEvaluationRun" WHERE "judgeId" = ${judgeId}
        AND status = 'running') AS candidate_evaluation,
      (SELECT count(*) FROM "ProblemJudgeProgramVerificationJob" WHERE "judgeId" = ${judgeId}
        AND status = 'running') AS judge_program_verification,
      (SELECT count(*) FROM "QualityEvaluationJob" WHERE "verificationJudgeId" = ${judgeId}
        AND "verificationStatus" = 'running') AS quality_evaluation_verification
  `)
  if (rows.length !== 1) throw new Error('JUDGE_NONTERMINAL_QUERY_INCOMPLETE')
  const byType = {
    submission: Number(rows[0].submission), hack: Number(rows[0].hack),
    data_generation: Number(rows[0].data_generation), candidate_evaluation: Number(rows[0].candidate_evaluation),
    judge_program_verification: Number(rows[0].judge_program_verification),
    quality_evaluation_verification: Number(rows[0].quality_evaluation_verification),
  }
  if (Object.values(byType).some(count => !Number.isSafeInteger(count) || count < 0))
    throw new Error('JUDGE_NONTERMINAL_COUNT_UNSAFE')
  return { byType, total: Object.values(byType).reduce((sum, count) => sum + count, 0) }
}
