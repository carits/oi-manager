import type { JwtPayload } from '@oi-manager/shared'
import { JudgeProgramError, updateJudgeProgram } from './problem.judge-program.service'

export async function switchPrimaryStandard(input: { user: JwtPayload; problemId: string; programId: string | number; versionId: string | number; expectedRevision: number }) {
  return updateJudgeProgram({
    user: input.user,
    problemId: input.problemId,
    programId: String(input.programId),
    currentVersionId: String(input.versionId),
    expectedRevision: input.expectedRevision,
  })
}

export type StandardGovernanceError = JudgeProgramError
