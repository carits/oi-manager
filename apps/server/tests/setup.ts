import path from 'node:path'
import { assertConnectedTestIdentity, isolatedTestTarget } from './helpers/test-database-safety'
import { beforeAll, afterAll, afterEach } from 'vitest'
import { prisma } from '../src/prisma'

const PLATFORM_ORGANIZATION_ID = 1
const PLATFORM_SCHOOL_ID = 1
const PLATFORM_PRINCIPAL_USER_ID = 1
const PLATFORM_MEMBERSHIP_ID = 1
const PLATFORM_PRINCIPAL_USERNAME = '__platform_principal_' + String(process.pid)
let cleanupTableList = ''

async function ensureMigrationTriggers() {
  const statements = [
    `
      CREATE OR REPLACE FUNCTION "solution_snapshot_immutable"()
      RETURNS TRIGGER AS $trigger$
      BEGIN
        RAISE EXCEPTION '题解投稿快照与审核记录不可修改或删除';
      END;
      $trigger$ LANGUAGE plpgsql
    `,
    `DROP TRIGGER IF EXISTS "SolutionContributionRevision_prevent_mutation" ON "SolutionContributionRevision"`,
    `
      CREATE TRIGGER "SolutionContributionRevision_prevent_mutation"
      BEFORE UPDATE OR DELETE ON "SolutionContributionRevision"
      FOR EACH ROW EXECUTE FUNCTION "solution_snapshot_immutable"()
    `,
    `DROP TRIGGER IF EXISTS "SolutionReview_prevent_mutation" ON "SolutionReview"`,
    `
      CREATE TRIGGER "SolutionReview_prevent_mutation"
      BEFORE UPDATE OR DELETE ON "SolutionReview"
      FOR EACH ROW EXECUTE FUNCTION "solution_snapshot_immutable"()
    `,
    `
      CREATE OR REPLACE FUNCTION "solution_version_content_immutable"()
      RETURNS TRIGGER AS $trigger$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION '已发布题解版本不可删除';
        END IF;
        IF NEW."solutionId" IS DISTINCT FROM OLD."solutionId"
          OR NEW."version" IS DISTINCT FROM OLD."version"
          OR NEW."title" IS DISTINCT FROM OLD."title"
          OR NEW."contentMarkdown" IS DISTINCT FROM OLD."contentMarkdown"
          OR NEW."algorithmTags" IS DISTINCT FROM OLD."algorithmTags"
          OR NEW."approachKey" IS DISTINCT FROM OLD."approachKey"
          OR NEW."complexityTime" IS DISTINCT FROM OLD."complexityTime"
          OR NEW."complexityMemory" IS DISTINCT FROM OLD."complexityMemory"
          OR NEW."language" IS DISTINCT FROM OLD."language"
          OR NEW."referenceCode" IS DISTINCT FROM OLD."referenceCode"
          OR NEW."sourceType" IS DISTINCT FROM OLD."sourceType"
          OR NEW."sourceUrl" IS DISTINCT FROM OLD."sourceUrl"
          OR NEW."citation" IS DISTINCT FROM OLD."citation"
          OR NEW."licenseDeclarationVersion" IS DISTINCT FROM OLD."licenseDeclarationVersion"
          OR NEW."statementSnapshot" IS DISTINCT FROM OLD."statementSnapshot"
          OR NEW."statementSnapshotHash" IS DISTINCT FROM OLD."statementSnapshotHash"
          OR NEW."verifiedTestSetGraphHash" IS DISTINCT FROM OLD."verifiedTestSetGraphHash"
          OR NEW."sourceContributionRevisionId" IS DISTINCT FROM OLD."sourceContributionRevisionId"
          OR NEW."verificationId" IS DISTINCT FROM OLD."verificationId"
          OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
          OR NEW."publishedByUserId" IS DISTINCT FROM OLD."publishedByUserId"
          OR NEW."visibilityPolicy" IS DISTINCT FROM OLD."visibilityPolicy"
          OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt"
          OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
          RAISE EXCEPTION '已发布题解版本内容不可修改，只能创建新版本';
        END IF;
        RETURN NEW;
      END;
      $trigger$ LANGUAGE plpgsql
    `,
    `DROP TRIGGER IF EXISTS "ProblemSolutionVersion_prevent_content_mutation" ON "ProblemSolutionVersion"`,
    `
      CREATE TRIGGER "ProblemSolutionVersion_prevent_content_mutation"
      BEFORE UPDATE OR DELETE ON "ProblemSolutionVersion"
      FOR EACH ROW EXECUTE FUNCTION "solution_version_content_immutable"()
    `,
    `
      CREATE OR REPLACE FUNCTION "blog_version_content_immutable"()
      RETURNS TRIGGER AS $trigger$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION '已发布博客版本不可删除';
        END IF;
        IF NEW."postId" IS DISTINCT FROM OLD."postId"
          OR NEW."version" IS DISTINCT FROM OLD."version"
          OR NEW."title" IS DISTINCT FROM OLD."title"
          OR NEW."summary" IS DISTINCT FROM OLD."summary"
          OR NEW."contentMarkdown" IS DISTINCT FROM OLD."contentMarkdown"
          OR NEW."contentHash" IS DISTINCT FROM OLD."contentHash"
          OR NEW."sourceVersionId" IS DISTINCT FROM OLD."sourceVersionId"
          OR NEW."visibility" IS DISTINCT FROM OLD."visibility"
          OR NEW."organizationIdSnapshot" IS DISTINCT FROM OLD."organizationIdSnapshot"
          OR NEW."classificationSnapshot" IS DISTINCT FROM OLD."classificationSnapshot"
          OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
          OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
          OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt" THEN
          RAISE EXCEPTION '已发布博客版本内容不可修改，只能创建新版本';
        END IF;
        IF NEW."status" IS DISTINCT FROM OLD."status"
          AND NOT (OLD."status" = 'CURRENT' AND NEW."status" = 'SUPERSEDED') THEN
          RAISE EXCEPTION '博客版本状态只能从 CURRENT 单向变为 SUPERSEDED';
        END IF;
        RETURN NEW;
      END;
      $trigger$ LANGUAGE plpgsql
    `,
    `DROP TRIGGER IF EXISTS "BlogPostVersion_prevent_content_mutation" ON "BlogPostVersion"`,
    `
      CREATE TRIGGER "BlogPostVersion_prevent_content_mutation"
      BEFORE UPDATE OR DELETE ON "BlogPostVersion"
      FOR EACH ROW EXECUTE FUNCTION "blog_version_content_immutable"()
    `,
    `
      CREATE OR REPLACE FUNCTION "blog_reference_immutable"()
      RETURNS TRIGGER AS $trigger$
      BEGIN
        RAISE EXCEPTION '已发布博客引用不可修改或删除';
      END;
      $trigger$ LANGUAGE plpgsql
    `,
    `DROP TRIGGER IF EXISTS "BlogReference_prevent_mutation" ON "BlogReference"`,
    `
      CREATE TRIGGER "BlogReference_prevent_mutation"
      BEFORE UPDATE OR DELETE ON "BlogReference"
      FOR EACH ROW EXECUTE FUNCTION "blog_reference_immutable"()
    `,
    `
      CREATE OR REPLACE FUNCTION reject_blog_submission_snapshot_mutation()
      RETURNS trigger AS $trigger$
      BEGIN
        RAISE EXCEPTION 'BlogSubmissionSnapshot is immutable';
      END;
      $trigger$ LANGUAGE plpgsql
    `,
    `DROP TRIGGER IF EXISTS "BlogSubmissionSnapshot_no_update" ON "BlogSubmissionSnapshot"`,
    `
      CREATE TRIGGER "BlogSubmissionSnapshot_no_update"
      BEFORE UPDATE ON "BlogSubmissionSnapshot"
      FOR EACH ROW EXECUTE FUNCTION reject_blog_submission_snapshot_mutation()
    `,
    `DROP TRIGGER IF EXISTS "BlogSubmissionSnapshot_no_delete" ON "BlogSubmissionSnapshot"`,
    `
      CREATE TRIGGER "BlogSubmissionSnapshot_no_delete"
      BEFORE DELETE ON "BlogSubmissionSnapshot"
      FOR EACH ROW EXECUTE FUNCTION reject_blog_submission_snapshot_mutation()
    `,
  ]
  for (const statement of statements) await prisma.$executeRawUnsafe(statement)
}

// 测试夹具必须跟随当前 Prisma schema：User 不再直接关联 schoolId，
// 校园关系通过 OrganizationMembership 与 OrganizationTeacherProfile 表达。
async function ensurePlatformFixture() {
  await prisma.organization.upsert({
    where: { id: PLATFORM_ORGANIZATION_ID },
    create: { id: PLATFORM_ORGANIZATION_ID, name: '平台学校组织', type: 'school', status: 'active' },
    update: { status: 'active' },
  })
  await prisma.user.upsert({
    where: { id: PLATFORM_PRINCIPAL_USER_ID },
    create: {
      id: PLATFORM_PRINCIPAL_USER_ID,
      username: PLATFORM_PRINCIPAL_USERNAME,
      passwordHash: 'placeholder',
      role: 'user',
      status: 'active',
    },
    update: { status: 'active' },
  })
  await prisma.organizationMembership.upsert({
    where: { id: PLATFORM_MEMBERSHIP_ID },
    create: {
      id: PLATFORM_MEMBERSHIP_ID,
      organizationId: PLATFORM_ORGANIZATION_ID,
      userId: PLATFORM_PRINCIPAL_USER_ID,
      memberRole: 'teacher',
      relationType: 'employee',
      status: 'active',
      joinedAt: new Date(),
    },
    update: { status: 'active' },
  })
  await prisma.school.upsert({
    where: { id: PLATFORM_SCHOOL_ID },
    create: {
      id: PLATFORM_SCHOOL_ID,
      name: '平台学校',
      currentPrincipalMembershipId: PLATFORM_MEMBERSHIP_ID,
      status: 'active',
      directoryStatus: 'hidden',
    },
    update: { status: 'active', directoryStatus: 'hidden', currentPrincipalMembershipId: PLATFORM_MEMBERSHIP_ID },
  })
  await prisma.organizationTeacherProfile.upsert({
    where: { membershipId: PLATFORM_MEMBERSHIP_ID },
    create: { id: '__platform_profile_' + String(process.pid), membershipId: PLATFORM_MEMBERSHIP_ID, name: '平台负责人', status: 'active' },
    update: { status: 'active' },
  })
  // 固定平台夹具显式使用编号 1；后续真实创建必须从已占用编号之后分配。
  await prisma.$queryRaw`
    SELECT
      setval(pg_get_serial_sequence('"User"', 'id'), (SELECT MAX(id) FROM "User"), true),
      setval(pg_get_serial_sequence('"Organization"', 'id'), (SELECT MAX(id) FROM "Organization"), true),
      setval(pg_get_serial_sequence('"OrganizationMembership"', 'id'), (SELECT MAX(id) FROM "OrganizationMembership"), true)
  `
}

beforeAll(async () => {
  await prisma.$connect()
  const target = await verifyIsolatedConnection()
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = current_schema()
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `
  cleanupTableList = tables
    .map(({ tablename }) => `"${target.identity.schema}"."${tablename.replaceAll('"', '""')}"`)
    .join(', ')
  await ensureMigrationTriggers()
  await ensurePlatformFixture()
})

afterEach(async () => {
  if (!cleanupTableList) throw new Error('Test cleanup table list was not initialized')
  // The PostgreSQL collaboration suite intentionally keeps its beforeAll
  // fixture across ordered cases so it can verify revocation, freshness and
  // history after the same draft is mutated. It opts in explicitly; all other
  // tests retain the default per-test truncation.
  if (process.env.COLLABORATION_TEST_PRESERVE_FIXTURE === '1') return
  // One multi-table TRUNCATE resolves all foreign-key relationships together.
  // The old per-table CASCADE loop repeatedly traversed the same 66-table graph
  // and added roughly 4.5 seconds to every test, including pure unit tests.
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${cleanupTableList} RESTART IDENTITY CASCADE`)
  await ensurePlatformFixture()
})

async function verifyIsolatedConnection() {
  const target = isolatedTestTarget(process.env, path.resolve(__dirname, '..'))
  const [actual] = await prisma.$queryRaw<Array<{ database: string; account: string; schema: string }>>`
    SELECT current_database() AS database, current_user AS account, current_schema() AS schema
  `
  assertConnectedTestIdentity(target.identity, actual)
  const externalReferences = await prisma.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*) AS count FROM pg_constraint fk
    JOIN pg_class parent ON parent.oid = fk.confrelid JOIN pg_namespace pn ON pn.oid = parent.relnamespace
    JOIN pg_class child ON child.oid = fk.conrelid JOIN pg_namespace cn ON cn.oid = child.relnamespace
    WHERE fk.contype = 'f' AND pn.nspname = current_schema() AND cn.nspname <> current_schema()
  `
  if (Number(externalReferences[0]?.count)) throw new Error('隔离 schema 存在外部表引用，禁止 CASCADE 清理')
  return target
}

afterAll(async () => {
  await prisma.$disconnect()
})
