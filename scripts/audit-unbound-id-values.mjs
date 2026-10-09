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
  await client.query("SET LOCAL statement_timeout = '60s'")

  const fields = []
  for (const model of Prisma.dmmf.datamodel.models) {
    const primary = new Set(model.primaryKey?.fields ?? model.fields.filter(field => field.isId).map(field => field.name))
    const bound = new Set(model.fields.flatMap(field => field.relationFromFields ?? []))
    const selected = model.fields.filter(field => field.kind === 'scalar' && (
      field.type === 'Json'
      || (/(?:Id|ID)$/.test(field.name) && !primary.has(field.name) && !bound.has(field.name))
    ))
    if (!selected.length || model.name === 'ResourceIdMigrationMap') continue
    const table = model.dbName ?? model.name
    const expressions = selected.map((field, index) => `COUNT(${quote(field.dbName ?? field.name)})::integer AS ${quote(`f${index}`)}`)
    const counts = await client.query(`SELECT COUNT(*)::integer AS rows, ${expressions.join(', ')} FROM ${quote(table)}`)
    for (const [index, field] of selected.entries()) {
      fields.push({ model: model.name, field: field.name, type: field.type,
        rows: counts.rows[0].rows, populated: counts.rows[0][`f${index}`] })
    }
  }

  const populated = fields.filter(field => field.populated > 0)
  console.log(JSON.stringify({ database: databaseName, scanned: fields.length,
    populated: populated.length, empty: fields.length - populated.length,
    populatedUnboundIds: populated.filter(field => field.type !== 'Json'),
    populatedJson: populated.filter(field => field.type === 'Json') }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
