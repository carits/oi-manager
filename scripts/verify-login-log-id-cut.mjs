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
  const mappings = await target.query(`SELECT "oldId", "newId" FROM "ResourceIdMigrationMap"
    WHERE "modelName" = 'User'`)
  const oldToNew = new Map(mappings.rows.map(row => [row.oldId, Number(row.newId)]))
  if (oldToNew.size !== mappings.rows.length) throw new Error('User 旧 ID 映射重复')
  const [before, after] = await Promise.all([
    source.query('SELECT * FROM "LoginLog" ORDER BY id'),
    target.query('SELECT * FROM "LoginLog" ORDER BY id'),
  ])
  if (before.rows.length !== after.rows.length) throw new Error('LoginLog 行数不一致')
  let linked = 0
  for (let i = 0; i < before.rows.length; i++) {
    const original = before.rows[i]
    const converted = after.rows[i]
    const numericId = original.userId === null ? null : oldToNew.get(original.userId)
    if (original.userId !== null && numericId === undefined) {
      throw new Error(`LoginLog ${original.id} 缺少 User 映射`)
    }
    if (numericId !== null) linked++
    if (JSON.stringify({ ...original, userId: numericId }) !== JSON.stringify(converted)) {
      throw new Error(`LoginLog ${original.id} 内容或顺序不一致`)
    }
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    checkedRows: before.rows.length, linkedRows: linked, status: 'PASS_ISOLATED_ONLY' }))
} finally {
  await source.query('ROLLBACK').catch(() => undefined)
  await target.query('ROLLBACK').catch(() => undefined)
  await source.end().catch(() => undefined)
  await target.end().catch(() => undefined)
}
