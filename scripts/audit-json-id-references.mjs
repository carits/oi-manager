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

const matchesByValue = new Map()
const findings = new Map()
let truncatedValues = 0

function record(value, location, matchKind) {
  const models = matchesByValue.get(value)
  if (!models) return
  for (const model of models) {
    const key = JSON.stringify([location, model, matchKind])
    const finding = findings.get(key) ?? { location, targetModel: model, matchKind,
      occurrences: 0, oldIds: new Set() }
    finding.occurrences++
    finding.oldIds.add(value)
    findings.set(key, finding)
  }
}

function visit(value, location, depth = 0) {
  if (depth > 20) {
    truncatedValues++
    return
  }
  if (typeof value === 'string') {
    record(value, location, 'exact')
    if (value.includes('/')) {
      for (const segment of value.split(/[/?#=&]/)) record(segment, location, 'url-segment')
    }
  } else if (Array.isArray(value)) {
    for (const item of value) visit(item, `${location}[]`, depth + 1)
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const label = /^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(key) ? key : '<key>'
      visit(item, `${location}.${label}`, depth + 1)
    }
  }
}

try {
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('连接数据库身份不一致')
  await client.query("SET LOCAL statement_timeout = '90s'")

  const mappings = await client.query('SELECT "modelName", "oldId" FROM "ResourceIdMigrationMap"')
  for (const { modelName, oldId } of mappings.rows) {
    const models = matchesByValue.get(oldId) ?? new Set()
    models.add(modelName)
    matchesByValue.set(oldId, models)
  }

  let populatedFields = 0
  let scannedRows = 0
  for (const model of Prisma.dmmf.datamodel.models) {
    if (model.name === 'ResourceIdMigrationMap') continue
    const fields = model.fields.filter(field => field.kind === 'scalar' && field.type === 'Json')
    if (!fields.length) continue
    const table = quote(model.dbName ?? model.name)
    for (const field of fields) {
      const column = quote(field.dbName ?? field.name)
      const rows = await client.query(`SELECT ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`)
      if (!rows.rowCount) continue
      populatedFields++
      scannedRows += rows.rowCount
      for (const row of rows.rows) visit(row.value, `${model.name}.${field.name}`)
    }
  }

  console.log(JSON.stringify({ database: databaseName, mappedValues: matchesByValue.size,
    populatedJsonFields: populatedFields, scannedJsonRows: scannedRows, truncatedValues,
    findings: [...findings.values()].map(({ oldIds, ...rest }) => ({
      ...rest, distinctOldIds: oldIds.size,
    })).sort((a, b) => a.location.localeCompare(b.location) || a.targetModel.localeCompare(b.targetModel)),
    limitation: '只检查 JSON 字符串的完整值和 URL 片段；不证明自由文本或编码后的 ID 不存在',
  }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
