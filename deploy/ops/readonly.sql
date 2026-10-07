-- 由 Owner 独立审核后，在目标数据库安装；安装 Agent 不执行本文件。
-- 使用本机数据库超级用户安装，查询身份不是对象所有者。
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'oi_ops_readonly') THEN
    CREATE ROLE oi_ops_readonly LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
DO $$ BEGIN
  IF has_database_privilege('oi_ops_readonly', current_database(), 'CREATE')
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'
                AND has_schema_privilege('oi_ops_readonly', oid, 'CREATE')) THEN
    RAISE EXCEPTION '只读身份通过已有 PUBLIC 授权获得 CREATE；须先独立审查并收敛数据库/Schema 授权，安装器不会全局撤销权限';
  END IF;
END $$;
ALTER ROLE oi_ops_readonly SET default_transaction_read_only = on;
ALTER ROLE oi_ops_readonly SET statement_timeout = '3s';
ALTER ROLE oi_ops_readonly SET lock_timeout = '250ms';
ALTER ROLE oi_ops_readonly SET idle_in_transaction_session_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS oi_ops;
REVOKE ALL ON SCHEMA oi_ops FROM PUBLIC;
GRANT USAGE ON SCHEMA oi_ops TO oi_ops_readonly;

CREATE OR REPLACE VIEW oi_ops.submission_lifecycle AS
SELECT s.id AS submission_id, r.id AS run_id, r.status::text AS run_status,
       a.id AS attempt_id, a.state::text AS attempt_state, a."judgeId" AS judge_id,
       r."createdAt" AS queued_at, a."claimedAt" AS claimed_at,
       a."startedAt" AS started_at, a."finalizedAt" AS finalized_at,
       a."queueLatencyMs" AS queue_ms, a."compileLatencyMs" AS compile_ms,
       a."runLatencyMs" AS run_ms, a."persistLatencyMs" AS persist_ms
FROM public."Submission" s JOIN public."JudgeRun" r ON r."submissionId" = s.id
LEFT JOIN public."JudgeAttempt" a ON a."judgeRunId" = r.id;

CREATE OR REPLACE VIEW oi_ops.infrastructure_failures AS
SELECT id, "judgeId" AS judge_id, "state"::text AS state, "updatedAt" AS observed_at,
       "timeoutReason" AS timeout_reason
FROM public."JudgeAttempt" WHERE state = 'INFRA_ERROR';

CREATE OR REPLACE VIEW oi_ops.data_waits AS
SELECT w.id, w."problemId" AS problem_id, w.slot::text AS slot, w.status::text AS status,
       w."requestedAt" AS requested_at, w."startedAt" AS started_at, w."errorCode" AS error_code,
       (SELECT count(*) FROM public."ProblemTestSetReader" r WHERE r."problemId" = w."problemId" AND r.slot = w.slot AND r.status = 'ACTIVE') AS active_readers
FROM public."ProblemTestSetWriter" w;

CREATE OR REPLACE VIEW oi_ops.contribution_states AS
SELECT c.id, c."sourceType" AS source_type, c."sourceId" AS source_id, c.status AS recognition_status,
       c."acceptedAt" AS accepted_at, c."revokedAt" AS revoked_at,
       d.status AS reward_status, d."nextAttemptAt" AS next_attempt_at,
       d."attemptCount" AS attempts, d."postedAt" AS posted_at, d."reversedAt" AS reversed_at
FROM public."ContributionEvent" c LEFT JOIN public."ContributionRewardDelivery" d ON d."contributionId" = c.id;

CREATE OR REPLACE VIEW oi_ops.migrations AS
SELECT migration_name, checksum, started_at, finished_at, rolled_back_at, applied_steps_count
FROM public._prisma_migrations;

CREATE OR REPLACE FUNCTION oi_ops.database_health()
RETURNS TABLE(connections bigint, max_connections integer, long_transactions bigint, idle_transactions bigint, lock_waits bigint, database_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT count(*) FILTER (WHERE pid <> pg_backend_pid()),
         (SELECT setting::integer FROM pg_settings WHERE name = 'max_connections'),
         count(*) FILTER (WHERE xact_start < now() - interval '5 minutes'),
         count(*) FILTER (WHERE state = 'idle in transaction'),
         count(*) FILTER (WHERE wait_event_type = 'Lock'),
         pg_database_size(current_database())
  FROM pg_stat_activity WHERE datname = current_database()
$$;
REVOKE ALL ON FUNCTION oi_ops.database_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION oi_ops.database_health() TO oi_ops_readonly;
GRANT SELECT ON oi_ops.submission_lifecycle, oi_ops.infrastructure_failures, oi_ops.data_waits,
  oi_ops.contribution_states, oi_ops.migrations TO oi_ops_readonly;
-- 不授予主业务表 SELECT/写入、统计全文、文件权限或任意管理能力。
COMMIT;
