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
const tables = [
  { name: 'LoginLog', columns: { userId: 'User' }, mappedPrimaryKey: false },
  { name: 'UserStatusLog', columns: { operatorId: 'User', targetId: 'User' }, mappedPrimaryKey: true },
  { name: 'School', columns: { currentPrincipalMembershipId: 'OrganizationMembership' },
    dropColumns: ['organizationId'], mappedPrimaryKey: true },
  { name: 'OrganizationStudentProfile', columns: { headTeacherMembershipId: 'OrganizationMembership' },
    batchColumns: { membershipId: 'OrganizationMembership' }, mappedPrimaryKey: true },
]

try {
  await source.connect()
  await target.connect()
  for (const [client, name] of [[source, sourceName], [target, targetName]]) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const actual = await client.query('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== name) throw new Error('隔离库身份不匹配')
  }
  const models = new Set(tables.flatMap(table => [
    ...Object.values(table.columns), ...Object.values(table.batchColumns ?? {}),
    ...(table.mappedPrimaryKey ? [table.name] : []),
  ]))
  const maps = new Map()
  for (const model of models) {
    const mappings = await target.query(`SELECT "oldId", "newId" FROM "ResourceIdMigrationMap"
      WHERE "modelName" = $1`, [model])
    const oldToNew = new Map(mappings.rows.map(row => [row.oldId, Number(row.newId)]))
    if (oldToNew.size !== mappings.rows.length) throw new Error(`${model} 旧 ID 映射重复`)
    maps.set(model, oldToNew)
  }
  const results = []
  for (const table of tables) {
    const [before, after] = await Promise.all([
      source.query(`SELECT * FROM "${table.name}"`),
      target.query(`SELECT * FROM "${table.name}"`),
    ])
    if (before.rows.length !== after.rows.length) throw new Error(`${table.name} 行数不一致`)
    const targetById = new Map(after.rows.map(row => [row.id, row]))
    if (targetById.size !== after.rows.length) throw new Error(`${table.name} 数字主键重复`)
    const primaryMap = table.mappedPrimaryKey ? maps.get(table.name) : null
    let linked = 0
    for (const original of before.rows) {
      const expected = { ...original }
      if (primaryMap) expected.id = primaryMap.get(original.id)
      if (expected.id === undefined) throw new Error(`${table.name} ${original.id} 缺少主键映射`)
      for (const [column, model] of Object.entries({ ...table.batchColumns, ...table.columns })) {
        const value = original[column]
        expected[column] = value === null ? null : maps.get(model).get(value)
        if (value !== null && expected[column] === undefined) {
          throw new Error(`${table.name} ${original.id} 的 ${column} 缺少 ${model} 映射`)
        }
        if (value !== null && column in table.columns) linked++
      }
      for (const column of table.dropColumns ?? []) delete expected[column]
      const converted = targetById.get(expected.id)
      const fields = new Set([...Object.keys(expected), ...Object.keys(converted ?? {})])
      const differences = [...fields].filter(field => JSON.stringify(expected[field]) !== JSON.stringify(converted?.[field]))
      if (differences.length) {
        throw new Error(`${table.name} ${original.id} 字段不一致: ${differences.join(', ')}`)
      }
    }
    results.push({ table: table.name, checkedRows: before.rows.length, linkedValues: linked })
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    tables: results, status: 'PASS_ISOLATED_ONLY' }))
} finally {
  await source.query('ROLLBACK').catch(() => undefined)
  await target.query('ROLLBACK').catch(() => undefined)
  await source.end().catch(() => undefined)
  await target.end().catch(() => undefined)
}
