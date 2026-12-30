import './reject-direct-test-database'
import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { Client } from 'pg'

const envFile = process.argv[2]
if (!envFile) throw new Error('必须指定只用于读取连接配置的环境文件')
dotenv.config({ path: path.resolve(envFile) })
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const database = `oi_manager_test_materials_${process.pid}`
if (!/^oi_manager_test_materials_\d+$/.test(database)) throw new Error('隔离库名无效')
const connection = new URL(process.env.DATABASE_URL || '')
if (!['127.0.0.1', 'localhost'].includes(connection.hostname)) throw new Error('测试只允许本机 PostgreSQL')
connection.searchParams.delete('schema')
const admin = new Client({ connectionString: connection.toString() })

async function main() {
  await admin.connect()
  let created = false
  try {
    await admin.query(`CREATE DATABASE "${database}"`)
    created = true
    connection.pathname = `/${database}`
    connection.searchParams.set('schema', 'test')
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', DATABASE_URL: connection.toString(), TEST_DATABASE_URL: connection.toString(),
      TEST_DATABASE_IDENTITY: JSON.stringify({ host: connection.hostname, port: connection.port || '5432', database,
        account: decodeURIComponent(connection.username), schema: 'test' }) }
    delete env.STORAGE_ROOT
    delete env.TESTDATA_DIR
    for (const args of [
      ['exec', 'prisma', 'db', 'push', '--skip-generate'],
      ['exec', 'vitest', 'run', 'tests/activity-materials.test.ts',
        ...(process.env.ACTIVITY_MATERIALS_TEST_PATTERN ? ['-t', process.env.ACTIVITY_MATERIALS_TEST_PATTERN] : [])],
    ]) {
      const result = spawnSync('pnpm', args, { cwd: root, env, stdio: 'inherit' })
      if (result.status !== 0) { process.exitCode = result.status || 1; break }
    }
  } finally {
    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`)
    await admin.end()
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/g, 'postgresql://***@') : '专项测试失败'); process.exitCode = 1 })
