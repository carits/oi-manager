import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, databaseName] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '')
  || !/^oi_manager_[a-z0-9_]*rehearsal[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('要求绝对路径环境文件和隔离演练数据库名')
}
const audit = spawnSync(process.execPath, [path.join(root, 'scripts/audit-batch-id-conversion.mjs'),
  envFile, databaseName, '--plan'], { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
if (audit.status !== 0) throw new Error(`批量转换预检失败: ${audit.error?.message || audit.stderr?.slice(-1200)}`)
const plan = JSON.parse(audit.stdout)
if (plan.status !== 'PASS_COVERAGE_ONLY' || plan.candidateModels !== 112
  || plan.mappedModels !== 112 || plan.columnOwners?.length !== 477
  || plan.foreignKeys?.length !== 366) {
  throw new Error('候选模型、映射或外键布局不同于已审计隔离库，拒绝猜测转换')
}

dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
const client = new Client({ connectionString: url.toString() })
const quote = value => `"${value.replaceAll('"', '""')}"`
const literal = value => `'${value.replaceAll("'", "''")}'`
const byTable = new Map()
for (const { column, model } of plan.columnOwners) {
  const boundary = column.indexOf('.')
  if (boundary <= 0) throw new Error('列归属格式无效')
  const table = column.slice(0, boundary)
  const field = column.slice(boundary + 1)
  const fields = byTable.get(table) ?? []
  fields.push({ field, model })
  byTable.set(table, fields)
}

try {
  await client.connect()
  await client.query('BEGIN')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('连接数据库身份不一致')
  await client.query("SET LOCAL statement_timeout = '20min'")
  await client.query("SET LOCAL lock_timeout = '5s'")
  for (const fk of plan.foreignKeys) {
    await client.query(`ALTER TABLE ${quote(fk.child)} DROP CONSTRAINT ${quote(fk.name)}`)
  }
  await client.query(`CREATE FUNCTION "_batch_numeric_id_rehearsal"(model_name text, old_id text)
    RETURNS integer LANGUAGE plpgsql STABLE STRICT AS $map$
    DECLARE next_id bigint;
    BEGIN
      SELECT "newId" INTO next_id FROM "ResourceIdMigrationMap"
        WHERE "modelName" = model_name AND "oldId" = old_id;
      IF next_id IS NULL OR next_id < 1 OR next_id > 2147483647 THEN
        RAISE EXCEPTION 'No valid numeric ID mapping for model %', model_name;
      END IF;
      RETURN next_id::integer;
    END;
    $map$`)
  let changedTables = 0
  for (const [table, fields] of byTable) {
    const clauses = fields.map(({ field, model }) =>
      `ALTER COLUMN ${quote(field)} TYPE integer USING "_batch_numeric_id_rehearsal"(${literal(model)}, ${quote(field)})`)
    await client.query(`ALTER TABLE ${quote(table)} ${clauses.join(', ')}`)
    changedTables++
    if (changedTables % 25 === 0) process.stderr.write(`Converted ${changedTables}/${byTable.size} tables\n`)
  }
  for (const model of plan.candidateNames) {
    const sequence = `${model}_id_seq`
    await client.query(`CREATE SEQUENCE ${quote(sequence)}`)
    await client.query(`ALTER SEQUENCE ${quote(sequence)} OWNED BY ${quote(model)}."id"`)
    await client.query(`ALTER TABLE ${quote(model)} ALTER COLUMN "id" SET DEFAULT nextval(${literal('"' + sequence + '"')}::regclass)`)
    await client.query(`SELECT setval(${literal('"' + sequence + '"')}::regclass,
      COALESCE((SELECT MAX(id) FROM ${quote(model)}), 1), EXISTS (SELECT 1 FROM ${quote(model)}))`)
  }
  for (const fk of plan.foreignKeys) {
    await client.query(`ALTER TABLE ${quote(fk.child)} ADD CONSTRAINT ${quote(fk.name)} ${fk.definition}`)
  }
  await client.query('DROP FUNCTION "_batch_numeric_id_rehearsal"(text, text)')
  await client.query('COMMIT')
  console.log(JSON.stringify({ database: databaseName, convertedModels: plan.candidateModels,
    convertedColumns: plan.mappedColumns, convertedTables: changedTables,
    restoredForeignKeys: plan.foreignKeys.length, status: 'DATA_LAYER_ONLY_NOT_FOR_CUTOVER' }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
