import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, sourceName, targetName] = process.argv.slice(2)
const isolatedName = /^oi_manager_[a-z0-9_]*(?:rehearsal|verify|audit)[a-z0-9_]*$/
if (!envFile || !path.isAbsolute(envFile)
  || !isolatedName.test(sourceName ?? '') || !isolatedName.test(targetName ?? '')
  || sourceName === targetName) {
  throw new Error('要求绝对路径环境文件和两个不同的隔离数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const base = new URL(process.env.DATABASE_URL ?? '')
function clientFor(name) {
  const url = new URL(base)
  url.pathname = '/' + name
  return new Client({ connectionString: url.toString() })
}
const source = clientFor(sourceName)
const target = clientFor(targetName)
function quoted(name) {
  return `"${name.replaceAll('"', '""')}"`
}
function fingerprint(rows, transform = value => value) {
  const values = rows.map(({ row }) => JSON.stringify(transform(row))).sort()
  const hash = crypto.createHash('sha256')
  for (const value of values) hash.update(value + '\n')
  return hash.digest('hex')
}

try {
  await source.connect()
  await target.connect()
  const [sourceIdentity, targetIdentity] = await Promise.all([
    source.query('SELECT current_database() AS name'), target.query('SELECT current_database() AS name'),
  ])
  if (sourceIdentity.rows[0]?.name !== sourceName || targetIdentity.rows[0]?.name !== targetName) {
    throw new Error('隔离库身份不匹配')
  }

  const mapRows = (await source.query(`
    SELECT "oldId", "newId" FROM "ResourceIdMigrationMap" WHERE "modelName" = 'Contest'
  `)).rows
  const mapping = new Map(mapRows.map(row => [row.oldId, Number(row.newId)]))
  if (mapping.size !== mapRows.length) throw new Error('比赛映射旧 ID 重复')

  const fkRows = (await source.query(`
    SELECT child.relname AS table_name, field.attname AS column_name,
           constraint_record.conname AS constraint_name,
           pg_get_constraintdef(constraint_record.oid) AS definition
    FROM pg_constraint AS constraint_record
    JOIN pg_class AS child ON child.oid = constraint_record.conrelid
    JOIN pg_attribute AS field ON field.attrelid = child.oid
      AND field.attnum = constraint_record.conkey[1]
    WHERE constraint_record.contype = 'f'
      AND constraint_record.confrelid = 'public."Contest"'::REGCLASS
      AND constraint_record.connamespace = 'public'::REGNAMESPACE
    ORDER BY child.relname, field.attname
  `)).rows
  if (fkRows.length !== 16) throw new Error(`预期 16 个入站外键，实际 ${fkRows.length}`)
  const targetFks = (await target.query(`
    SELECT child.relname AS table_name, field.attname AS column_name,
           constraint_record.conname AS constraint_name,
           pg_get_constraintdef(constraint_record.oid) AS definition
    FROM pg_constraint AS constraint_record
    JOIN pg_class AS child ON child.oid = constraint_record.conrelid
    JOIN pg_attribute AS field ON field.attrelid = child.oid
      AND field.attnum = constraint_record.conkey[1]
    WHERE constraint_record.contype = 'f'
      AND constraint_record.confrelid = 'public."Contest"'::REGCLASS
      AND constraint_record.connamespace = 'public'::REGNAMESPACE
    ORDER BY child.relname, field.attname
  `)).rows
  if (JSON.stringify(targetFks) !== JSON.stringify(fkRows)) throw new Error('比赛外键定义或数量改变')

  const tables = [{ table: 'Contest', column: 'id' },
    { table: 'RatingRebuildJob', column: 'fromContestId' },
    ...fkRows.map(row => ({ table: row.table_name, column: row.column_name }))]
  const childNames = [...new Set(fkRows.map(row => row.table_name))]
  const indexSql = `
    SELECT tablename, indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = ANY($1)
    ORDER BY tablename, indexname
  `
  const [sourceIndexes, targetIndexes] = await Promise.all([
    source.query(indexSql, [childNames]), target.query(indexSql, [childNames]),
  ])
  if (JSON.stringify(sourceIndexes.rows) !== JSON.stringify(targetIndexes.rows)) {
    throw new Error('比赛关联表索引定义改变')
  }
  const checkSql = `
    SELECT table_record.relname AS table_name, constraint_record.conname AS constraint_name,
           pg_get_constraintdef(constraint_record.oid) AS definition
    FROM pg_constraint AS constraint_record
    JOIN pg_class AS table_record ON table_record.oid = constraint_record.conrelid
    WHERE constraint_record.connamespace = 'public'::REGNAMESPACE
      AND constraint_record.contype = 'c' AND table_record.relname = ANY($1)
    ORDER BY table_record.relname, constraint_record.conname
  `
  const [sourceChecks, targetChecks] = await Promise.all([
    source.query(checkSql, [childNames]), target.query(checkSql, [childNames]),
  ])
  if (JSON.stringify(sourceChecks.rows) !== JSON.stringify(targetChecks.rows)) {
    throw new Error('比赛关联表检查约束定义改变')
  }
  const reports = []
  for (const { table, column } of tables) {
    const sql = `SELECT to_jsonb(item) AS row FROM public.${quoted(table)} AS item`
    const [original, converted] = await Promise.all([source.query(sql), target.query(sql)])
    const before = fingerprint(original.rows, row => {
      const oldId = row[column]
      if (oldId !== null) {
        const next = mapping.get(oldId)
        if (!next) throw new Error(`${table}.${column}: 缺少旧 ID ${oldId} 的映射`)
        row[column] = next
      }
      if (table === 'Contest') {
        if (row.id !== row.publicId) throw new Error('比赛数字主键与原 publicId 不一致')
        delete row.publicId
      }
      return row
    })
    const after = fingerprint(converted.rows)
    if (original.rows.length !== converted.rows.length || before !== after) {
      throw new Error(`${table}.${column}: 行数或内容摘要不一致`)
    }
    reports.push({ table, column, rows: original.rows.length, sha256: after })
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    contestMappings: mapping.size, inboundForeignKeys: targetFks.length,
    preservedChildIndexes: targetIndexes.rows.length,
    preservedChildChecks: targetChecks.rows.length,
    checkedTables: reports.length, checkedRows: reports.reduce((sum, item) => sum + item.rows, 0),
    status: 'PASS', reports }, null, 2))
} finally {
  await Promise.allSettled([source.end(), target.end()])
}
