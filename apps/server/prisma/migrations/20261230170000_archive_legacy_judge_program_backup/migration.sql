BEGIN;
SET LOCAL lock_timeout = '8s';

CREATE SCHEMA IF NOT EXISTS oi_manager_maintenance;
REVOKE ALL ON SCHEMA oi_manager_maintenance FROM PUBLIC;

DO $migration$
DECLARE
  source_table regclass := to_regclass('public."ProblemJudgeProgramVersion_problemId_backup_20261113"');
  columns text[];
BEGIN
  -- 正式库旧修复留下的编号映射表仅供运维恢复，空库和没有该表的环境直接完成迁移。
  IF source_table IS NULL THEN
    RETURN;
  END IF;
  LOCK TABLE public."ProblemJudgeProgramVersion_problemId_backup_20261113" IN ACCESS EXCLUSIVE MODE;
  SELECT array_agg(attname::text || ':' || format_type(atttypid, atttypmod) ORDER BY attname)
    INTO columns
    FROM pg_attribute
   WHERE attrelid = source_table AND attnum > 0 AND NOT attisdropped;
  IF (SELECT relkind FROM pg_class WHERE oid = source_table) IS DISTINCT FROM 'r'
     OR columns IS DISTINCT FROM ARRAY[
       'backedUpAt:timestamp with time zone', 'oldProblemId:text',
       'programId:integer', 'programProblemId:integer', 'versionId:integer'
     ]
     OR to_regclass('oi_manager_maintenance."ProblemJudgeProgramVersion_problemId_backup_20261113"') IS NOT NULL THEN
    RAISE EXCEPTION '历史评测程序编号备份表的身份或归档目标不匹配';
  END IF;

  ALTER TABLE public."ProblemJudgeProgramVersion_problemId_backup_20261113"
    SET SCHEMA oi_manager_maintenance;
END
$migration$;

COMMIT;
