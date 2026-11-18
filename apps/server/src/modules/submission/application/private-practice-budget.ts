import yaml from 'js-yaml'
import type { Prisma } from '@prisma/client'
import {
  EvaluationBudgetError,
  reserveEvaluationCreditsInTransaction,
  usageCredits,
} from '../../problem/problem.evaluation-budget.service'

function caseTimeMs(limit: string | null, fallback: number) {
  if (!limit) return fallback
  const parsed = /^(\d+(?:\.\d+)?)\s*(ms|s)?$/i.exec(limit.trim())
  if (!parsed) throw new EvaluationBudgetError(422, 'PRACTICE_TIME_LIMIT_INVALID', '请先核对测试点时间限制')
  return Math.max(1, Math.ceil(Number(parsed[1]) * (parsed[2]?.toLowerCase() === 's' ? 1000 : 1)))
}

export async function reservePrivatePracticeCredits(
  tx: Prisma.TransactionClient,
  submission: { id: number; userId: number },
  problem: { id: number; timeLimit: number | null; judgeConfig: string | null },
  runNumber = 1,
) {
  const points = await tx.problemTestSetSlotCase.findMany({
    where: { problemId: problem.id, slot: 'STABLE' },
    select: { time: true },
  })
  if (!points.length) throw new EvaluationBudgetError(422, 'PRACTICE_NO_TESTS', '请先应用评测数据')
  const slot = await tx.problemTestSetSlot.findUniqueOrThrow({
    where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } },
    select: { judgeConfig: true },
  })
  const config = yaml.load(slot.judgeConfig || problem.judgeConfig || '{}') as { time?: string | number } | null
  const fallback = caseTimeMs(config?.time == null ? null : String(config.time), Math.max(1, problem.timeLimit || 1000))
  const cpuMs = points.reduce((sum, p) => sum + caseTimeMs(p.time, fallback), 0)
  await reserveEvaluationCreditsInTransaction(tx, {
    userId: submission.userId,
    taskType: 'private_practice',
    taskId: [submission.id, runNumber].join('/'),
    manager: false,
    freeOnly: true,
    credits: usageCredits({ executions: points.length, cpuMs, generatedBytes: 0 }),
  })
}
