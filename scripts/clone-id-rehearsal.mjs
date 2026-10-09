import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, sourceName, targetName] = process.argv.slice(2)
const isolated = /^oi_manager_[a-z0-9_]*(?:rehearsal|verify|audit)[a-z0-9_]*$/
if (!path.isAbsolute(envFile ?? '') || !isolated.test(sourceName ?? '')
  || !isolated.test(targetName ?? '') || sourceName === targetName) {
  throw new Error('要求绝对路径环境文件和两个不同的隔离数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/postgres'
const client = new Client({ connectionString: url.toString() })
const quote = value => `"${value.replaceAll('"', '""')}"`
const archive = `/tmp/${targetName}.dump`
function run(args) {
  const result = spawnSync('docker', ['exec', 'oi-postgres', ...args], { encoding: 'utf8',
    timeout: 600_000, maxBuffer: 4 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`隔离库备份恢复失败: ${result.error?.message || result.stderr?.slice(-1200) || result.status}`)
}

try {
  await client.connect()
  const databases = await client.query('SELECT datname FROM pg_database WHERE datname IN ($1, $2)', [sourceName, targetName])
  if (!databases.rows.some(row => row.datname === sourceName)
    || databases.rows.some(row => row.datname === targetName)) {
    throw new Error('来源库不存在或目标库已存在，拒绝覆盖')
  }
  const sessions = await client.query(`SELECT COUNT(*)::integer AS count FROM pg_stat_activity
    WHERE datname = $1 AND pid <> pg_backend_pid()`, [sourceName])
  if (!sessions.rows[0].count) {
    await client.query(`CREATE DATABASE ${quote(targetName)} WITH TEMPLATE ${quote(sourceName)}`)
  } else {
    if (spawnSync('docker', ['exec', 'oi-postgres', 'test', '-e', archive]).status === 0) {
      throw new Error('隔离备份文件已存在，拒绝覆盖')
    }
    run(['pg_dump', '-U', decodeURIComponent(url.username), '-d', sourceName,
      '--format=custom', '--file', archive])
    await client.query(`CREATE DATABASE ${quote(targetName)} WITH TEMPLATE template0`)
    run(['pg_restore', '-U', decodeURIComponent(url.username), '--exit-on-error',
      '--no-owner', '--no-privileges', '--dbname', targetName, archive])
  }
  const counts = {}
  for (const database of [sourceName, targetName]) {
    const nextUrl = new URL(url)
    nextUrl.pathname = '/' + database
    const db = new Client({ connectionString: nextUrl.toString() })
    try {
      await db.connect()
      counts[database] = {}
      for (const table of ['Problem', 'Contest', 'Submission', 'ResourceIdMigrationMap']) {
        counts[database][table] = Number((await db.query(`SELECT COUNT(*) AS count FROM ${quote(table)}`)).rows[0].count)
      }
    } finally {
      await db.end().catch(() => undefined)
    }
  }
  if (JSON.stringify(counts[sourceName]) !== JSON.stringify(counts[targetName])) {
    throw new Error('隔离克隆的关键表记录数不一致')
  }
  console.log(JSON.stringify({ source: sourceName, target: targetName,
    mode: sessions.rows[0].count ? 'consistent_dump_restore' : 'template',
    counts: counts[targetName], status: 'ISOLATED_CLONE_CREATED' }))
} finally {
  await client.end().catch(() => undefined)
}
