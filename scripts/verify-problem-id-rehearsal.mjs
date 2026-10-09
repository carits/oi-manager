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
dotenv.config({ path: envFile, override: true, quiet: true })
const base = new URL(process.env.DATABASE_URL ?? '')
if (base.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
const quote = value => `"${value.replaceAll('"', '""')}"`
function connect(name) {
  const url = new URL(base)
  url.pathname = '/' + name
  return new Client({ connectionString: url.toString() })
}
const source = connect(sourceName)
const target = connect(targetName)

async function schema(db) {
  const columns = await db.query(`SELECT table_name, column_name, data_type
    FROM information_schema.columns WHERE table_schema = 'public'
    ORDER BY table_name, column_name`)
  const foreignKeys = await db.query(`SELECT child.relname AS table_name, fk.conname AS name,
    pg_get_constraintdef(fk.oid) AS definition
    FROM pg_constraint AS fk JOIN pg_class AS child ON child.oid = fk.conrelid
    WHERE fk.contype = 'f' AND fk.connamespace = 'public'::regnamespace
    ORDER BY child.relname, fk.conname`)
  const triggers = await db.query(`SELECT table_name.relname AS table_name, trigger.tgname AS name,
    trigger.tgenabled AS enabled FROM pg_trigger AS trigger
    JOIN pg_class AS table_name ON table_name.oid = trigger.tgrelid
    WHERE NOT trigger.tgisinternal AND table_name.relnamespace = 'public'::regnamespace
    ORDER BY table_name.relname, trigger.tgname`)
  return { columns: columns.rows, foreignKeys: foreignKeys.rows, triggers: triggers.rows }
}

function mappedJson(field, sourceColumn) {
  const id = `item.${quote(sourceColumn)}`
  const mapped = `(SELECT mapping."newId"::integer FROM "ResourceIdMigrationMap" AS mapping
    WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = ${id})`
  return `jsonb_set(${field}, '{${sourceColumn}}', COALESCE(to_jsonb(${mapped}), 'null'::jsonb), true)`
}

async function fingerprint(db, table, changed, isSource) {
  let expression = 'to_jsonb(item)'
  if (isSource) {
    for (const column of changed) expression = mappedJson(expression, column)
    if (table === 'File') {
      const id = `item.${quote('ownerId')}`
      const mapped = `(SELECT mapping."newId"::integer::text FROM "ResourceIdMigrationMap" AS mapping
        WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = ${id})`
      expression = `CASE WHEN item."ownerType" = 'problem'
        THEN jsonb_set(${expression}, '{ownerId}', to_jsonb(${mapped}), true)
        ELSE ${expression} END`
    }
    if (table === 'EvaluationCreditLedgerEntry') {
      const mapped = `(SELECT mapping."newId"::integer FROM "ResourceIdMigrationMap" AS mapping
        WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = item."metadata"->>'problemId')`
      expression = `CASE WHEN item."metadata" ? 'problemId'
        AND jsonb_typeof(item."metadata"->'problemId') = 'string'
        THEN jsonb_set(${expression}, '{metadata,problemId}', to_jsonb(${mapped}), false)
        ELSE ${expression} END`
    }
  }
  const result = await db.query(`SELECT COUNT(*)::integer AS rows,
    md5(string_agg(md5(snapshot::text), '' ORDER BY md5(snapshot::text))) AS digest
    FROM (SELECT ${expression} AS snapshot FROM ${quote(table)} AS item) AS records`)
  return result.rows[0]
}

try {
  await source.connect()
  await target.connect()
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  await target.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  for (const [db, name] of [[source, sourceName], [target, targetName]]) {
    const actual = await db.query('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== name) throw new Error('隔离库身份不匹配')
    await db.query("SET LOCAL statement_timeout = '5min'")
  }
  const before = await schema(source)
  const after = await schema(target)
  if (JSON.stringify(before.foreignKeys) !== JSON.stringify(after.foreignKeys)) {
    throw new Error('题目相关或其他外键定义发生变化')
  }
  if (JSON.stringify(before.triggers) !== JSON.stringify(after.triggers)) {
    throw new Error('迁移前后触发器启用状态发生变化')
  }
  const oldColumns = new Map(before.columns.map(column => [`${column.table_name}.${column.column_name}`, column]))
  const converted = after.columns.filter(column => {
    const original = oldColumns.get(`${column.table_name}.${column.column_name}`)
    return original && ['text', 'character varying'].includes(original.data_type) && column.data_type === 'integer'
  })
  if (converted.length !== 50 || !converted.some(column => column.table_name === 'Problem' && column.column_name === 'id')) {
    throw new Error(`预期转换 50 列且包含 Problem.id，实际 ${converted.length}`)
  }
  const byTable = new Map()
  for (const column of converted) {
    if (!byTable.has(column.table_name)) byTable.set(column.table_name, [])
    byTable.get(column.table_name).push(column.column_name)
  }
  byTable.set('File', byTable.get('File') ?? [])
  byTable.set('EvaluationCreditLedgerEntry', byTable.get('EvaluationCreditLedgerEntry') ?? [])
  const details = []
  for (const [table, fields] of byTable) {
    for (const column of fields) {
      const missing = await source.query(`SELECT COUNT(*)::integer AS count FROM ${quote(table)} AS item
        WHERE item.${quote(column)} IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
          WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = item.${quote(column)})`)
      if (missing.rows[0].count) throw new Error(`${table}.${column} 存在未映射的内部题目 ID`)
    }
    if (table === 'File') {
      const missing = await source.query(`SELECT COUNT(*)::integer AS count FROM "File" AS item
        WHERE item."ownerType" = 'problem' AND NOT EXISTS (
          SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
          WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = item."ownerId")`)
      if (missing.rows[0].count) throw new Error('File.ownerId 存在未映射的题目属主')
    }
    if (table === 'EvaluationCreditLedgerEntry') {
      const missing = await source.query(`SELECT COUNT(*)::integer AS count FROM "EvaluationCreditLedgerEntry" AS item
        WHERE item."metadata" ? 'problemId' AND jsonb_typeof(item."metadata"->'problemId') = 'string'
          AND NOT EXISTS (SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
            WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = item."metadata"->>'problemId')`)
      if (missing.rows[0].count) throw new Error('额度流水 metadata.problemId 存在未映射的内部题目 ID')
    }
    const original = await fingerprint(source, table, fields, true)
    const migrated = await fingerprint(target, table, fields, false)
    if (original.rows !== migrated.rows || original.digest !== migrated.digest) {
      throw new Error(`${table} 迁移前后行数或内容摘要不一致`)
    }
    details.push({ table, rows: migrated.rows, md5: migrated.digest })
  }
  const mapCheck = await target.query(`SELECT COUNT(*)::integer AS count FROM "Problem" AS problem
    JOIN "ResourceIdMigrationMap" AS mapping ON mapping."modelName" = 'Problem'
      AND mapping."newId" = problem.id`)
  if (mapCheck.rows[0].count !== 118) throw new Error('转换后的 Problem 主键与持久映射不一致')
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    convertedColumns: converted.length, checkedTables: details.length,
    checkedRows: details.reduce((sum, item) => sum + item.rows, 0),
    foreignKeys: after.foreignKeys.length, status: 'PASS_DATA_LAYER_ONLY', details }, null, 2))
} finally {
  await Promise.allSettled([source.query('ROLLBACK'), target.query('ROLLBACK')])
  await Promise.allSettled([source.end(), target.end()])
}
