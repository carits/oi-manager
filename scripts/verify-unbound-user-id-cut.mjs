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
  { name: 'LoginLog', columns: ['userId'], mappedPrimaryKey: false },
  { name: 'UserStatusLog', columns: ['operatorId', 'targetId'], mappedPrimaryKey: true },
]

try {
  await source.connect()
  await target.connect()
  for (const [client, name] of [[source, sourceName], [target, targetName]]) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const actual = await client.query('SELECT current_database() AS name')
    if (actual.rows[0]?.name !== name) throw new Error('隔离库身份不匹配')
  }
  const mappings = await target.query(`SELECT "oldId", "newId" FROM "ResourceIdMigrationMap"
    WHERE "modelName" = 'User'`)
  const oldToNew = new Map(mappings.rows.map(row => [row.oldId, Number(row.newId)]))
  if (oldToNew.size !== mappings.rows.length) throw new Error('User 旧 ID 映射重复')
  const results = []
  for (const table of tables) {
    const [before, after] = await Promise.all([
      source.query(`SELECT * FROM "${table.name}"`),
      target.query(`SELECT * FROM "${table.name}"`),
    ])
    if (before.rows.length !== after.rows.length) throw new Error(`${table.name} 行数不一致`)
    const targetById = new Map(after.rows.map(row => [row.id, row]))
    if (targetById.size !== after.rows.length) throw new Error(`${table.name} 数字主键重复`)
    let primaryMap = null
    if (table.mappedPrimaryKey) {
      const mappings = await target.query(`SELECT "oldId", "newId" FROM "ResourceIdMigrationMap"
        WHERE "modelName" = $1`, [table.name])
      primaryMap = new Map(mappings.rows.map(row => [row.oldId, Number(row.newId)]))
      if (primaryMap.size !== mappings.rows.length) throw new Error(`${table.name} 主键映射重复`)
    }
    let linked = 0
    for (const original of before.rows) {
      const expected = { ...original }
      if (primaryMap) expected.id = primaryMap.get(original.id)
      if (expected.id === undefined) throw new Error(`${table.name} ${original.id} 缺少主键映射`)
      for (const column of table.columns) {
        const value = original[column]
        expected[column] = value === null ? null : oldToNew.get(value)
        if (value !== null && expected[column] === undefined) {
          throw new Error(`${table.name} ${original.id} 的 ${column} 缺少 User 映射`)
        }
        if (value !== null) linked++
      }
      const converted = targetById.get(expected.id)
      if (JSON.stringify(expected) !== JSON.stringify(converted)) {
        throw new Error(`${table.name} ${original.id} 内容不一致`)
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
