import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { inspectTestdataPairs, testdataFileRole } from '@oi-manager/contracts'
import { getTestdataBlobStore, problemBlobKey } from '../src/modules/storage/blob-store'

/**
 * Testdata names are part of the judge contract.  This script is intentionally
 * deploy-time safe: it takes the same PostgreSQL advisory lock as uploads,
 * stages files before changing names, and refuses to overwrite an unrelated
 * file.  Running it repeatedly is idempotent.
 */

const db = new PrismaClient()
const root = path.resolve(process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata'))
const dataMode = (process.env.JUDGE_DATA_MODE || 'legacy_local').toLowerCase()
const judgeLocalMode = dataMode === 'single_home_local'
// A migrated installation may keep canonical bytes in testdata/<id>/objects/
// while logical TestdataFile names have no local counterpart.  Database names
// are still repaired; physical paths are strict only when explicitly asked.
const physicalMode = process.env.TESTDATA_REPAIR_PHYSICAL !== 'false' && !['replicated', 'single_home_remote', 'single_home_local'].includes(dataMode)
// In single-home mode the canonical bytes are on the assigned Judge, not under
// the API process's TESTDATA_DIR.  Checking that local directory here made the
// deploy repair stop before it could backfill the metadata object index.
const strictPhysical = !judgeLocalMode && process.env.TESTDATA_REPAIR_PHYSICAL === 'strict'
const numericName = /^(?:(input|output|answer)\/)?([1-9][0-9]*)\.([^.]+)$/i
const runId = `${Date.now()}-${crypto.randomUUID()}`

type FileRow = {
  id: number
  problemId: number
  filename: string
  size: number
  sha256: string | null
  uploadedAt: Date
}

type Mapping = { row: FileRow; next: string }
type Moved = { from: string; to: string }

function fail(message: string): never {
  throw new Error(message)
}

function safeRelative(filename: string) {
  const normalized = filename.replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/') || normalized.includes('\0') || normalized.split('/').some(part => !part || part === '.' || part === '..')) {
    fail(`非法测试数据文件名：${filename}`)
  }
  return normalized
}

function problemPath(problemId: number, filename: string) {
  const base = path.resolve(root, String(problemId))
  const resolved = path.resolve(base, safeRelative(filename).split('/').join(path.sep))
  if (!resolved.startsWith(base + path.sep)) fail(`测试数据路径越界：${problemId}/${filename}`)
  return resolved
}

function numericTarget(index: number, filename: string) {
  const normalized = safeRelative(filename)
  const base = path.posix.basename(normalized)
  const dot = base.lastIndexOf('.')
  if (dot <= 0) fail(`旧测试数据缺少扩展名，无法安全编号：${filename}`)
  const first = normalized.split('/')[0].toLowerCase()
  const directory = ['input', 'output', 'answer'].includes(first) ? `${first}/` : ''
  return `${directory}${index}${base.slice(dot).toLowerCase()}`
}

function buildMappings(rows: FileRow[]): Mapping[] {
  const ordered = [...rows].sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime() || a.id - b.id)
  const byName = new Map(ordered.map(row => [row.filename, row]))
  const rowIndex = new Map(ordered.map((row, index) => [row.id, index]))
  const used = new Set<number>()
  const groups: FileRow[][] = []
  const inspected = inspectTestdataPairs(ordered.map(row => row.filename))
  for (const pair of inspected.pairs) {
    const input = byName.get(pair.input)
    const output = byName.get(pair.output)
    if (!input || !output || used.has(input.id) || used.has(output.id)) continue
    used.add(input.id); used.add(output.id)
    groups.push([input, output].sort((a, b) => rowIndex.get(a.id)! - rowIndex.get(b.id)!))
  }
  for (const row of ordered) if (!used.has(row.id)) groups.push([row])
  groups.sort((a, b) => rowIndex.get(a[0].id)! - rowIndex.get(b[0].id)!)
  const mappings: Mapping[] = []
  groups.forEach((group, index) => group.forEach(row => mappings.push({ row, next: numericTarget(index + 1, row.filename) })))
  const seen = new Set<string>()
  for (const item of mappings) {
    const key = item.next.toLowerCase()
    if (seen.has(key)) fail(`编号目标重复：${item.next}`)
    seen.add(key)
  }
  return mappings
}

function walkFiles(dir: string, relative = ''): string[] {
  if (!fs.existsSync(dir)) return []
  const result: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.numeric-repair-') || entry.name === '.staging') continue
    const rel = relative ? `${relative}/${entry.name}` : entry.name
    const absolute = path.join(dir, entry.name)
    if (entry.isDirectory()) result.push(...walkFiles(absolute, rel))
    else if (entry.isFile()) result.push(rel)
  }
  return result
}

async function sha256File(filename: string) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function move(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.renameSync(from, to)
}

function restoreMoves(moves: Moved[]) {
  for (const item of [...moves].reverse()) {
    if (!fs.existsSync(item.to)) continue
    fs.mkdirSync(path.dirname(item.from), { recursive: true })
    if (fs.existsSync(item.from)) fs.rmSync(item.from, { force: true })
    fs.renameSync(item.to, item.from)
  }
}

async function repairProblem(problemId: number, rows: FileRow[], dryRun: boolean) {
  const mappings = judgeLocalMode ? rows.map(row => ({ row, next: row.filename })) : buildMappings(rows)
  const changed = mappings.filter(item => item.row.filename !== item.next)
  const issues: string[] = []
  const home = judgeLocalMode
    ? await db.problemJudgeHome.findUnique({ where: { problemId }, select: { dataStatus: true, dataFileCount: true } })
    : null
  if (judgeLocalMode && (!home || home.dataStatus !== 'READY')) {
    return { problemId, files: rows.length, renamed: 0, quarantined: 0, issues: [], deferred: true }
  }
  // In fixed-judge mode the object index is the source of truth for whether
  // this problem still needs repair.  The Home file count intentionally does
  // not include API-local sample/object rows, so comparing it with every
  // TestdataFile row would defer otherwise healthy problems forever.
  if (judgeLocalMode) {
    const missing = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count
      FROM "TestdataFile" tf
      LEFT JOIN "TestdataObject" o
        ON o."problemId" = tf."problemId" AND o.sha256 = tf.sha256
      WHERE tf."problemId" = ${problemId}
        AND tf.sha256 IS NOT NULL
        AND o.id IS NULL
    `
    if (Number(missing[0]?.count ?? 0n) === 0) {
      return { problemId, files: rows.length, renamed: 0, quarantined: 0, issues: [], deferred: false }
    }
  }
  const hashes = new Map<number, { sha256: string; size: number }>()
  const [testcases, slotCases, groupCases] = await Promise.all([
    db.problemTestcase.findMany({ where: { problemId }, select: { inputFileId: true, outputFileId: true, inputSha256: true, outputSha256: true } }),
    db.problemTestSetSlotCase.findMany({ where: { problemId }, select: { inputName: true, outputName: true, InputObject: { select: { sha256: true, size: true } }, OutputObject: { select: { sha256: true, size: true } } } }),
    db.problemTestSetSlotGroupCase.findMany({ where: { problemId }, select: { inputName: true, outputName: true, InputObject: { select: { sha256: true, size: true } }, OutputObject: { select: { sha256: true, size: true } } } }),
  ])
  const byName = new Map(rows.map(row => [row.filename, row]))
  const remember = (fileId: number | undefined, value: { sha256: string; size: number } | null | undefined) => {
    if (fileId !== undefined && value?.sha256 && /^[a-f0-9]{64}$/i.test(value.sha256)) hashes.set(fileId, { sha256: value.sha256, size: value.size })
  }
  for (const row of rows) if (row.sha256 && /^[a-f0-9]{64}$/i.test(row.sha256)) hashes.set(row.id, { sha256: row.sha256, size: row.size })
  for (const item of testcases) {
    const input = rows.find(row => row.id === item.inputFileId), output = rows.find(row => row.id === item.outputFileId)
    remember(item.inputFileId, item.inputSha256 && input ? { sha256: item.inputSha256, size: input.size } : null)
    remember(item.outputFileId, item.outputSha256 && output ? { sha256: item.outputSha256, size: output.size } : null)
  }
  for (const item of [...slotCases, ...groupCases]) {
    remember(byName.get(item.inputName)?.id, item.InputObject)
    remember(byName.get(item.outputName)?.id, item.OutputObject)
  }
  const staged: Moved[] = []
  const quarantined: Moved[] = []
  const finalized: Moved[] = []
  const problemDir = path.join(root, String(problemId))
  const missingPhysical = physicalMode
    ? mappings.filter(item => !fs.existsSync(problemPath(problemId, item.row.filename)))
    : []
  const movePhysical = physicalMode && missingPhysical.length === 0
  if (strictPhysical && missingPhysical.length) {
    return {
      problemId, files: rows.length, renamed: 0, quarantined: 0,
      issues: missingPhysical.map(item => `缺少物理文件：${problemId}/${item.row.filename}`), deferred: false,
    }
  }

  if (movePhysical) {
    for (const item of mappings) {
      const source = problemPath(problemId, item.row.filename)
      if (!fs.existsSync(source)) issues.push(`缺少物理文件：${problemId}/${item.row.filename}`)
    }
    if (issues.length) return { problemId, files: rows.length, renamed: 0, quarantined: 0, issues }
    if (!dryRun) {
      for (const item of changed) {
        const from = problemPath(problemId, item.row.filename)
        const to = path.join(problemDir, `.numeric-repair-staging-${runId}-${item.row.id}`)
        move(from, to); staged.push({ from, to })
      }
    }
    if (!dryRun) {
      for (const item of mappings) {
        const file = problemPath(problemId, item.next)
        if (fs.existsSync(file) && item.row.filename !== item.next) issues.push(`编号目标仍被占用：${problemId}/${item.next}`)
        if (issues.length) break
      }
    }
    if (issues.length) {
      restoreMoves(staged); restoreMoves(quarantined)
      return { problemId, files: rows.length, renamed: 0, quarantined: 0, issues }
    }
    try {
      if (!dryRun) {
        // Hash the staged content before publishing it.  If hashing or a
        // rename fails, the catch block restores the old physical layout.
        for (const item of mappings) {
          const stagedItem = changed.find(changedItem => changedItem.row.id === item.row.id)
            ? staged.find(moveItem => moveItem.from === problemPath(problemId, item.row.filename))!.to
            : problemPath(problemId, item.next)
          const stat = fs.statSync(stagedItem)
          hashes.set(item.row.id, { sha256: await sha256File(stagedItem), size: stat.size })
        }
        for (const item of changed) {
          const stagedItem = staged.find(moveItem => moveItem.from === problemPath(problemId, item.row.filename))!
          const target = problemPath(problemId, item.next)
          move(stagedItem.to, target); finalized.push({ from: stagedItem.from, to: target })
        }
      }
    } catch (error) {
      restoreMoves(finalized)
      restoreMoves(staged.filter(item => !finalized.some(done => done.from === item.from)))
      restoreMoves(quarantined)
      throw error
    }
  } else if (!dryRun && !physicalMode) {
    for (const item of rows) if (!item.sha256) issues.push(`远端模式无法为旧文件补齐哈希：${problemId}/${item.filename}`)
  }

  if (dryRun) return { problemId, files: rows.length, renamed: changed.length, quarantined: 0, issues, deferred: false }

  // Legacy local mode keeps bytes on the API host.  Make the content-addressed
  // object bytes available before committing their DB rows.  Judge-local mode
  // deliberately stores metadata only; the assigned Judge owns the bytes.
  if (!judgeLocalMode) {
    for (const item of mappings) {
      const hash = hashes.get(item.row.id)
      if (!hash) continue
      const target = problemPath(problemId, item.next)
      if (!fs.existsSync(target)) continue
      const storageKey = `objects/${hash.sha256}`
      await getTestdataBlobStore().put(problemBlobKey(String(problemId), storageKey), fs.readFileSync(target), { ifAbsent: true })
    }
  }

  try {
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${String(problemId)} AS text), 0)) IS NULL AS locked`
      const fresh = await tx.testdataFile.findMany({ where: { problemId }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }] })
      const changedDuringRepair = fresh.length !== rows.length || fresh.some((row, index) => row.id !== rows[index].id || row.filename !== rows[index].filename)
      if (changedDuringRepair && !judgeLocalMode) fail(`修复期间测试数据发生变化，请重试题目 ${problemId}`)
      // A fixed Judge owns the bytes and filenames.  If a pull completed
      // while this repair was running, safely backfill objects for the fresh
      // rows under the same advisory lock instead of aborting the whole run.
      if (changedDuringRepair && judgeLocalMode) {
        for (const row of fresh) {
          if (!row.sha256 || !/^[a-f0-9]{64}$/i.test(row.sha256)) continue
          await tx.testdataObject.upsert({
            where: { problemId_sha256: { problemId, sha256: row.sha256 } },
            update: { size: row.size, storageKey: `judge-local/${row.sha256}` },
            create: { problemId, sha256: row.sha256, size: row.size, storageKey: `judge-local/${row.sha256}` },
          })
        }
        return
      }
      const tempNames = new Map<number, string>()
      for (const item of changed) {
        const temp = `.numeric-repair-${runId}-${item.row.id}.tmp`
        tempNames.set(item.row.id, temp)
        await tx.testdataFile.update({ where: { id: item.row.id }, data: { filename: temp } })
      }
      for (const item of changed) {
        await tx.problemTestSetSlotCase.updateMany({ where: { problemId, inputName: item.row.filename }, data: { inputName: item.next } })
        await tx.problemTestSetSlotCase.updateMany({ where: { problemId, outputName: item.row.filename }, data: { outputName: item.next } })
        await tx.problemTestSetSlotGroupCase.updateMany({ where: { problemId, inputName: item.row.filename }, data: { inputName: item.next } })
        await tx.problemTestSetSlotGroupCase.updateMany({ where: { problemId, outputName: item.row.filename }, data: { outputName: item.next } })
      }
      for (const item of mappings) {
        const hash = hashes.get(item.row.id)
        await tx.testdataFile.update({ where: { id: item.row.id }, data: { ...(item.row.filename !== item.next ? { filename: item.next } : {}), ...(hash ? { sha256: hash.sha256, size: hash.size } : {}) } })
      }
      for (const item of mappings) {
        const hash = hashes.get(item.row.id)
        if (!hash) continue
        await tx.problemTestcase.updateMany({ where: { problemId, inputFileId: item.row.id }, data: { inputSha256: hash.sha256 } })
        await tx.problemTestcase.updateMany({ where: { problemId, outputFileId: item.row.id }, data: { outputSha256: hash.sha256 } })
        const storageKey = judgeLocalMode ? `judge-local/${hash.sha256}` : `objects/${hash.sha256}`
        await tx.testdataObject.upsert({ where: { problemId_sha256: { problemId, sha256: hash.sha256 } }, update: { size: hash.size, storageKey }, create: { problemId, sha256: hash.sha256, size: hash.size, storageKey } })
      }
    }, { timeout: 10 * 60 * 1000, maxWait: 30 * 1000 })
  } catch (error) {
    restoreMoves(finalized)
    restoreMoves(staged.filter(item => !finalized.some(done => done.from === item.from)))
    restoreMoves(quarantined)
    throw error
  }
  return { problemId, files: rows.length, renamed: changed.length, quarantined: quarantined.length, issues, deferred: false }
}

async function checkAll() {
  const rows = await db.testdataFile.findMany({ orderBy: [{ problemId: 'asc' }, { uploadedAt: 'asc' }, { id: 'asc' }] }) as FileRow[]
  const grouped = new Map<number, FileRow[]>()
  for (const row of rows) grouped.set(row.problemId, [...(grouped.get(row.problemId) || []), row])
  const issues: string[] = []
  for (const [problemId, problemRows] of grouped) {
    const indices = new Map<number, Map<'input' | 'output' | 'other', number>>()
    for (const row of problemRows) {
      const match = row.filename.match(numericName)
      // Fixed-judge mode preserves the Judge/source filename (for example
      // problem1.in or hello_world_empty.in).  Those names are valid there;
      // only legacy local mode requires the historical numeric contract.
      if (!match) { if (!judgeLocalMode) issues.push(`非数字文件名：${problemId}/${row.filename}`); continue }
      const index = Number(match[2]); const role = testdataFileRole(row.filename) || 'other'
      const set = indices.get(index) || new Map<'input' | 'output' | 'other', number>(); set.set(role, (set.get(role) || 0) + 1); indices.set(index, set)
      if (!row.sha256 || !/^[a-f0-9]{64}$/i.test(row.sha256)) issues.push(`缺少有效哈希：${problemId}/${row.filename}`)
      if (strictPhysical && !fs.existsSync(problemPath(problemId, row.filename))) issues.push(`缺少物理文件：${problemId}/${row.filename}`)
    }
    const max = Math.max(0, ...indices.keys())
    if (!judgeLocalMode) for (let index = 1; index <= max; index++) if (!indices.has(index)) issues.push(`编号不连续：${problemId}/${index}`)
    for (const [index, roles] of indices) {
      if ((roles.get('input') || 0) > 1) issues.push(`输入编号重复：${problemId}/${index}`)
      if ((roles.get('output') || 0) > 1) issues.push(`输出编号重复：${problemId}/${index}`)
    }
    const [slotCases, groupCases, files] = await Promise.all([
      db.problemTestSetSlotCase.findMany({ where: { problemId }, select: { inputName: true, outputName: true } }),
      db.problemTestSetSlotGroupCase.findMany({ where: { problemId }, select: { inputName: true, outputName: true } }),
      db.testdataFile.findMany({ where: { problemId }, select: { filename: true } }),
    ])
    const names = new Set(files.map(file => file.filename))
    for (const item of [...slotCases, ...groupCases]) for (const name of [item.inputName, item.outputName]) if (!names.has(name)) issues.push(`评测引用不存在：${problemId}/${name}`)
  }
  if (issues.length) fail(`测试数据完整性检查失败（${issues.length} 项）\n${issues.slice(0, 50).join('\n')}`)
  return { problems: grouped.size, files: rows.length, status: 'ok' }
}

async function main() {
  const checkOnly = process.argv.includes('--check') && !process.argv.includes('--repair')
  const repair = process.argv.includes('--repair') || !checkOnly
  if (repair) {
    const rows = await db.testdataFile.findMany({ orderBy: [{ problemId: 'asc' }, { uploadedAt: 'asc' }, { id: 'asc' }] }) as FileRow[]
    const grouped = new Map<number, FileRow[]>()
    for (const row of rows) grouped.set(row.problemId, [...(grouped.get(row.problemId) || []), row])
    const results = []
    for (const [problemId, problemRows] of grouped) results.push(await repairProblem(problemId, problemRows, false))
    const failed = results.filter(result => result.issues.length)
    if (failed.length) fail(`测试数据自动修复失败：${JSON.stringify(failed.slice(0, 20))}`)
    console.log(JSON.stringify({ status: 'repaired', problems: results.length, files: rows.length, renamed: results.reduce((sum, item) => sum + item.renamed, 0), quarantined: results.reduce((sum, item) => sum + item.quarantined, 0), deferred: results.filter(item => item.deferred).map(item => item.problemId) }))
  }
  console.log(JSON.stringify(await checkAll()))
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 }).finally(() => db.$disconnect())

