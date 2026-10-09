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
  throw new Error('只允许显式指定绝对路径环境文件和隔离数据库')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
const client = new Client({ connectionString: url.toString() })
const quote = value => `"${value.replaceAll('"', '""')}"`
const key = (table, column) => `${table}.${column}`

try {
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('连接数据库身份不一致')
  await client.query("SET LOCAL statement_timeout = '90s'")

  const incoming = new Map(Prisma.dmmf.datamodel.models.map(model => [model.name, []]))
  for (const model of Prisma.dmmf.datamodel.models) {
    for (const field of model.fields) {
      if (field.kind === 'object' && field.relationFromFields?.length) incoming.get(field.type)?.push(model.name)
    }
  }
  const candidates = Prisma.dmmf.datamodel.models.filter(model => {
    const primary = model.primaryKey?.fields ?? model.fields.filter(field => field.isId).map(field => field.name)
    if (primary.length !== 1 || primary[0] !== 'id') return false
    const id = model.fields.find(field => field.name === 'id')
    const bound = new Set(model.fields.flatMap(field => field.relationFromFields ?? []))
    const uniqueRelations = model.fields.filter(field => field.kind === 'scalar'
      && field.isUnique && bound.has(field.name))
    const compositeUnique = model.uniqueFields.some(fields => fields.length > 1)
    return id?.type === 'String' && !bound.has('id')
      && !['ResourceIdMigrationMap', 'JudgeNode', 'ChatMaintenanceCursor', 'OjPlatformConfig'].includes(model.name)
      && (incoming.get(model.name)?.length > 0 || (uniqueRelations.length !== 1 && !compositeUnique))
  })
  const mappingModels = await client.query(`SELECT "modelName", COUNT(*)::integer AS count
    FROM "ResourceIdMigrationMap" GROUP BY "modelName"`)
  const mapCounts = new Map(mappingModels.rows.map(row => [row.modelName, row.count]))
  const coverage = []
  for (const model of candidates) {
    const table = model.dbName ?? model.name
    const result = await client.query(`SELECT COUNT(*)::integer AS rows,
      COUNT(mapping."oldId")::integer AS mapped,
      COUNT(DISTINCT mapping."newId")::integer AS unique_new
      FROM ${quote(table)} AS item LEFT JOIN "ResourceIdMigrationMap" AS mapping
        ON mapping."modelName" = $1 AND mapping."oldId" = item."id"`, [model.name])
    coverage.push({ model: model.name, ...result.rows[0], mappingRows: mapCounts.get(model.name) ?? 0 })
  }

  const constraints = await client.query(`SELECT child.relname AS child, parent.relname AS parent,
    fk.conname AS name, pg_get_constraintdef(fk.oid) AS definition,
    ARRAY(SELECT att.attname::text FROM unnest(fk.conkey) WITH ORDINALITY AS position(number, ordinal)
      JOIN pg_attribute AS att ON att.attrelid = fk.conrelid AND att.attnum = position.number
      ORDER BY position.ordinal) AS child_columns,
    ARRAY(SELECT att.attname::text FROM unnest(fk.confkey) WITH ORDINALITY AS position(number, ordinal)
      JOIN pg_attribute AS att ON att.attrelid = fk.confrelid AND att.attnum = position.number
      ORDER BY position.ordinal) AS parent_columns
    FROM pg_constraint AS fk JOIN pg_class AS child ON child.oid = fk.conrelid
    JOIN pg_class AS parent ON parent.oid = fk.confrelid
    WHERE fk.contype = 'f' AND fk.connamespace = 'public'::regnamespace`)
  const owner = new Map(candidates.map(model => [key(model.dbName ?? model.name, 'id'), model.name]))
  const conflicts = []
  let changed = true
  while (changed) {
    changed = false
    for (const fk of constraints.rows) {
      for (let index = 0; index < fk.parent_columns.length; index++) {
        const mappedModel = owner.get(key(fk.parent, fk.parent_columns[index]))
        if (!mappedModel) continue
        const child = key(fk.child, fk.child_columns[index])
        const previous = owner.get(child)
        if (previous && previous !== mappedModel) {
          conflicts.push({ column: child, models: [previous, mappedModel], constraint: fk.name })
        } else if (!previous) {
          owner.set(child, mappedModel)
          changed = true
        }
      }
    }
  }
  const typeMismatches = []
  for (const [column] of owner) {
    const boundary = column.indexOf('.')
    const table = column.slice(0, boundary)
    const name = column.slice(boundary + 1)
    const result = await client.query(`SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, [table, name])
    if (!['text', 'character varying'].includes(result.rows[0]?.data_type)) {
      typeMismatches.push({ column, dataType: result.rows[0]?.data_type ?? null })
    }
  }
  const unmapped = coverage.filter(item => item.rows !== item.mapped
    || item.rows !== item.mappingRows || item.rows !== item.unique_new)
  const affectedForeignKeys = constraints.rows.filter(fk => fk.child_columns.some(column => owner.has(key(fk.child, column))))
  const summary = { database: databaseName, candidateModels: candidates.length,
    candidateNames: candidates.map(model => model.name),
    mappedModels: coverage.filter(item => item.rows === item.mapped && item.rows === item.mappingRows).length,
    candidateRows: coverage.reduce((sum, item) => sum + item.rows, 0),
    mappedColumns: owner.size, affectedTables: new Set([...owner.keys()].map(item => item.split('.')[0])).size,
    candidateForeignKeys: affectedForeignKeys.length,
    unmapped, conflicts, typeMismatches,
    status: unmapped.length || conflicts.length || typeMismatches.length ? 'BLOCKED_DATA_LAYER' : 'PASS_COVERAGE_ONLY',
    limitation: '仅核查旧新映射及受约束外键；无外键字段、JSON、文件、协议和应用不在此报告中',
  }
  if (process.argv.includes('--plan')) {
    console.log(JSON.stringify({ ...summary,
      columnOwners: [...owner].map(([column, model]) => ({ column, model })),
      foreignKeys: affectedForeignKeys.map(({ child, name, definition }) => ({ child, name, definition })),
    }))
  } else {
    console.log(JSON.stringify(summary, null, 2))
  }
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
