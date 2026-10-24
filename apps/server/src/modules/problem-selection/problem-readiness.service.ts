import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { findAccessibleProblem } from '../problem/problem.access'
import { getLocalJudgeReadiness } from '../problem/problem.judge-readiness.service'

export type ProblemReadinessStatus = 'ready' | 'pending' | 'not_ready'
export type ProblemReadinessSummary = {
  problemId: number
  status: ProblemReadinessStatus
  reasonCodes: string[]
  message: string
  checkedAt: string
}

const reasonMessages: Record<string, string> = {
  PROBLEM_NOT_PUBLISHED: '题目尚未发布，暂不能用于教学',
  STABLE_SLOT_MISSING: '缺少正式测试数据',
  TESTDATA_EMPTY: '正式测试数据为空',
  TESTDATA_FILE_MISSING: '正式测试数据文件不完整',
  TESTDATA_HASH_MISMATCH: '正式测试数据校验失败',
  JUDGE_CONFIG_INVALID: '评测配置无效',
  SCORING_INVALID: '评分规则无效',
  JUDGE_HOME_NOT_READY: '评测环境尚未就绪',
  JUDGE_NODE_OFFLINE: '评测节点暂不可用',
  STABLE_DATA_CHANGED: '正式数据已变化，请重新检查',
  WRITER_GATE_CLOSED: '测试数据正在更新，请稍后重试',
}

function toReasonCodes(checks: Array<{ code: string; passed: boolean }>, slotExists: boolean) {
  const codes: string[] = []
  if (!slotExists) codes.push('STABLE_SLOT_MISSING')
  for (const check of checks) if (!check.passed) {
    if (check.code === 'CONFIG_VALID') codes.push('JUDGE_CONFIG_INVALID')
    else if (check.code === 'SCORING_VALID') codes.push('SCORING_INVALID')
    else if (check.code === 'TESTDATA_COMPLETE') codes.push('TESTDATA_FILE_MISSING')
    else if (check.code === 'TESTDATA_HOME_READY') codes.push('JUDGE_HOME_NOT_READY')
    else if (check.code === 'JUDGE_HOME_CONNECTED') codes.push('JUDGE_NODE_OFFLINE')
    else if (check.code === 'DATA_UNCHANGED') codes.push('STABLE_DATA_CHANGED')
    else if (check.code === 'CONFIG_REQUIRED') codes.push('STABLE_SLOT_MISSING')
  }
  return [...new Set(codes)]
}

function summary(problemId: number, status: ProblemReadinessStatus, reasonCodes: string[]): ProblemReadinessSummary {
  const message = reasonCodes.length ? reasonCodes.map(code => reasonMessages[code] || '题目暂不可用于教学').join('；') : '题目已通过正式评测检查'
  return { problemId, status, reasonCodes, message, checkedAt: new Date().toISOString() }
}

export async function getProblemReadinessForUser(user: JwtPayload, problemId: number): Promise<ProblemReadinessSummary> {
  const problem = await findAccessibleProblem(user, problemId, 'use')
  if (!problem || problem.status !== 'published') return summary(problemId, 'not_ready', ['PROBLEM_NOT_PUBLISHED'])
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } }, select: { problemId: true } })
  const readiness = await getLocalJudgeReadiness(problemId)
  const reasonCodes = toReasonCodes(readiness.checks, Boolean(slot))
  if (readiness.pending) return summary(problemId, 'pending', ['WRITER_GATE_CLOSED', ...reasonCodes.filter(code => code !== 'STABLE_DATA_CHANGED')])
  if (!readiness.ready || reasonCodes.length) return summary(problemId, 'not_ready', reasonCodes.length ? reasonCodes : ['JUDGE_CONFIG_INVALID'])
  return summary(problemId, 'ready', [])
}

export async function getProblemReadinessBatch(user: JwtPayload, problemIds: number[]) {
  const output: ProblemReadinessSummary[] = []
  for (let index = 0; index < problemIds.length; index += 4) {
    const batch = problemIds.slice(index, index + 4)
    output.push(...await Promise.all(batch.map(problemId => getProblemReadinessForUser(user, problemId))))
  }
  return output
}
