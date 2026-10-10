-- 将 User 及所有指向 User.id 的正式生产关系从 UUID 文本切换为整数。
-- 迁移必须在单事务内完成；旧 ID 映射永久保存在 ResourceIdMigrationMap。
BEGIN;

DO $preflight$
DECLARE
  user_type text;
  user_count bigint;
  mapped_count bigint;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod)
    INTO user_type
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'User' AND a.attname = 'id' AND a.attnum > 0;
  IF user_type <> 'text' THEN
    RAISE EXCEPTION 'User.id 当前类型为 %，拒绝重复执行数字 ID 迁移', user_type;
  END IF;
  SELECT COUNT(*) INTO user_count FROM public."User";
  SELECT COUNT(*) INTO mapped_count
    FROM public."ResourceIdMigrationMap"
   WHERE "modelName" = 'User';
  IF mapped_count <> 0 AND mapped_count <> user_count THEN
    RAISE EXCEPTION 'User 映射数量 % 与用户数量 % 不一致', mapped_count, user_count;
  END IF;
END;
$preflight$;

INSERT INTO "ResourceIdMigrationMap" ("modelName", "oldId", "newId")
SELECT 'User', "id", ROW_NUMBER() OVER (ORDER BY "id")
FROM "User"
ON CONFLICT ("modelName", "oldId") DO NOTHING;

DO $mapping_check$
DECLARE
  missing_count bigint;
  overflow_count bigint;
BEGIN
  SELECT COUNT(*) INTO missing_count
    FROM "User" u
    LEFT JOIN "ResourceIdMigrationMap" m
      ON m."modelName" = 'User' AND m."oldId" = u."id"
   WHERE m."newId" IS NULL;
  SELECT COUNT(*) INTO overflow_count
    FROM "ResourceIdMigrationMap"
   WHERE "modelName" = 'User' AND "newId" > 2147483647;
  IF missing_count <> 0 OR overflow_count <> 0 THEN
    RAISE EXCEPTION 'User 数字 ID 映射不完整或超出 Int 范围：missing=%, overflow=%', missing_count, overflow_count;
  END IF;
END;
$mapping_check$;

CREATE OR REPLACE FUNCTION "__map_user_id"(value text)
RETURNS integer
LANGUAGE SQL
STABLE
AS $function$
  SELECT "newId"::integer
    FROM "ResourceIdMigrationMap"
   WHERE "modelName" = 'User' AND "oldId" = value;
$function$;

-- 保存并移除所有指向 User.id 的外键，类型切换后按原定义恢复。
CREATE TEMP TABLE "__user_foreign_keys" ON COMMIT DROP AS
SELECT con.conname,
       con.conrelid,
       con.conkey,
       pg_get_constraintdef(con.oid) AS definition
  FROM pg_constraint con
  JOIN pg_class ref ON ref.oid = con.confrelid
  JOIN pg_namespace ref_ns ON ref_ns.oid = ref.relnamespace
 WHERE con.contype = 'f'
   AND ref_ns.nspname = 'public'
   AND ref.relname = 'User';

DO $drop_foreign_keys$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_foreign_keys" LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.conrelid::regclass, item.conname);
  END LOOP;
END;
$drop_foreign_keys$;

-- 保存并移除引用这些字段的检查约束，类型切换后原样恢复。
CREATE TEMP TABLE "__user_check_constraints" ON COMMIT DROP AS
SELECT con.conname,
       con.conrelid,
       pg_get_constraintdef(con.oid) AS definition
  FROM pg_constraint con
 WHERE con.contype = 'c'
   AND con.conrelid IN (
     SELECT conrelid FROM "__user_foreign_keys"
     UNION
     SELECT 'public."LoginLog"'::regclass
     UNION
     SELECT 'public."UserStatusLog"'::regclass
   );

DO $drop_check_constraints$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_check_constraints" LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.conrelid::regclass, item.conname);
  END LOOP;
END;
$drop_check_constraints$;

-- 保存并移除目标表上的非约束索引。表达式索引可能同时引用多个用户字段，
-- 若逐列转换会暂时出现 text/integer 混用，必须在全部字段转换后重建。
CREATE TEMP TABLE "__user_indexes" ON COMMIT DROP AS
SELECT i.indexrelid,
       i.indexrelid::regclass AS index_name,
       pg_get_indexdef(i.indexrelid) AS definition
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_namespace ins ON ins.oid = ic.relnamespace
 WHERE ins.nspname = 'public'
   AND i.indrelid IN (
     SELECT conrelid FROM "__user_foreign_keys"
     UNION
     SELECT 'public."User"'::regclass
     UNION
     SELECT 'public."LoginLog"'::regclass
     UNION
     SELECT 'public."UserStatusLog"'::regclass
   )
   AND NOT EXISTS (
     SELECT 1 FROM pg_constraint owned
      WHERE owned.conindid = i.indexrelid
   );

DO $drop_user_indexes$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_indexes" LOOP
    EXECUTE format('DROP INDEX %s', item.index_name);
  END LOOP;
END;
$drop_user_indexes$;

-- 通过保存的外键定义遍历所有引用 User.id 的字段。
DO $convert_fk_columns$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT DISTINCT saved.conrelid::regclass AS table_name, a.attname AS column_name
      FROM "__user_foreign_keys" saved
      CROSS JOIN LATERAL unnest(saved.conkey) AS key(attnum)
      JOIN pg_attribute a ON a.attrelid = saved.conrelid AND a.attnum = key.attnum
  LOOP
    EXECUTE format(
      'ALTER TABLE %s ALTER COLUMN %I TYPE integer USING "__map_user_id"(%I)',
      item.table_name, item.column_name, item.column_name
    );
  END LOOP;
END;
$convert_fk_columns$;

-- 没有外键但已经在规范模型中切为整数的审计字段。
DO $convert_scalar_columns$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('public."LoginLog"'::regclass, 'userId'::text),
      ('public."UserStatusLog"'::regclass, 'operatorId'::text),
      ('public."UserStatusLog"'::regclass, 'targetId'::text)
    ) AS fields(table_name, column_name)
  LOOP
    EXECUTE format(
      'ALTER TABLE %s ALTER COLUMN %I TYPE integer USING "__map_user_id"(%I)',
      item.table_name, item.column_name, item.column_name
    );
  END LOOP;
END;
$convert_scalar_columns$;

ALTER TABLE "User" DROP CONSTRAINT "User_pkey";
ALTER TABLE "User" ALTER COLUMN "id" TYPE integer USING "__map_user_id"("id");
ALTER TABLE "User" ADD CONSTRAINT "User_pkey" PRIMARY KEY ("id");

CREATE SEQUENCE "User_id_seq";
ALTER SEQUENCE "User_id_seq" OWNED BY "User"."id";
ALTER TABLE "User" ALTER COLUMN "id" SET DEFAULT nextval('"User_id_seq"'::regclass);
SELECT setval('"User_id_seq"'::regclass, COALESCE(MAX("id"), 1), COUNT(*) > 0) FROM "User";

DO $restore_check_constraints$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_check_constraints" ORDER BY conname LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.conrelid::regclass, item.conname, item.definition
    );
  END LOOP;
END;
$restore_check_constraints$;

DO $restore_foreign_keys$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_foreign_keys" ORDER BY conname LOOP
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.conrelid::regclass, item.conname, item.definition
    );
  END LOOP;
END;
$restore_foreign_keys$;

DO $restore_user_indexes$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM "__user_indexes" ORDER BY index_name::text LOOP
    EXECUTE item.definition;
  END LOOP;
END;
$restore_user_indexes$;

DROP FUNCTION "__map_user_id"(text);

COMMIT;
