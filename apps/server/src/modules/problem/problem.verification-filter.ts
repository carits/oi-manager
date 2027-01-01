import { Prisma } from '@prisma/client'
import { INTERACTIVE_STD_PREFLIGHT_CAPABILITY, STD_FIXTURE_CHECKER_CAPABILITY } from '@carits/oi-manager-judge-protocol'
import { executionHomePredicate, verificationHomeRequired, type JudgeExecutionSession } from '../judge/application/judge-home-execution.service'
import { verificationClaimLimit } from './problem.verification-recovery'

export function verificationCutoff() {
  const minCreatedAtText = process.env.JUDGE_PROGRAM_VERIFICATION_MIN_CREATED_AT?.trim()
  const minCreatedAt = minCreatedAtText ? new Date(minCreatedAtText) : null
  if (minCreatedAtText && Number.isNaN(minCreatedAt?.getTime())) throw new Error('JUDGE_PROGRAM_VERIFICATION_MIN_CREATED_AT_INVALID')
  return minCreatedAt
}

export function verificationFilter(judgeId: string, session?: JudgeExecutionSession) {
  const requiresHome = verificationHomeRequired(session)
  if (session && (judgeId !== session.judgeId || !session.languages.length)) return Prisma.sql`WHERE false`
  const minCreatedAt = verificationCutoff()
  const supportsInteractivePreflight = session?.capabilities?.includes(INTERACTIVE_STD_PREFLIGHT_CAPABILITY)
  const supportsFixtureChecker = session?.capabilities?.includes(STD_FIXTURE_CHECKER_CAPABILITY)
  return Prisma.sql`
    WHERE job.status = 'queued'
        AND job."attemptCount" < ${verificationClaimLimit}
        AND job.mode IN ('compile', 'preflight')
      ${supportsInteractivePreflight ? Prisma.empty : Prisma.sql`AND (job.report #>> '{verificationEvidence,interactiveConfigSha256}') IS NULL`}
      ${supportsFixtureChecker ? Prisma.empty : Prisma.sql`AND (job.report #>> '{verificationEvidence,checkerConfigSha256}') IS NULL`}
      ${requiresHome ? executionHomePredicate({ problem: Prisma.sql`job."problemId"`, judgeId, session, requireHome: true, language: Prisma.sql`version.language` }) : session ? Prisma.sql`AND version.language = ANY(${[...session.languages]}::text[])` : Prisma.empty}
      ${minCreatedAt ? Prisma.sql`AND job."createdAt" >= ${minCreatedAt}` : Prisma.empty}
  `
}
