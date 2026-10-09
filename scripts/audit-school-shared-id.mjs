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
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const actual = await client.query('SELECT current_database() AS name')
  if (actual.rows[0]?.name !== databaseName) throw new Error('隔离库身份不一致')
  const school = await client.query(`SELECT COUNT(*)::integer AS total,
    COUNT("organizationId")::integer AS linked,
    COUNT(*) FILTER (WHERE "organizationId" IS NULL)::integer AS unlinked,
    COUNT(*) FILTER (WHERE "organizationId" IS NULL AND "directoryStatus" <> 'legacy')::integer AS active_unlinked
    FROM "School"`)
  const byStatus = await client.query(`SELECT "directoryStatus" AS status,
    COUNT(*)::integer AS total,
    COUNT("organizationId")::integer AS linked
    FROM "School" GROUP BY "directoryStatus" ORDER BY "directoryStatus"`)
  const organization = await client.query(`SELECT COUNT(*)::integer AS total,
    COUNT(school.id)::integer AS with_school
    FROM "Organization" AS organization
    LEFT JOIN "School" AS school ON school."organizationId" = organization.id`)
  const stringReferences = await client.query(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND data_type IN ('text', 'character varying')
      AND (column_name ILIKE '%school%id%' OR column_name ILIKE '%school%')
    ORDER BY table_name, column_name`)
  const constraints = await client.query(`SELECT constraint_info.conname AS name,
    constraint_info.contype AS type, pg_get_constraintdef(constraint_info.oid) AS definition
    FROM pg_constraint AS constraint_info
    WHERE constraint_info.conrelid = '"School"'::regclass
      OR constraint_info.confrelid = '"School"'::regclass
    ORDER BY constraint_info.conname`)
  const indexes = await client.query(`SELECT indexname AS name, indexdef AS definition
    FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'School' ORDER BY indexname`)
  console.log(JSON.stringify({ database: databaseName, school: school.rows[0],
    byStatus: byStatus.rows, organization: organization.rows[0],
    schoolNamedStringColumns: stringReferences.rows, constraints: constraints.rows,
    indexes: indexes.rows,
    status: 'READ_ONLY' }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
