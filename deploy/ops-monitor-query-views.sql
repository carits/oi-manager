-- Ops 固定只读查询面：仅暴露白名单列，不授权业务表直接读取。
-- 以 PostgreSQL 管理身份执行；部署前先在隔离恢复库验证。
BEGIN;

CREATE OR REPLACE VIEW ops_monitor.submission_lifecycle_v1
WITH (security_barrier = true) AS
SELECT s.id,
       r.status::text AS status,
       s."createdAt",
       r."startedAt",
       r."finalizedAt" AS "completedAt",
       r.id AS "judgeRunId",
       a.id AS "attemptId",
       a.state::text AS phase,
       a."judgeId" AS "nodeId"
FROM public."Submission" s
LEFT JOIN public."JudgeRun" r ON r.id = s."currentJudgeRunId"
LEFT JOIN public."JudgeAttempt" a ON a.id = r."currentAttemptId";

CREATE OR REPLACE VIEW ops_monitor.judge_failures_v1
WITH (security_barrier = true) AS
SELECT id, "createdAt", "judgeId" AS "nodeId", state::text AS phase,
       'INFRA_ERROR'::text AS "errorCode",
       GREATEST("attemptNumber" - 1, 0) AS "retryCount"
FROM public."JudgeAttempt"
WHERE state = 'INFRA_ERROR';

CREATE OR REPLACE VIEW ops_monitor.problem_writer_v1
WITH (security_barrier = true) AS
SELECT w.id, w."problemId", w.status::text AS status,
       CASE WHEN w.status = 'DRAINING' AND EXISTS (
         SELECT 1 FROM public."ProblemTestSetReader" r
         WHERE r."problemId" = w."problemId" AND r.slot = w.slot AND r.status = 'ACTIVE'
       ) THEN 'reader_occupied'
       WHEN w.status = 'FAILED' THEN 'writer_failed'
       ELSE NULL END AS reason,
       (SELECT count(*)::integer FROM public."ProblemTestSetReader" r
        WHERE r."problemId" = w."problemId" AND r.slot = w.slot AND r.status = 'ACTIVE') AS "readerCount",
       w."requestedAt" AS "createdAt",
       COALESCE(w."finishedAt", w."startedAt", w."requestedAt") AS "updatedAt"
FROM public."ProblemTestSetWriter" w;

CREATE OR REPLACE VIEW ops_monitor.contribution_summary_v1
WITH (security_barrier = true) AS
SELECT e.id,
       (SELECT x.status FROM public."CandidateEvaluationRun" x
        WHERE x."candidateId" = c.id ORDER BY x."createdAt" DESC, x.id LIMIT 1) AS "taskState",
       CASE WHEN c.id IS NULL THEN NULL
            WHEN EXISTS (SELECT 1 FROM public."ProblemTestSetSlotCase" s
                         WHERE s."problemId" = c."problemId" AND s.slot = 'STABLE'
                           AND s."inputObjectId" = c."inputObjectId"
                           AND s."outputObjectId" = c."outputObjectId") THEN 'stable_in_use'
            WHEN EXISTS (SELECT 1 FROM public."ProblemTestSetSlotCase" s
                         WHERE s."problemId" = c."problemId" AND s.slot = 'EVOLVING'
                           AND s."inputObjectId" = c."inputObjectId"
                           AND s."outputObjectId" = c."outputObjectId") THEN 'evolving_in_use'
            ELSE 'not_in_current_slots' END AS "dataUseState",
       e.status AS "contributionState", d.status AS "rewardState",
       GREATEST(e."createdAt", c."updatedAt", d."createdAt") AS "updatedAt"
FROM public."ContributionEvent" e
LEFT JOIN public."TestcaseCandidate" c ON e."sourceType" = 'testcase_candidate' AND c.id = e."sourceId"
LEFT JOIN public."ContributionRewardDelivery" d ON d."contributionId" = e.id;

CREATE OR REPLACE VIEW ops_monitor.schema_v1
WITH (security_barrier = true) AS
SELECT current_database() AS "databaseName",
       (SELECT oid::text FROM pg_catalog.pg_database WHERE datname = current_database()) AS "databaseOid",
       (SELECT migration_name FROM public._prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY started_at DESC, id DESC LIMIT 1) AS "migrationName",
       (SELECT checksum FROM public._prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
        ORDER BY started_at DESC, id DESC LIMIT 1) AS "migrationChecksum",
       (SELECT count(*)::integer FROM public._prisma_migrations
        WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS "unfinishedMigrations",
       current_setting('transaction_read_only') = 'on' AS "readOnly";

CREATE OR REPLACE VIEW ops_monitor.migrations_v1
WITH (security_barrier = true) AS
SELECT migration_name AS "migrationName", checksum,
       finished_at IS NOT NULL AS finished,
       rolled_back_at IS NOT NULL AS "rolledBack",
       started_at AS "startedAt", id
FROM public._prisma_migrations;

REVOKE ALL ON ops_monitor.submission_lifecycle_v1, ops_monitor.judge_failures_v1,
  ops_monitor.problem_writer_v1, ops_monitor.contribution_summary_v1,
  ops_monitor.schema_v1, ops_monitor.migrations_v1 FROM PUBLIC;
GRANT SELECT ON ops_monitor.submission_lifecycle_v1, ops_monitor.judge_failures_v1,
  ops_monitor.problem_writer_v1, ops_monitor.contribution_summary_v1,
  ops_monitor.schema_v1, ops_monitor.migrations_v1 TO oi_ops_readonly;

COMMIT;
