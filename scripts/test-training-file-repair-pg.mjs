throw new Error('此旧演练需要直接写库，已禁止执行。请改用隔离服务 API 或内存模拟。')
// 隔离 PG 演练：仅在指定 quality 数据库中新建独占 schema，不重置其他测试数据。
import fs from 'node:fs/promises'
import { openSync, closeSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const requireServer = createRequire(path.join(root, 'apps/server/package.json'))
const envFile = process.argv[2]
const artifactRoot = process.argv[3]
const pgContainer = process.argv[4]
if (pgContainer && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(pgContainer)) throw new Error('PostgreSQL 容器名称无效')
if (!envFile || !artifactRoot) throw new Error('需要只读源配置路径和受限测试产物目录')
requireServer('dotenv').config({ path: envFile, quiet: true })
const url = new URL(process.env.DATABASE_URL)
url.pathname = '/oi_manager_quality_20261025'
url.search = ''
const schema = `training_file_repair_${Date.now()}`
const { Client } = requireServer('pg')
const db = new Client({ connectionString: url.toString() })
const sha = text => createHash('sha256').update(text).digest('hex')
const directory = await fs.mkdtemp(path.join(path.resolve(artifactRoot), 'file-repair-pg-'))
await fs.chmod(directory, 0o700)
try {
  await db.connect()
  assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name, 'oi_manager_quality_20261025')
  await db.query(`CREATE SCHEMA "${schema}"`)
  await db.query(`SET search_path = "${schema}"`)
  await db.query(`
    CREATE TABLE "Problem" (id integer PRIMARY KEY, description text, "solutionMarkdown" text, "solutionPdfUrl" text, "updatedAt" timestamptz DEFAULT now());
    CREATE TABLE "ProblemStatement" (id text PRIMARY KEY, content text, "fileUrl" text, "updatedAt" timestamptz DEFAULT now());
    CREATE TABLE "ProblemAttachment" (id integer PRIMARY KEY, "fileUrl" text);
    CREATE TABLE "TrainingSessionProblem" (id integer PRIMARY KEY, "statementsSnapshot" jsonb);
    CREATE TABLE "ResourceIdMigrationMap" ("modelName" text, "oldId" text, "newId" bigint, PRIMARY KEY("modelName","oldId"), UNIQUE("modelName","newId"));
    CREATE TABLE "File" (id integer PRIMARY KEY);
    CREATE TABLE "ProblemSolutionVersion" (id integer PRIMARY KEY, "contentMarkdown" text);
    INSERT INTO "File" VALUES (55);
    INSERT INTO "ResourceIdMigrationMap" VALUES ('File','old-file',55);
    INSERT INTO "ProblemAttachment" VALUES (28,'/api/files/old-file/download');
    INSERT INTO "TrainingSessionProblem" VALUES (4,'{"attachments":[{"id":28,"fileUrl":"/api/files/old-file/download"}]}');
  `)
  const identity = (await db.query('SELECT current_database() AS database, current_user AS username, current_schema() AS schema, inet_server_addr()::text AS address, inet_server_port() AS port')).rows[0]
  url.searchParams.set('options', `-csearch_path=${schema}`)
  const testEnv = path.join(directory, 'test.env')
  const identityFile = path.join(directory, 'identity.json')
  await fs.writeFile(testEnv, `DATABASE_URL=${JSON.stringify(url.toString())}\n`, { mode: 0o600 })
  await fs.writeFile(identityFile, JSON.stringify(identity), { mode: 0o600 })
  const dump = path.join(directory, 'before.dump')
  const dumpArgs = ['-Fc', '--host', pgContainer ? '127.0.0.1' : url.hostname, '--port', pgContainer ? '5432' : url.port || '5432', '--username', decodeURIComponent(url.username), '--dbname', 'oi_manager_quality_20261025', '--schema', schema]
  const fd = openSync(dump, 'wx', 0o600)
  try {
    execFileSync(pgContainer ? 'docker' : 'pg_dump', pgContainer ? ['exec', '--env', 'PGPASSWORD', pgContainer, 'pg_dump', ...dumpArgs] : dumpArgs, { env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) }, stdio: ['ignore', fd, 'pipe'], timeout: 60_000 })
  } finally { closeSync(fd) }
  const cli = path.join(root, 'scripts/repair-training-file-references.mjs')
  const invoke = (preview, extra = []) => execFileSync(process.execPath, [cli, '--env-file', testEnv, '--identity-file', identityFile, '--preview', preview, ...(pgContainer ? ['--pg-container', pgContainer] : []), ...extra], { encoding: 'utf8', stdio: 'pipe', timeout: 90_000 })
  const preview = path.join(directory, 'preview.json')
  assert.equal(JSON.parse(invoke(preview)).changedRows, 2)
  const applyArgs = ['--apply', '--maintenance-approved', '--expected-preview-sha', sha(await fs.readFile(preview)), '--database-backup', dump, '--receipt-dir', directory]
  assert.equal(JSON.parse(invoke(preview, applyArgs)).rows, 2)
  assert.equal((await db.query('SELECT "fileUrl" FROM "ProblemAttachment" WHERE id=28')).rows[0].fileUrl, '/api/files/55/download')
  assert.equal((await db.query('SELECT "statementsSnapshot" FROM "TrainingSessionProblem" WHERE id=4')).rows[0].statementsSnapshot.attachments[0].id, 28)
  assert.throws(() => invoke(preview, applyArgs), /Command failed/)
  await db.query('UPDATE "ProblemAttachment" SET "fileUrl"=$1 WHERE id=28', ['/api/files/old-file/download'])
  const stale = path.join(directory, 'stale.json')
  invoke(stale)
  const staleArgs = [...applyArgs]
  staleArgs[staleArgs.indexOf('--expected-preview-sha') + 1] = sha(await fs.readFile(stale))
  await db.query('UPDATE "ProblemAttachment" SET "fileUrl"=$1 WHERE id=28', ['/api/files/55/download'])
  assert.throws(() => invoke(stale, staleArgs), /Command failed/)
  await db.query('UPDATE "ProblemAttachment" SET "fileUrl"=$1 WHERE id=28', ['/api/files/missing-file/download'])
  const missing = path.join(directory, 'missing.json')
  assert.equal(JSON.parse(invoke(missing)).blocked, 1)
  console.log(JSON.stringify({ passed: ['preview', 'apply', 'json-identity-preserved', 'replay-rejected', 'stale-preview-rejected', 'unmapped-blocked'], database: identity.database, schema, artifacts: directory, productionWrites: false }))
} finally {
  await db.end()
}
