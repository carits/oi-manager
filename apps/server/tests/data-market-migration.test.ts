import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { assertConnectedTestIdentity, isolatedTestTarget } from './helpers/test-database-safety'

const migration = fs.readFileSync(path.resolve(__dirname, '../prisma/migrations/20261026121000_data_entitlement_beneficiary_slot/migration.sql'), 'utf8')
const audit = fs.readFileSync(path.resolve(__dirname, '../../../scripts/sql/audit-data-market-entitlements.sql'), 'utf8')

/** 最小旧结构夹具验证非空回填与拒绝；完整结构一致性另由官方双路径演练验证。 */
async function withHistoricalFixture(run: (client: Client, namespace: string) => Promise<void>) {
  const target = isolatedTestTarget(process.env, path.resolve(__dirname, '..'))
  const client = new Client({ connectionString: target.url, options: '-c search_path=' + target.identity.schema })
  const namespace = 'e2e_market_migration_' + crypto.randomBytes(6).toString('hex')
  if (!/^e2e_market_migration_[a-f0-9]{12}$/.test(namespace)) throw new Error('迁移夹具命名无效')
  await client.connect()
  let created = false
  try {
    const actual = await client.query('SELECT current_database() AS database, current_user AS account, current_schema() AS schema')
    assertConnectedTestIdentity(target.identity, actual.rows[0])
    await client.query('CREATE SCHEMA "' + namespace + '"')
    created = true
    await client.query('SET search_path TO "' + namespace + '", "' + target.identity.schema + '"')
    await client.query(`
      CREATE TABLE "DataProduct" (id int PRIMARY KEY, "problemId" int NOT NULL, slot "ProblemTestSetSlotKind" NOT NULL, "updatePolicy" text NOT NULL);
      CREATE TABLE "DataPurchase" (id int PRIMARY KEY, "dataProductId" int NOT NULL, "buyerUserId" int NOT NULL,
        "buyerOrganizationId" int, "contestId" int, "licenseType" "DataLicenseType" NOT NULL, status text NOT NULL);
      CREATE TABLE "DataEntitlement" (id text PRIMARY KEY, "purchaseId" int NOT NULL UNIQUE, "problemId" int NOT NULL,
        "buyerUserId" int NOT NULL, "buyerOrganizationId" int, "contestId" int, "licenseType" "DataLicenseType" NOT NULL,
        "revokedAt" timestamp, "updatesUntil" timestamp, "createdAt" timestamp NOT NULL DEFAULT now());
      INSERT INTO "DataProduct" VALUES (1, 101, 'EVOLVING', 'UPDATE_90D');
      INSERT INTO "DataPurchase" VALUES (1, 1, 10, 42, NULL, 'ORGANIZATION', 'POSTED'),
        (2, 1, 11, 42, NULL, 'ORGANIZATION', 'POSTED');
      INSERT INTO "DataEntitlement" (id, "purchaseId", "problemId", "buyerUserId", "buyerOrganizationId", "licenseType", "updatesUntil")
        VALUES ('legacy-one', 1, 101, 10, 42, 'ORGANIZATION', '2027-01-01');
    `)
    await run(client, namespace)
  } finally {
    await client.query('ROLLBACK')
    if (created) await client.query('DROP SCHEMA "' + namespace + '" CASCADE')
    await client.end()
  }
}

describe('数据授权旧结构非空迁移与停止边界', () => {
  it('从真实购买商品回填范围，历史承诺、期限、归属和行数不变', async () => {
    await withHistoricalFixture(async client => {
      const before = (await client.query('SELECT to_jsonb(e) AS row FROM "DataEntitlement" e ORDER BY id')).rows
      await client.query(migration)
      const after = (await client.query('SELECT to_jsonb(e) - \'slot\' AS row FROM "DataEntitlement" e ORDER BY id')).rows
      expect(after).toEqual(before)
      expect((await client.query('SELECT slot FROM "DataEntitlement"')).rows).toEqual([{ slot: 'EVOLVING' }])
      expect((await client.query('SELECT "updatePolicy" FROM "DataProduct"')).rows).toEqual([{ updatePolicy: 'UPDATE_90D' }])
      await expect(client.query(`UPDATE "DataEntitlement" SET "buyerUserId" = 11 WHERE id = 'legacy-one'`))
        .rejects.toMatchObject({ code: '55000' })
    })
  })

  for (const kind of ['duplicate', 'mismatch'] as const) {
    it(kind === 'duplicate' ? '历史共享重复时整批拒绝，不删除任何授权' : '历史归属错配时整批拒绝，不猜测转换', async () => {
      await withHistoricalFixture(async (client, namespace) => {
        await client.query(`
          INSERT INTO "DataEntitlement" (id, "purchaseId", "problemId", "buyerUserId", "buyerOrganizationId", "licenseType")
          VALUES ('legacy-two', 2, 101, 11, ${kind === 'duplicate' ? 42 : 99}, 'ORGANIZATION')
        `)
        const before = (await client.query('SELECT to_jsonb(e) AS row FROM "DataEntitlement" e ORDER BY id')).rows
        const reports = await client.query(audit)
        const report = (Array.isArray(reports) ? reports : [reports]).find(result => result.rows[0]?.report)?.rows[0].report
        expect(report[kind === 'duplicate' ? 'duplicateActiveGroups' : 'bindingMismatches']).toBe(1)
        await expect(client.query(migration)).rejects.toThrow('Data entitlement migration blocked')
        await client.query('ROLLBACK')
        expect((await client.query('SELECT to_jsonb(e) AS row FROM "DataEntitlement" e ORDER BY id')).rows).toEqual(before)
        const column = await client.query('SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name=$3', [namespace, 'DataEntitlement', 'slot'])
        expect(column.rowCount).toBe(0)
      })
    })
  }
})
