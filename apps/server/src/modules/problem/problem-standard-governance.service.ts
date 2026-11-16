import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../prisma'
import { invalidateProblemDataStatusProjection } from './problem-data-status-projection.service'
import { requireProgramCapability, JudgeProgramError, updateJudgeProgram } from './problem.judge-program.service'

function problemNumber(value: string) {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new JudgeProgramError(404, 'PROBLEM_NOT_FOUND', '题目不存在')
  return id
}

async function readRevision(problemId: number) {
  const config = await prisma.problemHackConfig.findUnique({ where: { problemId }, select: { revision: true } })
  if (!config) throw new JudgeProgramError(409, 'JUDGE_CONFIG_NOT_READY', '题目尚未初始化评测配置')
  return config.revision
}

async function listChecksInternal(problemId: number) {
  const config = await prisma.problemHackConfig.findUnique({ where: { problemId }, select: { revision: true } })
  if (!config) return { revision: 0, checks: [] }
  const checks = await prisma.problemStandardCrossCheck.findMany({
    where: { problemId, status: 'active' },
    include: { Program: { select: { name: true } }, Version: { select: { versionNumber: true, sourceSha256: true } } },
    orderBy: { orderIndex: 'asc' },
  })
  return {
    revision: config.revision,
    checks: checks.map(item => ({
      id: item.id, problemId: item.problemId, programId: item.programId, versionId: item.versionId,
      orderIndex: item.orderIndex, policyVersion: item.policyVersion, status: item.status,
      createdBy: item.createdBy, createdAt: item.createdAt, updatedAt: item.updatedAt,
      programName: item.Program.name, versionNumber: item.Version.versionNumber, sourceSha256: item.Version.sourceSha256,
    })),
  }
}

export async function listStandardCrossChecks(user: JwtPayload, problemId: string) {
  await requireProgramCapability(user, problemId, 'program.review.read.mine')
  return listChecksInternal(problemNumber(problemId))
}

async function validateStandardVersions(problemId: number, versionIds: number[]) {
  const versions = await prisma.problemJudgeProgramVersion.findMany({
    where: { id: { in: versionIds }, problemId: String(problemId) },
    include: { Program: true },
  })
  if (versions.length !== versionIds.length) throw new JudgeProgramError(400, 'STANDARD_VERSION_INVALID', '交叉校验版本不存在或不属于当前题目')
  const primary = await prisma.problemHackConfig.findUnique({ where: { problemId }, select: { standardProgramVersionId: true } })
  for (const version of versions) {
    if (version.Program.kind !== 'standard' || version.Program.problemId !== problemId || version.Program.status !== 'active') throw new JudgeProgramError(409, 'STANDARD_VERSION_INVALID', '交叉校验只能选择启用中的 Standard 程序')
    if (String(version.id) === primary?.standardProgramVersionId) throw new JudgeProgramError(409, 'STANDARD_CROSS_CHECK_PRIMARY', '主 Standard 不能同时作为交叉校验版本')
    if (version.compileStatus !== 'passed' || !['active', 'verified'].includes(version.lifecycleStatus)) throw new JudgeProgramError(409, 'STANDARD_VERSION_NOT_READY', '交叉校验版本必须已编译并完成协议预检')
    if (version.Program.currentVersionId === String(version.id)) throw new JudgeProgramError(409, 'STANDARD_CROSS_CHECK_PRIMARY', '当前主 Standard 不能作为交叉校验版本')
  }
}

export async function setStandardCrossChecks(input: { user: JwtPayload; problemId: string; versionIds: number[]; expectedRevision: number }) {
  await requireProgramCapability(input.user, input.problemId, 'program.activate')
  const problemId = problemNumber(input.problemId)
  const versionIds = [...new Set(input.versionIds)]
  if (versionIds.length > 2) throw new JudgeProgramError(422, 'STANDARD_CROSS_CHECK_LIMIT', '最多配置两个交叉校验 Standard')
  await readRevision(problemId)
  await validateStandardVersions(problemId, versionIds)
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-standard-governance:${problemId}`}, 0)) IS NULL AS locked`
    const config = await tx.problemHackConfig.findUnique({ where: { problemId }, select: { id: true, revision: true, standardProgramVersionId: true } })
    if (!config) throw new JudgeProgramError(409, 'JUDGE_CONFIG_NOT_READY', '题目尚未初始化评测配置')
    if (config.revision !== input.expectedRevision) throw new JudgeProgramError(409, 'JUDGE_ASSET_REVISION_CONFLICT', '评测程序配置已被修改，请刷新后重试')
    if (versionIds.some(id => String(id) === config.standardProgramVersionId)) throw new JudgeProgramError(409, 'STANDARD_CROSS_CHECK_PRIMARY', '主 Standard 不能同时作为交叉校验版本')
    const currentVersions = await tx.problemJudgeProgramVersion.findMany({ where: { id: { in: versionIds }, problemId: String(problemId) }, include: { Program: { select: { kind: true, problemId: true, status: true, currentVersionId: true } } } })
    if (currentVersions.length !== versionIds.length || currentVersions.some(version => version.Program.kind !== 'standard' || version.Program.problemId !== problemId || version.Program.status !== 'active' || version.Program.currentVersionId === String(version.id) || version.compileStatus !== 'passed' || !['active', 'verified'].includes(version.lifecycleStatus))) {
      throw new JudgeProgramError(409, 'STANDARD_VERSION_NOT_READY', '交叉校验版本在保存前已变化，请刷新后重试')
    }
    await tx.problemStandardCrossCheck.deleteMany({ where: { problemId } })
    for (const [orderIndex, versionId] of versionIds.entries()) {
      const version = await tx.problemJudgeProgramVersion.findUnique({ where: { id: versionId }, select: { programId: true } })
      if (!version) throw new JudgeProgramError(400, 'STANDARD_VERSION_INVALID', '交叉校验版本不存在')
      await tx.problemStandardCrossCheck.create({ data: { problemId, programId: version.programId, versionId, orderIndex, createdBy: String(input.user.userId) } })
    }
    await tx.problemHackConfig.update({ where: { id: config.id }, data: { revision: { increment: 1 }, updatedBy: String(input.user.userId) } })
  })
  await invalidateProblemDataStatusProjection(problemId, undefined, 'JUDGE_STANDARD_GOVERNANCE_CHANGED').catch(() => undefined)
  return listChecksInternal(problemId)
}

export async function switchPrimaryStandard(input: { user: JwtPayload; problemId: string; programId: string | number; versionId: string | number; expectedRevision: number }) {
  const result = await updateJudgeProgram({
    user: input.user, problemId: input.problemId, programId: String(input.programId),
    currentVersionId: String(input.versionId), expectedRevision: input.expectedRevision,
  })
  // A primary can never remain a secondary check. The next explicit set call
  // can choose replacements; removing it here keeps the invariant immediate.
  const problemId = problemNumber(input.problemId)
  await prisma.problemStandardCrossCheck.deleteMany({ where: { problemId, versionId: Number(input.versionId) } })
  return result
}

export type StandardGovernanceError = JudgeProgramError
