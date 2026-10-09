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
  await client.query("SET LOCAL statement_timeout = '5min'")
  await client.query('LOCK TABLE "Organization", "School" IN ACCESS EXCLUSIVE MODE')
  const columns = await client.query(`SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'School'
      AND column_name IN ('id', 'organizationId')`)
  const types = new Map(columns.rows.map(row => [row.column_name, row.data_type]))
  const alreadyConverted = types.get('id') === 'integer' && !types.has('organizationId')
  if (!alreadyConverted && !(
    ['text', 'character varying'].includes(types.get('id')) && types.get('organizationId') === 'integer'
  )) throw new Error('School 的主键或组织引用类型不符合已审计结构')
  const total = await client.query('SELECT COUNT(*)::integer AS count FROM "School"')
  const organizationTotal = await client.query('SELECT COUNT(*)::integer AS count FROM "Organization"')
  if (total.rows[0].count !== organizationTotal.rows[0].count) {
    throw new Error('School 与 Organization 记录数不一致')
  }
  if (!alreadyConverted) {
    const coverage = await client.query(`SELECT COUNT("organizationId")::integer AS linked,
      COUNT(DISTINCT "organizationId")::integer AS distinct_ids FROM "School"`)
    if (coverage.rows[0].linked !== total.rows[0].count
      || coverage.rows[0].distinct_ids !== total.rows[0].count) {
      throw new Error('School 没有与 Organization 一对一完整对应')
    }
    const inbound = await client.query(`SELECT COUNT(*)::integer AS count FROM pg_constraint
      WHERE contype = 'f' AND confrelid = '"School"'::regclass`)
    if (inbound.rows[0].count !== 0) throw new Error('School.id 存在未迁移的入站外键')
    const required = await client.query(`SELECT conname FROM pg_constraint
      WHERE conrelid = '"School"'::regclass
        AND conname IN ('School_pkey', 'School_organizationId_fkey') ORDER BY conname`)
    if (required.rows.map(row => row.conname).join(',')
      !== 'School_organizationId_fkey,School_pkey') throw new Error('School 约束与已审计结构不一致')
    const redundant = await client.query(`SELECT COUNT(*)::integer AS count FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'School'
        AND indexname = 'School_organizationId_key'`)
    if (redundant.rows[0].count !== 1) throw new Error('School.organizationId 唯一索引缺失')
    await client.query(`INSERT INTO "ResourceIdMigrationMap" ("modelName", "oldId", "newId")
      SELECT 'School', id, "organizationId"::bigint FROM "School"
      ON CONFLICT ("modelName", "oldId") DO NOTHING`)
    const mismatched = await client.query(`SELECT COUNT(*)::integer AS count FROM "School" AS school
      LEFT JOIN "ResourceIdMigrationMap" AS mapping
        ON mapping."modelName" = 'School' AND mapping."oldId" = school.id
      WHERE mapping."newId" IS DISTINCT FROM school."organizationId"::bigint`)
    if (mismatched.rows[0].count !== 0) throw new Error('School 旧新 ID 映射冲突')
    await client.query('ALTER TABLE "School" DROP CONSTRAINT "School_organizationId_fkey"')
    await client.query('ALTER TABLE "School" DROP CONSTRAINT "School_pkey"')
    await client.query('DROP INDEX "School_organizationId_key"')
    await client.query('ALTER TABLE "School" DROP COLUMN "id"')
    await client.query('ALTER TABLE "School" RENAME COLUMN "organizationId" TO "id"')
    await client.query('ALTER TABLE "School" ALTER COLUMN "id" SET NOT NULL')
    await client.query('ALTER TABLE "School" ADD CONSTRAINT "School_pkey" PRIMARY KEY ("id")')
    await client.query(`ALTER TABLE "School" ADD CONSTRAINT "School_id_fkey"
      FOREIGN KEY ("id") REFERENCES "Organization"("id") ON UPDATE CASCADE ON DELETE RESTRICT`)
  }
  const missing = await client.query(`SELECT COUNT(*)::integer AS count FROM "School" AS school
    LEFT JOIN "Organization" AS organization ON organization.id = school.id
    WHERE organization.id IS NULL`)
  const mapped = await client.query(`SELECT COUNT(*)::integer AS count FROM "School" AS school
    JOIN "ResourceIdMigrationMap" AS mapping
      ON mapping."modelName" = 'School' AND mapping."newId" = school.id`)
  if (missing.rows[0].count !== 0 || mapped.rows[0].count !== total.rows[0].count) {
    throw new Error('共享主键或历史映射对账失败')
  }
  await client.query('COMMIT')
  console.log(JSON.stringify({ database: databaseName, schools: total.rows[0].count,
    mapped: mapped.rows[0].count, status: 'ISOLATED_REHEARSAL_ONLY' }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
