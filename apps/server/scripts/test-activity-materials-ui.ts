import './reject-direct-test-database'
import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { Client } from 'pg'

const envFile = process.argv[2]
if (!envFile) throw new Error('必须指定可信环境文件')
dotenv.config({ path: path.resolve(envFile) })
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const database = `oi_manager_test_materials_ui_${process.pid}`
const connection = new URL(process.env.DATABASE_URL || '')
if (!['127.0.0.1', 'localhost'].includes(connection.hostname)) throw new Error('只允许本机隔离库')
connection.searchParams.delete('schema')
const admin = new Client({ connectionString: connection.toString() })

async function main() {
  await admin.connect()
  let created = false
  try {
    await admin.query(`CREATE DATABASE "${database}"`)
    created = true
    connection.pathname = `/${database}`
    connection.searchParams.set('schema', 'e2e')
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test',
      DATABASE_URL: connection.toString(), E2E_DATABASE_URL: connection.toString(),
      TEST_DATABASE_IDENTITY: JSON.stringify({ host: connection.hostname, port: connection.port || '5432', database,
        account: decodeURIComponent(connection.username), schema: 'e2e' }) }
    delete env.STORAGE_ROOT
    delete env.TESTDATA_DIR
    for (const args of [
      ['test:ui:prepare'],
      ['exec', 'playwright', 'test', 'e2e/tests/activity-materials.spec.ts', '--config=playwright.activity-materials.config.ts', '--project=chromium-desktop'],
    ]) {
      const result = spawnSync('pnpm', args, { cwd: root, env, stdio: 'inherit' })
      if (result.status !== 0) { process.exitCode = result.status || 1; break }
    }
  } finally {
    if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`)
    await admin.end()
  }
}
main().catch(error => {
  console.error(error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/[^@\s]+@/g, 'postgresql://***@') : '资料页面专项失败')
  process.exitCode = 1
})
