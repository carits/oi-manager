/**
 * Queue and (optionally) publish official generator data for platform problems
 * that have no logical testdata files.
 *
 * This is deliberately a plan/apply tool.  It uses the same domain service as
 * the HTTP route, so it does not insert generation jobs or testdata rows by
 * hand.  The default action is read-only; --apply is required to create jobs.
 * --watch may be used with --apply to promote only jobs whose every generated
 * case passed generator, validator, standard, and checker self-validation.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import process from 'node:process'
import dotenv from 'dotenv'

type ProgramVersion = {
  id: number
  programId: number
  problemId: string
  language: string
  protocol: string
  protocolConfig: unknown
  compileStatus: string
  lifecycleStatus: string
}

type Candidate = {
  problemId: number
  platform: string
  externalProblemId: string
  title: string
  generator: ProgramVersion
  standard: ProgramVersion
  validator: ProgramVersion
  cases: Array<{ name: string; args: string[]; profile?: string; params?: Record<string, unknown> }>
  existing: Array<{ id: number; status: string }>
}

const arg = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const has = (name: string) => process.argv.includes(name)
const envFile = arg('--env-file')
if (envFile) dotenv.config({ path: envFile, override: false })

const apply = has('--apply')
const watch = has('--watch')
const limit = Number(arg('--limit') || 0)
const onlyProblem = Number(arg('--problem-id') || 0)
const intervalMs = Math.max(2_000, Number(arg('--interval-ms') || 5_000))
const maxActive = Math.max(1, Number(arg('--active-window') || 8))
const actor = {
  userId: Number(arg('--user-id') || 4),
  accountRole: 'platform_admin' as const,
  username: 'platform_admin',
  workspaceMode: 'work' as const,
}

function profileCases(protocol: string, config: unknown) {
  if (protocol !== 'oj.generator/v1') {
    return [{ name: 'default', args: [] }]
  }
  const profiles = config && typeof config === 'object' && !Array.isArray(config)
    ? (config as { profiles?: unknown }).profiles
    : undefined
  if (!Array.isArray(profiles) || profiles.length === 0 || profiles.length > 50) return null
  const result: Candidate['cases'] = []
  const seen = new Set<string>()
  for (const value of profiles) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const item = value as { id?: unknown; params?: unknown }
    const id = String(item.id || '').trim()
    if (!id || seen.has(id)) return null
    seen.add(id)
    const params = item.params && typeof item.params === 'object' && !Array.isArray(item.params)
      ? item.params as Record<string, unknown>
      : {}
    result.push({ name: `profile-${id}`.slice(0, 80), args: [], profile: id, params })
  }
  return result
}

async function loadCandidates() {
  const { prisma } = await import('../src/prisma')
  const problems = await prisma.problem.findMany({
    where: {
      libraryScope: 'platform',
      status: { not: 'archived' },
      targetPendingTransferId: null,
      migratedToProblemId: null,
      TestdataFile: { none: {} },
      ...(onlyProblem > 0 ? { id: onlyProblem } : {}),
    },
    select: { id: true, platform: true, problemId: true, title: true },
    orderBy: { id: 'asc' },
  })
  const ids = problems.map(item => item.id)
  if (!ids.length) return { prisma, candidates: [] as Candidate[], skipped: [] as unknown[] }
  const programs = await prisma.problemJudgeProgram.findMany({
    where: { problemId: { in: ids }, status: 'active', kind: { in: ['generator', 'standard', 'validator'] }, currentVersionId: { not: null } },
    select: { problemId: true, kind: true, currentVersionId: true },
  })
  const versionIds = [...new Set(programs.map(item => Number(item.currentVersionId)).filter(Number.isSafeInteger))]
  const versions = await prisma.problemJudgeProgramVersion.findMany({
    where: { id: { in: versionIds }, compileStatus: 'passed', lifecycleStatus: 'active' },
    select: { id: true, programId: true, problemId: true, language: true, protocol: true, protocolConfig: true, compileStatus: true, lifecycleStatus: true },
  })
  const versionById = new Map(versions.map(item => [item.id, item as ProgramVersion]))
  const byProblemKind = new Map<string, ProgramVersion>()
  for (const program of programs) {
    const version = versionById.get(Number(program.currentVersionId))
    if (version) byProblemKind.set(`${program.problemId}:${program.kind}`, version)
  }
  const existing = await prisma.problemDataGenerationJob.findMany({
    where: { problemId: { in: ids } },
    select: { id: true, problemId: true, status: true },
    orderBy: { id: 'desc' },
  })
  const jobsByProblem = new Map<number, Array<{ id: number; status: string }>>()
  for (const job of existing) jobsByProblem.set(job.problemId, [...(jobsByProblem.get(job.problemId) || []), { id: job.id, status: job.status }])
  const candidates: Candidate[] = []
  const skipped: Array<{ problemId: number; reason: string }> = []
  for (const problem of problems) {
    const generator = byProblemKind.get(`${problem.id}:generator`)
    const standard = byProblemKind.get(`${problem.id}:standard`)
    const validator = byProblemKind.get(`${problem.id}:validator`)
    if (!generator || !standard || !validator) { skipped.push({ problemId: problem.id, reason: 'missing active compiled generator/standard/validator' }); continue }
    const cases = profileCases(generator.protocol, generator.protocolConfig)
    if (!cases) { skipped.push({ problemId: problem.id, reason: 'invalid or oversized generator protocol profiles' }); continue }
    candidates.push({ problemId: problem.id, platform: problem.platform, externalProblemId: problem.problemId, title: problem.title, generator, standard, validator, cases, existing: jobsByProblem.get(problem.id) || [] })
  }
  return { prisma, candidates, skipped }
}

function activeJob(candidate: Candidate) {
  return candidate.existing.find(item => ['queued', 'running', 'finalizing', 'promotion_pending'].includes(item.status))
}

async function createJobs(candidates: Candidate[], create: (input: any) => Promise<any>) {
  const created: Array<{ problemId: number; jobId: string; cases: number }> = []
  const skipped: Array<{ problemId: number; reason: string }> = []
  for (const candidate of candidates) {
    const active = activeJob(candidate)
    if (active) { skipped.push({ problemId: candidate.problemId, reason: `active job ${active.id}/${active.status}` }); continue }
    const latest = candidate.existing[0]
    if (latest?.status === 'completed' || latest?.status === 'promoted') {
      skipped.push({ problemId: candidate.problemId, reason: `job ${latest.id}/${latest.status} requires inspection or promotion` }); continue
    }
    try {
      const result = await create({
        user: actor,
        problemId: candidate.problemId,
        body: {
          sourceMode: 'generator',
          generatorVersionId: String(candidate.generator.id),
          standardVersionId: String(candidate.standard.id),
          validatorVersionId: String(candidate.validator.id),
          targetRole: 'official',
          cases: candidate.cases,
        },
      })
      created.push({ problemId: candidate.problemId, jobId: String(result.id), cases: candidate.cases.length })
    } catch (error) {
      skipped.push({ problemId: candidate.problemId, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { created, skipped }
}

async function promoteCompleted(prisma: any, promote: (input: any) => Promise<any>, jobIds: number[]) {
  if (!jobIds.length) return { promoted: [], pending: [], failed: [] }
  const rows = await prisma.problemDataGenerationJob.findMany({
    where: { id: { in: jobIds }, contribution: false, status: 'completed' },
    orderBy: { id: 'asc' },
    select: { id: true, problemId: true, expectedEvolvingFence: true },
  })
  const promoted: Array<{ problemId: number; jobId: number; status: string }> = []
  const pending: Array<{ problemId: number; jobId: number; reason: string }> = []
  const failed: Array<{ problemId: number; jobId: number; reason: string }> = []
  for (const job of rows) {
    const cases = await prisma.problemDataGenerationCase.findMany({ where: { jobId: job.id }, orderBy: { orderIndex: 'asc' }, select: { id: true, status: true } })
    if (!cases.length || cases.some((item: any) => ['failed', 'rejected'].includes(item.status))) {
      failed.push({ problemId: job.problemId, jobId: job.id, reason: 'one or more generated cases failed validation' })
      continue
    }
    if (cases.some((item: any) => item.status !== 'validated')) {
      pending.push({ problemId: job.problemId, jobId: job.id, reason: 'not every case is validated' })
      continue
    }
    if (!Number.isSafeInteger(job.expectedEvolvingFence)) {
      pending.push({ problemId: job.problemId, jobId: job.id, reason: 'missing evolving fencing token' })
      continue
    }
    try {
      const writer = await promote({ user: actor, problemId: String(job.problemId), jobId: String(job.id), expectedEvolvingFencingToken: job.expectedEvolvingFence, caseIds: cases.map((item: any) => item.id) })
      promoted.push({ problemId: job.problemId, jobId: job.id, status: writer.status })
    } catch (error) {
      pending.push({ problemId: job.problemId, jobId: job.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { promoted, pending, failed }
}

async function waitForBatch(prisma: any, promote: (input: any) => Promise<any>, reconcile: () => Promise<any>, jobIds: number[]) {
  const terminal = new Set<number>()
  const failures: Array<{ problemId: number; jobId: number; reason: string }> = []
  const promotionAttempts = new Map<number, number>()
  while (terminal.size < jobIds.length) {
    await reconcile().catch(() => undefined)
    const promotion = await promoteCompleted(prisma, promote, jobIds)
    for (const item of promotion.promoted) terminal.add(item.jobId)
    for (const item of promotion.failed) { terminal.add(item.jobId); failures.push(item) }
    const rows = await prisma.problemDataGenerationJob.findMany({
      where: { id: { in: jobIds } },
      select: { id: true, problemId: true, status: true, errorCode: true, errorMessage: true },
    })
    for (const row of rows) {
      if (terminal.has(row.id)) continue
      if (row.status === 'promoted') { terminal.add(row.id); continue }
      if (['failed', 'cancelled'].includes(row.status)) {
        terminal.add(row.id)
        failures.push({ problemId: row.problemId, jobId: row.id, reason: row.errorMessage || row.errorCode || row.status })
        continue
      }
      if (row.status === 'promotion_pending') {
        const attempts = (promotionAttempts.get(row.id) || 0) + 1
        promotionAttempts.set(row.id, attempts)
        if (attempts > 120) {
          terminal.add(row.id)
          failures.push({ problemId: row.problemId, jobId: row.id, reason: 'promotion_pending timeout' })
        }
      }
    }
    console.log(JSON.stringify({ batch: jobIds, terminal: terminal.size, total: jobIds.length, promoted: promotion.promoted, failed: [...promotion.failed, ...failures] }, null, 2))
    if (terminal.size >= jobIds.length) break
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  return { failures }
}

async function main() {
  if (!envFile) throw new Error('必须显式指定 --env-file')
  const inventory = await loadCandidates()
  const { prisma, candidates, skipped } = inventory
  try {
    const selected = limit > 0 ? candidates.slice(0, limit) : candidates
    const summary = {
      mode: apply ? (watch ? 'apply+watch' : 'apply') : 'plan',
      totalNoFileWithAssets: candidates.length,
      selected: selected.length,
      skippedWithoutAssetsOrProfiles: skipped.length,
      sample: selected.slice(0, 20).map(item => ({ problemId: item.problemId, platform: item.platform, externalProblemId: item.externalProblemId, title: item.title, generatorVersionId: item.generator.id, standardVersionId: item.standard.id, validatorVersionId: item.validator.id, cases: item.cases.map(value => value.profile || value.name) })),
    }
    console.log(JSON.stringify(summary, null, 2))
    if (!apply) return
    const { createDataGenerationJob, promoteDataGenerationJob, reconcileDataGenerationWriters } = await import('../src/modules/problem/problem.data-generation.service')
    const allCreated: Array<{ problemId: number; jobId: string; cases: number }> = []
    const allSkipped: Array<{ problemId: number; reason: string }> = [...skipped]
    const failures: Array<{ problemId: number; jobId: number; reason: string }> = []
    for (let offset = 0; offset < selected.length; offset += maxActive) {
      const batch = selected.slice(offset, offset + maxActive)
      const created = await createJobs(batch, createDataGenerationJob)
      allCreated.push(...created.created)
      allSkipped.push(...created.skipped)
      console.log(JSON.stringify({ phase: 'queued', offset, batchSize: batch.length, created: created.created, skipped: created.skipped }, null, 2))
      if (watch && created.created.length) {
        const result = await waitForBatch(prisma, promoteDataGenerationJob, reconcileDataGenerationWriters, created.created.map(item => Number(item.jobId)))
        failures.push(...result.failures)
      }
    }
    console.log(JSON.stringify({ created: allCreated.length, skipped: allSkipped.length, failedAfterValidation: failures.length, createdJobs: allCreated, skippedJobs: allSkipped, failures }, null, 2))
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})

