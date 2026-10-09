import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, sourceName, targetName] = process.argv.slice(2)
const isolated = /^oi_manager_[a-z0-9_]*(?:rehearsal|verify|audit)[a-z0-9_]*$/
if (!path.isAbsolute(envFile ?? '') || !isolated.test(sourceName ?? '')
  || !isolated.test(targetName ?? '') || sourceName === targetName) {
  throw new Error('要求绝对路径环境文件和两个不同的隔离数据库名')
}
const audit = spawnSync(process.execPath, [path.join(root, 'scripts/audit-batch-id-conversion.mjs'),
  envFile, sourceName, '--plan'], { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
if (audit.status !== 0) throw new Error(`来源库预检失败: ${audit.error?.message || audit.stderr?.slice(-1200)}`)
const plan = JSON.parse(audit.stdout)
if (plan.status !== 'PASS_COVERAGE_ONLY' || plan.candidateModels !== 112 || plan.columnOwners.length !== 477) {
  throw new Error('来源库不符合已审计批量转换计划')
}

dotenv.config({ path: envFile, override: true, quiet: true })
const base = new URL(process.env.DATABASE_URL ?? '')
if (base.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
const quote = value => `"${value.replaceAll('"', '""')}"`
const literal = value => `'${value.replaceAll("'", "''")}'`
function connect(name) {
  const url = new URL(base)
  url.pathname = '/' + name
  return new Client({ connectionString: url.toString() })
}
const source = connect(sourceName)
const target = connect(targetName)

async function structure(db) {
  const columns = await db.query(`SELECT table_name, column_name, data_type
    FROM information_schema.columns WHERE table_schema = 'public'
    ORDER BY table_name, column_name`)
  const fks = await db.query(`SELECT child.relname AS table_name, fk.conname AS name,
    pg_get_constraintdef(fk.oid) AS definition
    FROM pg_constraint AS fk JOIN pg_class AS child ON child.oid = fk.conrelid
    WHERE fk.contype = 'f' AND fk.connamespace = 'public'::regnamespace
    ORDER BY child.relname, fk.conname`)
  const triggers = await db.query(`SELECT relation.relname AS table_name, trigger.tgname AS name,
    trigger.tgenabled AS enabled FROM pg_trigger AS trigger
    JOIN pg_class AS relation ON relation.oid = trigger.tgrelid
    WHERE NOT trigger.tgisinternal AND relation.relnamespace = 'public'::regnamespace
    ORDER BY relation.relname, trigger.tgname`)
  return { columns: columns.rows, fks: fks.rows, triggers: triggers.rows }
}

async function fingerprint(db, table, fields, mapped) {
  let expression = 'to_jsonb(item)'
  if (mapped) for (const { field, model } of fields) {
    const original = `item.${quote(field)}`
    const next = `(SELECT mapping."newId"::integer FROM "ResourceIdMigrationMap" AS mapping
      WHERE mapping."modelName" = ${literal(model)} AND mapping."oldId" = ${original})`
    expression = `CASE WHEN ${original} IS NULL THEN ${expression}
      ELSE jsonb_set(${expression}, ${literal('{' + field + '}')}::text[], to_jsonb(${next}), false) END`
  }
  const result = await db.query(`SELECT COUNT(*)::integer AS rows,
    md5(string_agg(md5(snapshot::text), '' ORDER BY md5(snapshot::text))) AS digest
    FROM (SELECT ${expression} AS snapshot FROM ${quote(table)} AS item) AS records`)
  return result.rows[0]
}

try {
  await source.connect()
  await target.connect()
  for (const [db, name] of [[source, sourceName], [target, targetName]]) {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const actual = await db.query('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== name) throw new Error('隔离库身份不匹配')
    await db.query("SET LOCAL statement_timeout = '10min'")
  }
  const before = await structure(source)
  const after = await structure(target)
  if (JSON.stringify(before.fks) !== JSON.stringify(after.fks)) throw new Error('迁移前后外键定义不一致')
  if (JSON.stringify(before.triggers) !== JSON.stringify(after.triggers)) throw new Error('迁移前后触发器状态不一致')
  const sourceColumns = new Map(before.columns.map(item => [`${item.table_name}.${item.column_name}`, item.data_type]))
  const targetColumns = new Map(after.columns.map(item => [`${item.table_name}.${item.column_name}`, item.data_type]))
  const changed = new Set(plan.columnOwners.map(item => item.column))
  if (sourceColumns.size !== targetColumns.size) throw new Error('迁移前后列数不同')
  for (const [column, sourceType] of sourceColumns) {
    const targetType = targetColumns.get(column)
    if (changed.has(column) ? !['text', 'character varying'].includes(sourceType) || targetType !== 'integer'
      : sourceType !== targetType) {
      throw new Error(`${column} 类型与计划不一致`)
    }
  }
  const byTable = new Map()
  for (const { column, model } of plan.columnOwners) {
    const boundary = column.indexOf('.')
    const table = column.slice(0, boundary)
    const field = column.slice(boundary + 1)
    const fields = byTable.get(table) ?? []
    fields.push({ field, model })
    byTable.set(table, fields)
  }
  let checkedRows = 0
  let checkedTables = 0
  for (const [table, fields] of byTable) {
    for (const { field, model } of fields) {
      const missing = await source.query(`SELECT COUNT(*)::integer AS count FROM ${quote(table)} AS item
        WHERE item.${quote(field)} IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
          WHERE mapping."modelName" = $1 AND mapping."oldId" = item.${quote(field)})`, [model])
      if (missing.rows[0].count) throw new Error(`${table}.${field} 有未映射的内部 ID`)
    }
    const original = await fingerprint(source, table, fields, true)
    const migrated = await fingerprint(target, table, fields, false)
    if (original.rows !== migrated.rows || original.digest !== migrated.digest) {
      throw new Error(`${table} 行数或内容摘要不一致`)
    }
    checkedRows += migrated.rows
    checkedTables++
    if (checkedTables % 25 === 0) process.stderr.write(`Verified ${checkedTables}/${byTable.size} tables\n`)
  }
  for (const model of plan.candidateNames) {
    const sequence = `${model}_id_seq`
    const result = await target.query(`SELECT c.relkind AS kind, pg_get_serial_sequence($1, 'id') AS owned_sequence
      FROM pg_class AS c WHERE c.oid = ${literal('"' + sequence + '"')}::regclass`, [quote(model)])
    if (result.rows[0]?.kind !== 'S' || !result.rows[0].owned_sequence) {
      throw new Error(`${model} 数字主键序列缺失或未绑定`)
    }
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    mappedModels: plan.candidateModels, checkedTables, checkedColumns: changed.size,
    checkedRows, restoredForeignKeys: after.fks.length, restoredUserTriggers: after.triggers.length,
    ownedSequences: plan.candidateNames.length, status: 'PASS_DATA_LAYER_ONLY' }))
} finally {
  await Promise.allSettled([source.query('ROLLBACK'), target.query('ROLLBACK')])
  await Promise.allSettled([source.end(), target.end()])
}
