import yaml from 'js-yaml'
import { prisma } from '../../prisma'
import { legacySubmissionIoSuggestion, normalizeSubmissionIo, SubmissionIoError, type SubmissionIo } from '../judge/domain/submission-io'

export class ContestSubmissionIoUnavailableError extends Error {
  readonly statusCode = 409
  readonly code = 'CONTEST_IO_SNAPSHOT_UNAVAILABLE'
  constructor() { super('比赛题目的输入输出配置暂不可用，请联系比赛管理员') }
}

export function parseContestSubmissionIo(value: unknown): SubmissionIo {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !('inputFilename' in value) || !('outputFilename' in value)
    || Object.keys(value).some(key => !['inputFilename', 'outputFilename'].includes(key))) {
    throw new SubmissionIoError('INVALID_SUBMISSION_IO', '请完整设置比赛题目的输入和输出方式')
  }
  const io = normalizeSubmissionIo(value)
  return { inputFilename: io.inputFilename, outputFilename: io.outputFilename }
}

// 调用者先校验比赛访问权限；旧比赛只能从仍匹配冻结摘要的槽位读取默认 IO。
export async function getContestSubmissionIo(format: string, contestProblemId: number): Promise<SubmissionIo | null> {
  if (format !== 'oi') return null
  const problem = await prisma.contestProblem.findUniqueOrThrow({ where: { id: contestProblemId } })
  if (problem.submissionIo !== null) return parseContestSubmissionIo(problem.submissionIo)
  if (!problem.canonicalProblemId) throw new ContestSubmissionIoUnavailableError()
  const slot = await prisma.problemTestSetSlot.findUnique({
    where: { problemId_slot: { problemId: problem.canonicalProblemId, slot: problem.testSetSlot } },
  })
  if (!slot || slot.fencingToken !== problem.testSetFencingToken
    || slot.graphHash !== problem.testSetGraphHash || slot.judgeConfigHash !== problem.testSetJudgeConfigHash) {
    throw new ContestSubmissionIoUnavailableError()
  }
  const legacy = legacySubmissionIoSuggestion(yaml.load(slot.judgeConfig || '{}'))
  return { inputFilename: legacy?.inputFilename || null, outputFilename: legacy?.outputFilename || null }
}
