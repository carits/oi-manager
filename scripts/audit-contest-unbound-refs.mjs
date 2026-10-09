import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, databaseName] = process.argv.slice(2)
if (!envFile || !path.isAbsolute(envFile) || !/^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('要求绝对路径环境文件和隔离演练数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
url.pathname = '/' + databaseName
const db = new Client({ connectionString: url.toString() })
const quote = name => `"${name.replaceAll('"', '""')}"`

try {
  await db.connect()
  await db.query('BEGIN READ ONLY')
  const identity = await db.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('隔离库身份不匹配')
  await db.query("SET LOCAL statement_timeout = '30s'")

  const mapping = await db.query(`SELECT "oldId" FROM "ResourceIdMigrationMap" WHERE "modelName" = 'Contest'`)
  const oldIds = new Set(mapping.rows.map(row => row.oldId))
  if (oldIds.size !== mapping.rowCount) throw new Error('旧 Contest ID 映射重复')
  const foreignKeys = await db.query(`
    SELECT child.relname AS table_name, field.attname AS column_name
    FROM pg_constraint AS constraint_record
    JOIN pg_class AS child ON child.oid = constraint_record.conrelid
    JOIN pg_attribute AS field ON field.attrelid = child.oid
      AND field.attnum = constraint_record.conkey[1]
    WHERE constraint_record.contype = 'f'
      AND constraint_record.confrelid = 'public."Contest"'::REGCLASS
      AND array_length(constraint_record.conkey, 1) = 1
  `)
  const registered = new Set(foreignKeys.rows.map(row => `${row.table_name}.${row.column_name}:exact`))
  const columns = await db.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (data_type IN ('json', 'jsonb')
        OR column_name ILIKE '%contest%id%'
        OR (table_name = 'File' AND column_name = 'ownerId'))
    ORDER BY table_name, column_name
  `)
  const hits = new Map()
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/ig
  function inspect(value, location) {
    if (typeof value === 'string') {
      for (const match of value.matchAll(uuid)) {
        if (!oldIds.has(match[0].toLowerCase())) continue
        const key = `${location}:${value === match[0] ? 'exact' : 'embedded'}`
        hits.set(key, (hits.get(key) ?? 0) + 1)
      }
    } else if (Array.isArray(value)) {
      for (const item of value) inspect(item, `${location}[]`)
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) inspect(item, `${location}.${key}`)
    }
  }
  for (const column of columns.rows) {
    const location = `${column.table_name}.${column.column_name}`
    const result = await db.query(`
      SELECT ${quote(column.column_name)} AS value
      FROM ${quote(column.table_name)}
      WHERE ${quote(column.column_name)}::text ~* $1
    `, [uuid.source])
    for (const row of result.rows) inspect(row.value, location)
  }
  const matches = [...hits].sort(([a], [b]) => a.localeCompare(b))
    .map(([location, count]) => ({ location, count, registeredForeignKey: registered.has(location) }))
  console.log(JSON.stringify({ database: databaseName, contestMappings: oldIds.size,
    scannedColumns: columns.rowCount, registeredForeignKeys: registered.size, matches }, null, 2))
  if (matches.some(match => !match.registeredForeignKey)) {
    throw new Error('发现未分类的旧 Contest ID 引用；迁移前必须补齐规则')
  }
} finally {
  await db.query('ROLLBACK').catch(() => undefined)
  await db.end().catch(() => undefined)
}
