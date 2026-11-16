import { PrismaClient, ProblemJudgeHomeDataStatus, TestdataInventorySnapshotStatus } from '@prisma/client'

const prisma = new PrismaClient()
const args = new Set(process.argv.slice(2))
const problemArg = process.argv.slice(2).find((value, index, values) => value === '--problem-id' ? Boolean(values[index + 1]) : false)
const problemId = problemArg ? Number(process.argv[process.argv.indexOf(problemArg) + 1]) : undefined

type Issue = { problemId: number; code: string; detail?: string }

type InventoryEntry = { filename: string; size: number; sha256: string }

function compareCurrentInventory(
  files: Array<{ filename: string; size: number; sha256: string | null }>,
  entries: InventoryEntry[],
) {
  const dbByName = new Map(files.map(file => [file.filename, file]))
  const inventoryByName = new Map(entries.map(entry => [entry.filename, entry]))
  const issues: Array<{ code: string; detail: string }> = []
  for (const entry of entries) {
    const file = dbByName.get(entry.filename)
    if (!file) {
      issues.push({ code: 'INVENTORY_FILE_WITHOUT_DATABASE_ROW', detail: entry.filename })
      continue
    }
    if (file.size !== entry.size || file.sha256 !== entry.sha256) {
      issues.push({ code: 'INVENTORY_DATABASE_METADATA_MISMATCH', detail: entry.filename })
    }
  }
  for (const file of files) {
    if (!inventoryByName.has(file.filename)) issues.push({ code: 'DATABASE_FILE_OUTSIDE_INVENTORY', detail: file.filename })
  }
  return issues
}

async function inspect() {
  const problems = await prisma.problem.findMany({ where: problemId ? { id: problemId } : undefined, select: { id: true } })
  const issues: Issue[] = []
  const blockingIssues: Issue[] = []
  const summary = {
    problems: problems.length,
    files: 0,
    objects: 0,
    missingObjects: 0,
    testcaseMismatches: 0,
    inventoryMismatches: 0,
    invalidHomes: 0,
  }
  for (const problem of problems) {
    const [files, objects, testcases, home] = await Promise.all([
      prisma.testdataFile.findMany({ where: { problemId: problem.id }, select: { id: true, filename: true, size: true, sha256: true } }),
      prisma.testdataObject.findMany({ where: { problemId: problem.id }, select: { sha256: true, size: true } }),
      prisma.problemTestcase.findMany({ where: { problemId: problem.id }, select: { inputFileId: true, outputFileId: true, inputSha256: true, outputSha256: true } }),
      prisma.problemJudgeHome.findUnique({ where: { problemId: problem.id }, select: {
        dataState: true,
        currentInventorySnapshotId: true,
        CurrentInventory: { select: { id: true, status: true, complete: true, Entries: { select: { filename: true, size: true, sha256: true } } } },
      } }),
    ])
    summary.files += files.length; summary.objects += objects.length
    const objectByHash = new Map(objects.map(object => [object.sha256, object.size]))
    for (const file of files) {
      if (!file.sha256) continue
      const size = objectByHash.get(file.sha256)
      if (size === undefined) { summary.missingObjects++; const issue = { problemId: problem.id, code: 'OBJECT_MISSING', detail: file.filename }; issues.push(issue); if (home?.dataState === ProblemJudgeHomeDataStatus.READY) blockingIssues.push(issue); continue }
      if (size !== file.size) { const issue = { problemId: problem.id, code: 'OBJECT_SIZE_MISMATCH', detail: file.filename }; issues.push(issue); blockingIssues.push(issue) }
    }
    const fileById = new Map(files.map(file => [file.id, file.sha256]))
    for (const testcase of testcases) if (testcase.inputSha256 !== fileById.get(testcase.inputFileId) || testcase.outputSha256 !== fileById.get(testcase.outputFileId)) {
      summary.testcaseMismatches++; const issue = { problemId: problem.id, code: 'TESTCASE_SHA_MISMATCH', detail: `${testcase.inputFileId}/${testcase.outputFileId}` }; issues.push(issue); if (home?.dataState === ProblemJudgeHomeDataStatus.READY) blockingIssues.push(issue)
    }
    if (home?.dataState === ProblemJudgeHomeDataStatus.READY) {
      if (!home.currentInventorySnapshotId || !home.CurrentInventory || home.CurrentInventory.id !== home.currentInventorySnapshotId
        || home.CurrentInventory.status !== TestdataInventorySnapshotStatus.VERIFIED || !home.CurrentInventory.complete) {
        summary.invalidHomes++
        const issue = { problemId: problem.id, code: 'READY_WITHOUT_VERIFIED_INVENTORY' }
        issues.push(issue)
        blockingIssues.push(issue)
      }
    }
    if (home?.CurrentInventory?.status === TestdataInventorySnapshotStatus.VERIFIED && home.CurrentInventory.complete) {
      const inventoryIssues = compareCurrentInventory(files, home.CurrentInventory.Entries)
      for (const item of inventoryIssues) {
        summary.inventoryMismatches++
        const issue = { problemId: problem.id, code: item.code, detail: item.detail }
        issues.push(issue)
        if (home.dataState === ProblemJudgeHomeDataStatus.READY) blockingIssues.push(issue)
      }
    }
  }
  return { summary, issues, blockingIssues }
}

async function apply(problem: number) {
  if (!Number.isSafeInteger(problem) || problem <= 0) throw new Error('--apply requires --problem-id <id>')
  if (!args.has('--backup-confirmed')) throw new Error('--apply requires --backup-confirmed after an external database backup')
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${problem} AS text), 0))`
    const home = await tx.problemJudgeHome.findUnique({ where: { problemId: problem }, include: { CurrentInventory: { include: { Entries: true } } } })
    if (!home?.CurrentInventory || home.CurrentInventory.status !== TestdataInventorySnapshotStatus.VERIFIED || !home.CurrentInventory.complete) throw new Error('VERIFIED_INVENTORY_REQUIRED')
    const files = await tx.testdataFile.findMany({ where: { problemId: problem } })
    const byName = new Map(files.map(file => [file.filename, file]))
    for (const entry of home.CurrentInventory.Entries) {
      const file = byName.get(entry.filename)
      if (!file || file.size !== entry.size || file.sha256 !== entry.sha256) throw new Error(`INVENTORY_DB_MISMATCH:${entry.filename}`)
      await tx.testdataObject.upsert({ where: { problemId_sha256: { problemId: problem, sha256: entry.sha256 } }, update: { size: entry.size, storageKey: `judge-local/${entry.sha256}` }, create: { problemId: problem, sha256: entry.sha256, size: entry.size, storageKey: `judge-local/${entry.sha256}` } })
    }
    await tx.problemJudgeHome.update({ where: { problemId: problem }, data: { dataState: 'READY', dataStatus: 'READY', dataErrorCode: null } })
    return { problemId: problem, snapshotId: home.CurrentInventory.id, applied: home.CurrentInventory.Entries.length }
  })
}

async function main() {
  try {
    if (args.has('--apply')) {
      console.log(JSON.stringify(await apply(problemId), null, 2))
      return
    }
    const result = await inspect()
    console.log(JSON.stringify(result, null, 2))
    if (args.has('--strict') && result.blockingIssues.length) process.exitCode = 2
  } finally { await prisma.$disconnect() }
}

void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })

