// 注册任务：training-file-resource-ids；默认只读预览，生产应用需单独授权。
import fs from 'node:fs/promises'
import { createReadStream, openSync, closeSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { repairHash, rewriteTrainingFileReferences } from './lib/training-file-repair.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const requireServer = createRequire(path.join(root, 'apps/server/package.json'))
const args = process.argv.slice(2)
const option = key => { const i = args.indexOf(key); return i < 0 ? undefined : args[i + 1] }
const required = key => { const value = option(key); if (!value || value.startsWith('--')) throw new Error(`必须提供 ${key}`); return value }
const envFile = path.resolve(required('--env-file'))
const identityFile = path.resolve(required('--identity-file'))
const previewFile = path.resolve(required('--preview'))
const pgContainer = option('--pg-container')
if (pgContainer && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(pgContainer)) throw new Error('PostgreSQL 容器名称无效')
const environment = requireServer('dotenv').config({ path: envFile, quiet: true, override: true })
if (environment.error || !environment.parsed?.DATABASE_URL) throw new Error('指定配置文件必须明确包含数据库地址')
if (!process.env.DATABASE_URL) throw new Error('未配置数据库')
const { Client } = requireServer('pg')
const db = new Client({ connectionString: process.env.DATABASE_URL })
const specs = [
  { table: 'Problem', fields: ['description', 'solutionMarkdown', 'solutionPdfUrl'], updated: true },
  { table: 'ProblemStatement', fields: ['content', 'fileUrl'], updated: true },
  { table: 'ProblemAttachment', fields: ['fileUrl'] },
  { table: 'TrainingSessionProblem', fields: ['statementsSnapshot'], json: true },
]
const identitySql = 'SELECT current_database() AS database, current_user AS username, current_schema() AS schema, inet_server_addr()::text AS address, inet_server_port() AS port'
const quote = value => `"${value}"` // 仅用于上述静态白名单，不接受预览或参数中的表/字段名。
const selectSql = spec => `SELECT ${['id', ...spec.fields, ...(spec.updated ? ['updatedAt'] : [])].map(quote).join(',')} FROM ${quote(spec.table)} ORDER BY "id"`
const fileHash = async file => {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file)) digest.update(chunk)
  return digest.digest('hex')
}

async function plan() {
  const identity = (await db.query(identitySql)).rows[0]
  const expectedIdentity = JSON.parse(await fs.readFile(identityFile, 'utf8'))
  if (repairHash(identity) !== repairHash(expectedIdentity)) throw new Error('实际数据库身份与确认文件不一致')
  const mapRows = (await db.query('SELECT "oldId", "newId"::text FROM "ResourceIdMigrationMap" WHERE "modelName" = $1 ORDER BY "oldId"', ['File'])).rows
  const mapping = new Map(mapRows.map(row => [row.oldId, Number(row.newId)]))
  if (mapping.size !== mapRows.length || new Set([...mapping.values()]).size !== mapping.size) throw new Error('文件映射不唯一')
  const files = new Set((await db.query('SELECT "id" FROM "File"')).rows.map(row => row.id))
  const issues = []
  const changes = []
  const counts = {}
  for (const spec of specs) {
    const rows = (await db.query(selectSql(spec))).rows
    counts[spec.table] = rows.length
    for (const row of rows) {
      const before = Object.fromEntries(spec.fields.map(field => [field, row[field]]))
      const rowIssues = []
      const after = rewriteTrainingFileReferences(before, mapping, files, rowIssues)
      issues.push(...rowIssues.map(issue => ({ table: spec.table, id: row.id, ...issue })))
      if (repairHash(before) !== repairHash(after)) changes.push({ table: spec.table, id: row.id, updatedAt: row.updatedAt, before, after })
    }
  }
  // 已发布题解版本不可直接改正文及摘要；发现后阻止应用，交由对应领域迁移处理。
  for (const row of (await db.query('SELECT "id", "contentMarkdown" FROM "ProblemSolutionVersion" ORDER BY "id"')).rows) {
    const rowIssues = []
    const after = rewriteTrainingFileReferences(row.contentMarkdown, mapping, files, rowIssues)
    if (after !== row.contentMarkdown || rowIssues.length) issues.push({ table: 'ProblemSolutionVersion', id: row.id, reason: '不可变题解版本含旧文件地址，需独立领域迁移' })
  }
  return { task: 'training-file-resource-ids', version: 1, identity, mappingHash: repairHash(mapRows), counts, changes, issues }
}

try {
  await db.connect()
  await db.query("SET statement_timeout = '60s'")
  if (!args.includes('--apply')) {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const preview = await plan()
    await db.query('COMMIT')
    const text = JSON.stringify(preview, null, 2)
    await fs.writeFile(previewFile, text, { flag: 'wx', mode: 0o600 })
    console.log(JSON.stringify({ task: preview.task, changedRows: preview.changes.length, blocked: preview.issues.length, previewSha256: await fileHash(previewFile), applied: false }))
  } else {
    if (!args.includes('--maintenance-approved')) throw new Error('应用前必须确认相关写入已停止，并显式传入 --maintenance-approved')
    const expectedSha = required('--expected-preview-sha')
    if (await fileHash(previewFile) !== expectedSha) throw new Error('预览文件摘要不符')
    const preview = JSON.parse(await fs.readFile(previewFile, 'utf8'))
    if (preview.task !== 'training-file-resource-ids' || preview.version !== 1 || preview.issues.length || !preview.changes.length) throw new Error('预览存在阻断项、没有改动或任务不匹配')
    const backupFile = path.resolve(required('--database-backup'))
    const backupStat = await fs.lstat(backupFile)
    if (!backupStat.isFile() || backupStat.isSymbolicLink() || !backupStat.size) throw new Error('数据库备份不是有效普通文件')
    if (pgContainer) {
      const fd = openSync(backupFile, 'r')
      try { execFileSync('docker', ['exec', '-i', pgContainer, 'pg_restore', '--list'], { stdio: [fd, 'ignore', 'pipe'], timeout: 60_000 }) } finally { closeSync(fd) }
    } else {
      execFileSync('pg_restore', ['--list', backupFile], { stdio: 'pipe', timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    }
    const backupSha = await fileHash(backupFile)
    const receiptDirectory = path.resolve(required('--receipt-dir'))
    const stat = await fs.lstat(receiptDirectory)
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o077) throw new Error('回执目录必须是仅当前用户可访问的普通目录')
    const receipt = path.join(receiptDirectory, `training-files-${Date.now()}-${randomUUID()}.json`)
    const beforeReceipt = { previewSha256: expectedSha, backupFile, backupSha256: backupSha, backupBytes: backupStat.size, preview }
    await fs.writeFile(receipt, JSON.stringify(beforeReceipt, null, 2), { flag: 'wx', mode: 0o600 })
    if (repairHash(JSON.parse(await fs.readFile(receipt, 'utf8'))) !== repairHash(beforeReceipt)) throw new Error('行级备份回读失败')
    await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE')
    await db.query("SET LOCAL lock_timeout = '5s'")
    await db.query('LOCK TABLE "File", "ResourceIdMigrationMap" IN SHARE MODE')
    for (const spec of specs) await db.query(`LOCK TABLE ${quote(spec.table)} IN SHARE ROW EXCLUSIVE MODE`)
    const current = await plan()
    if (repairHash(current) !== repairHash(preview)) throw new Error('预览期间数据、映射或行数已变化，整批停止，请重新预览')
    for (const change of current.changes) {
      const spec = specs.find(item => item.table === change.table)
      const values = spec.fields.map(field => spec.json ? JSON.stringify(change.after[field]) : change.after[field])
      const setters = spec.fields.map((field, i) => `${quote(field)} = $${i + 1}${spec.json ? '::jsonb' : ''}`)
      if (spec.updated) setters.push('"updatedAt" = clock_timestamp()')
      const result = await db.query(`UPDATE ${quote(spec.table)} SET ${setters.join(',')} WHERE "id" = $${values.length + 1}`, [...values, change.id])
      if (result.rowCount !== 1) throw new Error('更新行数异常，整批回滚')
      const actual = (await db.query(`SELECT ${spec.fields.map(quote).join(',')} FROM ${quote(spec.table)} WHERE "id" = $1`, [change.id])).rows[0]
      if (repairHash(actual) !== repairHash(change.after)) throw new Error('更新内容复核失败，整批回滚')
    }
    const verified = await plan()
    if (verified.changes.length || verified.issues.length || repairHash(verified.counts) !== repairHash(preview.counts)) throw new Error('迁移后对账失败，整批回滚')
    await db.query('COMMIT')
    await fs.writeFile(`${receipt}.applied`, JSON.stringify({ task: preview.task, previewSha256: expectedSha, receiptSha256: await fileHash(receipt), rows: current.changes.length, appliedAt: new Date() }), { flag: 'wx', mode: 0o600 })
    console.log(JSON.stringify({ applied: true, rows: current.changes.length, receipt }))
  }
} catch (error) {
  await db.query('ROLLBACK').catch(() => {})
  console.error(error instanceof Error ? error.message : '文件引用修复失败')
  process.exitCode = 1
} finally {
  await db.end().catch(() => {})
}
