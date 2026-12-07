import crypto from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'

export function qualificationHash(value: unknown): string {
  const canonical = (item: unknown): string => Array.isArray(item) ? `[${item.map(canonical).join(',')}]`
    : item && typeof item === 'object' ? `{${Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(',')}}`
    : JSON.stringify(item)
  return crypto.createHash('sha256').update(canonical(value)).digest('hex')
}

export function normalizeQualificationDependencies(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const copy = { ...(value as Record<string, unknown>) }
  delete copy.contentHash
  return copy
}

export function qualificationDependenciesMatch(left: unknown, right: unknown) {
  return qualificationHash(normalizeQualificationDependencies(left)) === qualificationHash(normalizeQualificationDependencies(right))
}

/** 发布、资格和真实执行共同使用的资产身份；不把可变的最新版本当作历史证据。 */
export async function captureQualificationDependencies(problemId: number, db: Prisma.TransactionClient = prisma) {
  const [problem, config, slots, cross] = await Promise.all([
    db.problem.findUnique({ where: { id: problemId }, select: { judgeConfig: true, timeLimit: true, memoryLimit: true, allowedLanguages: true, problemType: true, ojBindings: true } }),
    db.problemHackConfig.findUnique({ where: { problemId }, select: { enabled: true, revision: true, standardProgramVersionId: true, validatorProgramVersionId: true, classifierProgramVersionId: true } }),
    db.problemTestSetSlot.findMany({ where: { problemId }, orderBy: { slot: 'asc' }, select: { slot: true, graphHash: true, judgeConfigHash: true, datasetManifestHash: true, fencingToken: true, writerGateClosed: true } }),
    db.problemStandardCrossCheck.findMany({ where: { problemId, status: 'active' }, orderBy: { orderIndex: 'asc' }, select: { versionId: true, orderIndex: true, policyVersion: true } }),
  ])
  const ids = [...new Set([config?.standardProgramVersionId, config?.validatorProgramVersionId, config?.classifierProgramVersionId, ...cross.map(item => String(item.versionId))].filter(Boolean).map(Number))]
  const versions = await db.problemJudgeProgramVersion.findMany({ where: { id: { in: ids }, problemId: String(problemId) }, orderBy: { id: 'asc' },
    select: { id: true, source: true, sourceSha256: true, compileStatus: true, lifecycleStatus: true, Program: { select: { kind: true, status: true, currentVersionId: true } } } })
  return { config, slots, cross,
    versions: versions.map(({ source, ...version }) => ({ ...version, actualSourceSha256: crypto.createHash('sha256').update(source).digest('hex') })) }
}
