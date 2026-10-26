import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import dotenv from 'dotenv'
import pg from 'pg'

// 只对最新正式备份的独立恢复库和全新空库执行迁移，绝不迁移来源库。
async function main() {
  if (!process.argv.includes('--apply')) throw new Error('本任务须显式传入 --apply 才能创建备份和隔离演练库')
  const envFile = process.env.OI_MANAGER_SERVER_ENV
  if (!envFile) throw new Error('必须显式指定来源环境文件')
  const source = new URL(dotenv.parse(fs.readFileSync(envFile)).DATABASE_URL)
  if (!['127.0.0.1', 'localhost'].includes(source.hostname) || source.pathname !== '/oi_manager') throw new Error('来源数据库身份不符合 BOE 约定')
  const container = process.env.OI_MANAGER_DB_CONTAINER || 'oi-postgres'
  if (!/^[a-zA-Z0-9_-]+$/.test(container)) throw new Error('数据库容器名称不合法')
  const root = path.resolve(__dirname, '../../..')
  const out = process.env.SUBMISSION_IO_AUDIT_DIR
  if (!out || !path.isAbsolute(out)) throw new Error('必须显式指定绝对审计输出目录')
  fs.mkdirSync(out, { recursive: true, mode: 0o700 })
  const run = (command: string, args: string[], env = process.env, input?: Buffer) => {
    const result = spawnSync(command, args, { cwd: root, env, input, maxBuffer: 512 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`${command} 执行失败：${String(result.stderr).replace(/postgres(?:ql)?:\/\/[^@\s]+@/g, 'postgresql://***@').slice(-1800)}`)
    return result.stdout
  }
  const postgres = (args: string[], input?: Buffer) => run('docker', ['exec', '-i', container, ...args], process.env, input)
  if (process.argv.includes('--cleanup-rehearsal')) {
    const report = JSON.parse(fs.readFileSync(path.join(out, 'rehearsal.json'), 'utf8'))
    const clone = /^oi_manager_io_clone_(\d+)$/.exec(report.databases?.clone || '')
    if (!report.passed || !clone || report.databases?.empty !== 'oi_manager_io_empty_' + clone[1]
      || report.backupPath !== path.join(out, 'before-io-migration.dump')) throw new Error('只允许清理本次已通过演练的两个隔离库')
    const retained = fs.readFileSync(report.backupPath)
    if (crypto.createHash('sha256').update(retained).digest('hex') !== report.backupHash) throw new Error('保留备份摘要不匹配')
    postgres(['pg_restore', '--list'], retained)
    // dropdb 不带 force；仍有使用者时拒绝清理，不触碰来源库或测试共用库。
    for (const name of [report.databases.clone, report.databases.empty]) {
      postgres(['dropdb', '--if-exists', '-U', decodeURIComponent(source.username), name])
    }
    fs.writeFileSync(path.join(out, 'rehearsal-cleanup.json'), JSON.stringify({
      databases: report.databases, backupRetained: report.backupPath, cleanedAt: new Date().toISOString(),
    }) + '\n', { mode: 0o600 })
    console.log('本次隔离演练库已清理，正式库、备份和对账报告保留')
    return
  }
  const backup = postgres(['pg_dump', '-U', decodeURIComponent(source.username), '-d', 'oi_manager', '-Fc'])
  if (!backup.length) throw new Error('备份为空')
  postgres(['pg_restore', '--list'], backup)
  const backupPath = path.join(out, 'before-io-migration.dump')
  fs.writeFileSync(backupPath, backup, { mode: 0o600, flag: 'wx' })
  const sha256 = (input: string | Buffer) => crypto.createHash('sha256').update(input).digest('hex')
  const backupHash = sha256(backup)
  if (sha256(fs.readFileSync(backupPath)) !== backupHash) throw new Error('备份落盘校验失败')
  const names = { clone: `oi_manager_io_clone_${process.pid}`, empty: `oi_manager_io_empty_${process.pid}` }
  const urls = Object.fromEntries(Object.entries(names).map(([kind, name]) => {
    if (!/^oi_manager_io_(clone|empty)_\d+$/.test(name)) throw new Error('隔离数据库命名越界')
    const url = new URL(source)
    url.pathname = '/' + name
    url.search = '?schema=public'
    return [kind, url.toString()]
  }))
  const connect = async (url: string, expected: string) => {
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    const result = await client.query('SELECT current_database() AS db, current_user AS account, current_schema() AS schema')
    if (result.rows[0].db !== expected || result.rows[0].account !== decodeURIComponent(source.username) || result.rows[0].schema !== 'public') throw new Error('隔离数据库连接身份不匹配')
    return client
  }
  const counts = async (client: pg.Client) => {
    const result: Record<string, string> = {}
    for (const { tablename } of (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations' ORDER BY tablename")).rows) {
      const quoted = '"' + tablename.replaceAll('"', '""') + '"'
      result[tablename] = (await client.query(`SELECT count(*)::text AS count FROM public.${quoted}`)).rows[0].count
    }
    return result
  }
  const history = async (client: pg.Client) => {
    const result: Record<string, string> = {}
    for (const table of ['Submission', 'JudgeRun', 'JudgeAttempt', 'TrainingSessionProblemDraft', 'ContestProblem']) {
      const expression = table === 'ContestProblem' ? "to_jsonb(t) - 'submissionIo'" : 'to_jsonb(t)'
      result[table] = (await client.query(`SELECT md5(coalesce(string_agg(digest, '' ORDER BY digest), '')) AS hash FROM (SELECT md5((${expression})::text) AS digest FROM public."${table}" t) rows`)).rows[0].hash
    }
    return result
  }
  const signatureSql = fs.readFileSync(path.join(root, 'scripts/sql/public-schema-signature.sql'), 'utf8')
  for (const name of Object.values(names)) postgres(['createdb', '-U', decodeURIComponent(source.username), '-O', decodeURIComponent(source.username), name])
  postgres(['pg_restore', '-U', decodeURIComponent(source.username), '-d', names.clone, '--exit-on-error', '--no-owner'], backup)
  const clone = await connect(urls.clone, names.clone)
  const before = { counts: await counts(clone), history: await history(clone) }
  await clone.end()
  const envFor = (url: string) => ({ ...process.env, DATABASE_URL: url, APP_ENV: 'test', NODE_ENV: 'test' })
  run('pnpm', ['--filter', 'server', 'exec', 'prisma', 'migrate', 'deploy'], envFor(urls.clone))
  const migrated = await connect(urls.clone, names.clone)
  const after = { counts: await counts(migrated), history: await history(migrated) }
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('迁移前后历史数量或内容摘要不一致')
  const column = await migrated.query(`SELECT is_nullable, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='ContestProblem' AND column_name='submissionIo'`)
  if (column.rows[0]?.is_nullable !== 'YES' || column.rows[0]?.data_type !== 'jsonb') throw new Error('比赛 IO 字段结构不正确')
  if (Number((await migrated.query('SELECT count(*) FROM "ContestProblem" WHERE "submissionIo" IS NOT NULL')).rows[0].count)) throw new Error('迁移意外改写现有比赛题目')
  const cloneSignature = sha256((await migrated.query(signatureSql)).rows.map(row => row.entry).join('\n'))
  await migrated.end()
  run('pnpm', ['--filter', 'server', 'exec', 'tsx', 'scripts/bootstrap-clean-database.ts'], envFor(urls.empty))
  run('pnpm', ['--filter', 'server', 'exec', 'tsx', 'scripts/bootstrap-clean-database.ts', '--apply'], envFor(urls.empty))
  const empty = await connect(urls.empty, names.empty)
  const emptySignature = sha256((await empty.query(signatureSql)).rows.map(row => row.entry).join('\n'))
  await empty.end()
  if (cloneSignature !== emptySignature) throw new Error('恢复库升级与全新 baseline 的结构签名不一致')
  const report = { passed: true, backupPath, backupHash, backupSize: backup.length, databases: names, schemaSignature: cloneSignature, before, after }
  fs.writeFileSync(path.join(out, 'rehearsal.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
  console.log(JSON.stringify({ passed: true, report: path.join(out, 'rehearsal.json'), tables: Object.keys(after.counts).length, schemaSignature: cloneSignature }))
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
