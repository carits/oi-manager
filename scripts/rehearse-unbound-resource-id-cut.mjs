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

dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
const client = new Client({ connectionString: url.toString() })
const fields = [
  { table: 'LoginLog', column: 'userId', model: 'User' },
  { table: 'UserStatusLog', column: 'operatorId', model: 'User' },
  { table: 'UserStatusLog', column: 'targetId', model: 'User' },
  { table: 'School', column: 'currentPrincipalMembershipId', model: 'OrganizationMembership' },
  { table: 'OrganizationStudentProfile', column: 'headTeacherMembershipId', model: 'OrganizationMembership' },
]
const quote = value => `"${value.replaceAll('"', '""')}"`

try {
  await client.connect()
  await client.query('BEGIN')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('隔离库身份不一致')
  await client.query("SET LOCAL statement_timeout = '2min'")
  await client.query('LOCK TABLE "LoginLog", "UserStatusLog", "School", "OrganizationStudentProfile" IN ACCESS EXCLUSIVE MODE')
  const checks = []
  for (const field of fields) {
    const { table, column, model } = field
    const metadata = await client.query(`SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, [table, column])
    const currentType = metadata.rows[0]?.data_type
    if (!['text', 'character varying', 'integer'].includes(currentType)) {
      throw new Error(`${table}.${column} 类型不符合预期`)
    }
    const before = await client.query(`SELECT COUNT(*)::integer AS total,
      COUNT(${quote(column)})::integer AS linked FROM ${quote(table)}`)
    const mappingColumn = currentType === 'integer' ? '"newId"' : '"oldId"'
    const missing = await client.query(`SELECT COUNT(*)::integer AS count FROM ${quote(table)} AS record
      WHERE record.${quote(column)} IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
        WHERE mapping."modelName" = $1
          AND mapping.${mappingColumn}::text = record.${quote(column)}::text)`, [model])
    if (missing.rows[0].count !== 0) throw new Error(`${table}.${column} 存在未映射的用户`)
    checks.push({ ...field, currentType, ...before.rows[0] })
  }
  if (checks.some(field => field.currentType !== 'integer')) {
    await client.query(`CREATE FUNCTION "_unbound_resource_id_map"(model_name text, old_id text)
      RETURNS integer LANGUAGE plpgsql STABLE STRICT AS $map$
      DECLARE next_id bigint;
      BEGIN
        SELECT "newId" INTO next_id FROM "ResourceIdMigrationMap"
          WHERE "modelName" = model_name AND "oldId" = old_id;
        IF next_id IS NULL OR next_id < 1 OR next_id > 2147483647 THEN
          RAISE EXCEPTION 'No valid numeric resource ID mapping for unbound reference';
        END IF;
        RETURN next_id::integer;
      END;
      $map$`)
    for (const { table, column, model, currentType } of checks) {
      if (currentType === 'integer') continue
      await client.query(`ALTER TABLE ${quote(table)} ALTER COLUMN ${quote(column)} TYPE integer
        USING "_unbound_resource_id_map"('${model}', ${quote(column)})`)
    }
    await client.query('DROP FUNCTION "_unbound_resource_id_map"(text, text)')
  }
  for (const { table, column, model, total, linked } of checks) {
    const after = await client.query(`SELECT COUNT(*)::integer AS total,
      COUNT(${quote(column)})::integer AS linked FROM ${quote(table)}`)
    if (after.rows[0].total !== total || after.rows[0].linked !== linked) {
      throw new Error(`${table}.${column} 行数或关联数发生变化`)
    }
    const invalid = await client.query(`SELECT COUNT(*)::integer AS count FROM ${quote(table)} AS record
      WHERE record.${quote(column)} IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM ${quote(model)} AS resource WHERE resource.id = record.${quote(column)})`)
    if (invalid.rows[0].count !== 0) throw new Error(`${table}.${column} 数字用户引用未对齐`)
  }
  await client.query('COMMIT')
  console.log(JSON.stringify({ database: databaseName,
    fields: checks.map(({ table, column, model, total, linked }) => ({ table, column, model, total, linked })),
    status: 'ISOLATED_REHEARSAL_ONLY' }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
