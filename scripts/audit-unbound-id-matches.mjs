import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const { Prisma } = require('@prisma/client')
const dotenv = require('dotenv')

const [envFile, databaseName] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '')
  || !/^oi_manager_[a-z0-9_]*(?:test|rehearsal|verify|audit)[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('只允许显式指定绝对路径环境文件与隔离数据库')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
const client = new Client({ connectionString: url.toString() })
const quote = value => `"${value.replaceAll('"', '""')}"`

try {
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('连接数据库身份不一致')
  await client.query("SET LOCAL statement_timeout = '30s'")
  await client.query('SET LOCAL enable_nestloop = off')

  const report = []
  for (const model of Prisma.dmmf.datamodel.models) {
    if (model.name === 'ResourceIdMigrationMap') continue
    const primary = new Set(model.primaryKey?.fields ?? model.fields.filter(field => field.isId).map(field => field.name))
    const bound = new Set(model.fields.flatMap(field => field.relationFromFields ?? []))
    const table = quote(model.dbName ?? model.name)
    for (const field of model.fields) {
      if (field.kind !== 'scalar' || field.type !== 'String'
        || !/(?:Id|ID)$/.test(field.name) || primary.has(field.name) || bound.has(field.name)) continue
      const column = quote(field.dbName ?? field.name)
      const result = await client.query(`
        SELECT COUNT(*)::integer AS affected_rows,
          COUNT(DISTINCT item.${column})::integer AS distinct_values,
          COUNT(DISTINCT item.${column}) FILTER (WHERE mapping."oldId" IS NOT NULL)::integer AS matched_values,
          mapping."modelName" AS target_model
        FROM ${table} AS item
        LEFT JOIN "ResourceIdMigrationMap" AS mapping ON mapping."oldId" = item.${column}
        WHERE item.${column} IS NOT NULL
        GROUP BY mapping."modelName"
      `)
      const populated = result.rows.reduce((total, row) => total + row.distinct_values, 0)
      if (!populated) continue
      const matches = result.rows.filter(row => row.target_model).map(row => ({
        model: row.target_model, rows: row.affected_rows, distinctValues: row.matched_values,
      })).sort((a, b) => b.distinctValues - a.distinctValues || a.model.localeCompare(b.model))
      report.push({ model: model.name, field: field.name,
        distinctUnmapped: result.rows.find(row => !row.target_model)?.distinct_values ?? 0,
        rowsUnmapped: result.rows.find(row => !row.target_model)?.affected_rows ?? 0,
        matches })
    }
  }

  console.log(JSON.stringify({ database: databaseName, scannedPopulatedFields: report.length,
    matchedFields: report.filter(item => item.matches.length).length, fields: report }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
