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

try {
  await client.connect()
  await client.query('BEGIN')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('隔离库身份不一致')
  await client.query("SET LOCAL statement_timeout = '2min'")
  await client.query('LOCK TABLE "LoginLog" IN ACCESS EXCLUSIVE MODE')
  const column = await client.query(`SELECT data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'LoginLog' AND column_name = 'userId'`)
  const currentType = column.rows[0]?.data_type
  if (!['text', 'character varying', 'integer'].includes(currentType)) {
    throw new Error('LoginLog.userId 类型不符合预期')
  }
  const before = await client.query(`SELECT COUNT(*)::integer AS total,
    COUNT("userId")::integer AS linked FROM "LoginLog"`)
  const mappingColumn = currentType === 'integer' ? '"newId"' : '"oldId"'
  const missing = await client.query(`SELECT COUNT(*)::integer AS count FROM "LoginLog" AS log
    WHERE log."userId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
      WHERE mapping."modelName" = 'User' AND mapping.${mappingColumn}::text = log."userId"::text)`)
  if (missing.rows[0].count !== 0) throw new Error('LoginLog.userId 存在未映射的用户')
  if (currentType !== 'integer') {
    await client.query(`CREATE FUNCTION "_login_log_user_id_map"(old_id text)
      RETURNS integer LANGUAGE plpgsql STABLE STRICT AS $map$
      DECLARE next_id bigint;
      BEGIN
        SELECT "newId" INTO next_id FROM "ResourceIdMigrationMap"
          WHERE "modelName" = 'User' AND "oldId" = old_id;
        IF next_id IS NULL OR next_id < 1 OR next_id > 2147483647 THEN
          RAISE EXCEPTION 'No valid numeric User ID mapping for LoginLog';
        END IF;
        RETURN next_id::integer;
      END;
      $map$`)
    await client.query(`ALTER TABLE "LoginLog" ALTER COLUMN "userId" TYPE integer
      USING "_login_log_user_id_map"("userId")`)
    await client.query('DROP FUNCTION "_login_log_user_id_map"(text)')
  }
  const after = await client.query(`SELECT COUNT(*)::integer AS total,
    COUNT("userId")::integer AS linked FROM "LoginLog"`)
  if (after.rows[0].total !== before.rows[0].total
    || after.rows[0].linked !== before.rows[0].linked) {
    throw new Error('LoginLog 行数或关联数发生变化')
  }
  const invalid = await client.query(`SELECT COUNT(*)::integer AS count FROM "LoginLog" AS log
    WHERE log."userId" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "User" AS account WHERE account.id = log."userId")`)
  if (invalid.rows[0].count !== 0) throw new Error('LoginLog 数字用户引用未对齐')
  await client.query('COMMIT')
  console.log(JSON.stringify({ database: databaseName, total: after.rows[0].total,
    linked: after.rows[0].linked, status: 'ISOLATED_REHEARSAL_ONLY' }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
