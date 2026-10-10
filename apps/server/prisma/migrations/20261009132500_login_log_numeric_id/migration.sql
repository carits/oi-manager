BEGIN;

-- 生产首次进入数字 ID 迁移时，先为现有登录审计记录生成稳定映射。
-- 映射按旧文本 ID 排序，重复执行不会覆盖已有结果。
INSERT INTO "ResourceIdMigrationMap" ("modelName", "oldId", "newId")
SELECT 'LoginLog', "id", ROW_NUMBER() OVER (ORDER BY "id")
FROM "LoginLog"
ON CONFLICT ("modelName", "oldId") DO NOTHING;

DO $check$
BEGIN
  IF (SELECT COUNT(*) FROM "LoginLog") <> (
    SELECT COUNT(*) FROM "ResourceIdMigrationMap" WHERE "modelName" = 'LoginLog'
  ) OR EXISTS (
    SELECT 1 FROM "LoginLog" AS log
    LEFT JOIN "ResourceIdMigrationMap" AS mapping
      ON mapping."modelName" = 'LoginLog' AND mapping."oldId" = log."id"
    WHERE mapping."newId" IS NULL OR mapping."newId" > 2147483647
  ) THEN
    RAISE EXCEPTION 'LoginLog 旧新 ID 映射不完整或超出 Int 范围';
  END IF;
END;
$check$;

ALTER TABLE "LoginLog" ADD COLUMN "numericId" INTEGER;
UPDATE "LoginLog" AS log
SET "numericId" = mapping."newId"::INTEGER
FROM "ResourceIdMigrationMap" AS mapping
WHERE mapping."modelName" = 'LoginLog' AND mapping."oldId" = log."id";
ALTER TABLE "LoginLog" ALTER COLUMN "numericId" SET NOT NULL;
ALTER TABLE "LoginLog" DROP CONSTRAINT "LoginLog_pkey";
ALTER TABLE "LoginLog" DROP COLUMN "id";
ALTER TABLE "LoginLog" RENAME COLUMN "numericId" TO "id";
ALTER TABLE "LoginLog" ADD CONSTRAINT "LoginLog_pkey" PRIMARY KEY ("id");
CREATE SEQUENCE "LoginLog_id_seq" OWNED BY "LoginLog"."id";
ALTER TABLE "LoginLog" ALTER COLUMN "id" SET DEFAULT nextval('"LoginLog_id_seq"'::regclass);
SELECT setval('"LoginLog_id_seq"'::regclass, COALESCE(MAX("id"), 1), COUNT(*) > 0) FROM "LoginLog";

COMMIT;
