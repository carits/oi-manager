import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, sourceName, targetName] = process.argv.slice(2)
const isolated = /^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$/
if (!path.isAbsolute(envFile ?? '') || !isolated.test(sourceName ?? '')
  || !isolated.test(targetName ?? '') || sourceName === targetName) {
  throw new Error('要求绝对路径环境文件和两个不同的隔离演练数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const base = new URL(process.env.DATABASE_URL ?? '')
if (base.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
const connect = name => {
  const url = new URL(base)
  url.pathname = '/' + name
  return new Client({ connectionString: url.toString() })
}
const source = connect(sourceName)
const target = connect(targetName)

try {
  await source.connect()
  await target.connect()
  for (const [client, name] of [[source, sourceName], [target, targetName]]) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const actual = await client.query('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== name) throw new Error('隔离库身份不匹配')
  }
  const mappings = await target.query(`SELECT "modelName", "oldId", "newId"
    FROM "ResourceIdMigrationMap"
    WHERE "modelName" IN ('School', 'Organization', 'OrganizationMembership')`)
  const maps = new Map(['School', 'Organization', 'OrganizationMembership'].map(model => [model, new Map()]))
  for (const row of mappings.rows) {
    const mapping = maps.get(row.modelName)
    if (mapping.has(row.oldId)) throw new Error(`${row.modelName} 旧 ID 映射重复`)
    mapping.set(row.oldId, Number(row.newId))
  }
  const [before, after] = await Promise.all([
    source.query('SELECT * FROM "School"'),
    target.query('SELECT * FROM "School"'),
  ])
  if (before.rows.length !== after.rows.length) throw new Error('School 记录数变化')
  const targetById = new Map(after.rows.map(row => [row.id, row]))
  if (targetById.size !== after.rows.length) throw new Error('School 共享主键重复')
  for (const original of before.rows) {
    const id = maps.get('School').get(original.id)
    const organizationId = maps.get('Organization').get(original.organizationId)
    if (id === undefined || id !== organizationId) {
      throw new Error(`School ${original.id} 与 Organization 映射不一致`)
    }
    const expected = {
      ...original,
      id,
      currentPrincipalMembershipId: original.currentPrincipalMembershipId === null
        ? null : maps.get('OrganizationMembership').get(original.currentPrincipalMembershipId),
    }
    delete expected.organizationId
    if (original.currentPrincipalMembershipId !== null
      && expected.currentPrincipalMembershipId === undefined) {
      throw new Error(`School ${original.id} 负责人映射缺失`)
    }
    const converted = targetById.get(id)
    const fields = new Set([...Object.keys(expected), ...Object.keys(converted ?? {})])
    const differences = [...fields].filter(field => JSON.stringify(expected[field]) !== JSON.stringify(converted?.[field]))
    if (differences.length) {
      throw new Error(`School ${original.id} 整行字段不一致: ${differences.join(', ')}`)
    }
  }
  const constraints = await target.query(`SELECT conname AS name, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid = '"School"'::regclass
      AND conname IN ('School_pkey', 'School_id_fkey') ORDER BY conname`)
  if (constraints.rows.length !== 2
    || !constraints.rows.some(row => row.name === 'School_id_fkey'
      && row.definition.includes('REFERENCES "Organization"(id)')
      && row.definition.includes('ON DELETE RESTRICT'))) {
    throw new Error('School 共享主键外键约束缺失')
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    checkedRows: before.rows.length, status: 'PASS_ISOLATED_ONLY' }))
} finally {
  await source.query('ROLLBACK').catch(() => undefined)
  await target.query('ROLLBACK').catch(() => undefined)
  await source.end().catch(() => undefined)
  await target.end().catch(() => undefined)
}
