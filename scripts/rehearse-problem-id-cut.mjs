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
const quote = value => `"${value.replaceAll('"', '""')}"`
const key = (table, column) => `${table}.${column}`

const unboundInternal = [
  ['OjFetchJob', 'createdProblemId'],
  ['ProblemJudgeProgramVersion', 'problemId'],
  ['ProblemDataGenerationCase', 'problemId'],
  ['ProblemCandidatePolicy', 'problemId'],
  ['Submission', 'problemInternalId'],
]

try {
  await client.connect()
  await client.query('BEGIN')
  await client.query("SET LOCAL statement_timeout = '10min'")
  await client.query("SET LOCAL lock_timeout = '5s'")
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('连接数据库身份不一致')

  const mapping = await client.query(`SELECT COUNT(*)::integer AS count FROM "Problem" AS problem
    JOIN "ResourceIdMigrationMap" AS mapping ON mapping."modelName" = 'Problem' AND mapping."oldId" = problem.id
    WHERE mapping."newId" BETWEEN 1 AND 2147483647`)
  const problemCount = await client.query('SELECT COUNT(*)::integer AS count FROM "Problem"')
  const mapCount = await client.query(`SELECT COUNT(*)::integer AS count FROM "ResourceIdMigrationMap" WHERE "modelName" = 'Problem'`)
  if (!problemCount.rows[0].count || mapping.rows[0].count !== problemCount.rows[0].count
    || mapCount.rows[0].count !== problemCount.rows[0].count) {
    throw new Error('题目与有效旧新映射不是一一对应')
  }

  const constraints = await client.query(`
    SELECT child.relname AS child, parent.relname AS parent, fk.conname AS name,
      pg_get_constraintdef(fk.oid) AS definition,
      ARRAY(SELECT att.attname::text FROM unnest(fk.conkey) WITH ORDINALITY AS position(number, ordinal)
        JOIN pg_attribute AS att ON att.attrelid = fk.conrelid AND att.attnum = position.number
        ORDER BY position.ordinal) AS child_columns,
      ARRAY(SELECT att.attname::text FROM unnest(fk.confkey) WITH ORDINALITY AS position(number, ordinal)
        JOIN pg_attribute AS att ON att.attrelid = fk.confrelid AND att.attnum = position.number
        ORDER BY position.ordinal) AS parent_columns
    FROM pg_constraint AS fk
    JOIN pg_class AS child ON child.oid = fk.conrelid
    JOIN pg_class AS parent ON parent.oid = fk.confrelid
    WHERE fk.contype = 'f' AND fk.connamespace = 'public'::regnamespace
  `)
  const direct = constraints.rows.filter(row => row.parent === 'Problem'
    && row.parent_columns.includes('id'))
  if (direct.length !== 39) throw new Error(`预期 39 条直接题目外键，实际 ${direct.length}`)

  const affected = new Set([key('Problem', 'id')])
  for (const [table, column] of unboundInternal) affected.add(key(table, column))
  let changed = true
  while (changed) {
    changed = false
    for (const fk of constraints.rows) {
      for (let index = 0; index < fk.parent_columns.length; index++) {
        if (!affected.has(key(fk.parent, fk.parent_columns[index]))) continue
        const child = key(fk.child, fk.child_columns[index])
        if (!affected.has(child)) {
          affected.add(child)
          changed = true
        }
      }
    }
  }

  const columns = [...affected].map(item => {
    const boundary = item.indexOf('.')
    return { table: item.slice(0, boundary), column: item.slice(boundary + 1) }
  })
  for (const { table, column } of columns) {
    const sourceType = await client.query(`SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`, [table, column])
    if (!['text', 'character varying'].includes(sourceType.rows[0]?.data_type)) {
      throw new Error(`${table}.${column} 不再是旧字符串列，禁止重复演练或猜测类型`)
    }
  }

  const dropped = constraints.rows.filter(fk => fk.child_columns.some(column => affected.has(key(fk.child, column)))
    || fk.parent_columns.some(column => affected.has(key(fk.parent, column))))
  for (const fk of dropped) {
    await client.query(`ALTER TABLE ${quote(fk.child)} DROP CONSTRAINT ${quote(fk.name)}`)
  }
  await client.query(`CREATE FUNCTION "_problem_numeric_id_rehearsal"(old_id text) RETURNS integer
    LANGUAGE plpgsql STABLE STRICT AS $map$
    DECLARE next_id bigint;
    BEGIN
      SELECT "newId" INTO next_id FROM "ResourceIdMigrationMap"
        WHERE "modelName" = 'Problem' AND "oldId" = old_id;
      IF next_id IS NULL OR next_id < 1 OR next_id > 2147483647 THEN
        RAISE EXCEPTION 'No valid numeric Problem ID mapping for %', old_id;
      END IF;
      RETURN next_id::integer;
    END;
    $map$`)

  for (const { table, column } of columns) {
    await client.query(`ALTER TABLE ${quote(table)} ALTER COLUMN ${quote(column)} TYPE integer
      USING "_problem_numeric_id_rehearsal"(${quote(column)})`)
  }
  await client.query(`UPDATE "File" SET "ownerId" = "_problem_numeric_id_rehearsal"("ownerId")::text
    WHERE "ownerType" = 'problem'`)
  const ledgerProblemIds = await client.query(`SELECT COUNT(*)::integer AS count FROM "EvaluationCreditLedgerEntry"
    WHERE "metadata" ? 'problemId' AND jsonb_typeof("metadata"->'problemId') = 'string'`)
  const unmappedLedgerIds = await client.query(`SELECT COUNT(*)::integer AS count FROM "EvaluationCreditLedgerEntry" AS item
    WHERE item."metadata" ? 'problemId' AND jsonb_typeof(item."metadata"->'problemId') = 'string'
      AND NOT EXISTS (SELECT 1 FROM "ResourceIdMigrationMap" AS mapping
        WHERE mapping."modelName" = 'Problem' AND mapping."oldId" = item."metadata"->>'problemId')`)
  if (unmappedLedgerIds.rows[0].count) throw new Error('额度流水 metadata.problemId 存在未映射的内部题目 ID')
  const ledgerGuard = await client.query(`SELECT tgenabled FROM pg_trigger
    WHERE tgrelid = '"EvaluationCreditLedgerEntry"'::regclass
      AND tgname = 'EvaluationCreditLedgerEntry_prevent_mutation' AND NOT tgisinternal`)
  if (ledgerGuard.rows.length !== 1 || ledgerGuard.rows[0].tgenabled !== 'O') {
    throw new Error('额度流水不可变触发器状态异常，拒绝迁移')
  }
  await client.query('ALTER TABLE "EvaluationCreditLedgerEntry" DISABLE TRIGGER "EvaluationCreditLedgerEntry_prevent_mutation"')
  await client.query(`UPDATE "EvaluationCreditLedgerEntry"
    SET "metadata" = jsonb_set("metadata", '{problemId}',
      to_jsonb("_problem_numeric_id_rehearsal"("metadata"->>'problemId')), false)
    WHERE "metadata" ? 'problemId' AND jsonb_typeof("metadata"->'problemId') = 'string'`)
  await client.query('ALTER TABLE "EvaluationCreditLedgerEntry" ENABLE TRIGGER "EvaluationCreditLedgerEntry_prevent_mutation"')
  await client.query('CREATE SEQUENCE "Problem_id_seq"')
  await client.query('ALTER SEQUENCE "Problem_id_seq" OWNED BY "Problem"."id"')
  await client.query(`ALTER TABLE "Problem" ALTER COLUMN "id" SET DEFAULT nextval('"Problem_id_seq"'::regclass)`)
  await client.query(`SELECT setval('"Problem_id_seq"'::regclass, (SELECT MAX(id) FROM "Problem"), true)`)
  for (const fk of dropped) {
    await client.query(`ALTER TABLE ${quote(fk.child)} ADD CONSTRAINT ${quote(fk.name)} ${fk.definition}`)
  }
  await client.query('DROP FUNCTION "_problem_numeric_id_rehearsal"(text)')
  await client.query('COMMIT')
  console.log(JSON.stringify({ database: databaseName, problemMappings: mapCount.rows[0].count,
    convertedColumns: columns.length, affectedTables: new Set(columns.map(item => item.table)).size,
    restoredForeignKeys: dropped.length, migratedLedgerMetadata: ledgerProblemIds.rows[0].count,
    status: 'DATA_LAYER_ONLY_NOT_FOR_CUTOVER' }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
