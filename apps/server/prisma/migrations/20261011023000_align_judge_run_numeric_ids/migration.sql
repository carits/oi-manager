-- JudgeRun/JudgeAttempt were created with UUID text identifiers before the
-- numeric resource-key cutover. Keep their existing rows and references, but
-- align the physical types with the current Prisma contract.
BEGIN;

LOCK TABLE "Submission", "JudgeRun", "JudgeAttempt", "RejudgeBatch" IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE _judge_run_id_map(old_id text PRIMARY KEY, new_id integer NOT NULL UNIQUE) ON COMMIT DROP;
CREATE TEMP TABLE _judge_attempt_id_map(old_id text PRIMARY KEY, new_id integer NOT NULL UNIQUE) ON COMMIT DROP;
CREATE TEMP TABLE _rejudge_batch_id_map(old_id text PRIMARY KEY, new_id integer NOT NULL UNIQUE) ON COMMIT DROP;

INSERT INTO _judge_run_id_map(old_id, new_id)
SELECT id, row_number() OVER (ORDER BY "createdAt", id)::integer
FROM "JudgeRun";

INSERT INTO _judge_attempt_id_map(old_id, new_id)
SELECT id, row_number() OVER (ORDER BY "createdAt", id)::integer
FROM "JudgeAttempt";

INSERT INTO _rejudge_batch_id_map(old_id, new_id)
SELECT id, row_number() OVER (ORDER BY "createdAt", id)::integer
FROM "RejudgeBatch";

ALTER TABLE "Submission" DROP CONSTRAINT IF EXISTS "Submission_currentJudgeRunId_fkey";
ALTER TABLE "JudgeRun" DROP CONSTRAINT IF EXISTS "JudgeRun_currentAttemptId_fkey";
ALTER TABLE "JudgeRun" DROP CONSTRAINT IF EXISTS "JudgeRun_rejudgeBatchId_fkey";
ALTER TABLE "JudgeAttempt" DROP CONSTRAINT IF EXISTS "JudgeAttempt_judgeRunId_fkey";
ALTER TABLE "JudgeAttempt" DROP CONSTRAINT IF EXISTS "JudgeAttempt_retryOfAttemptId_fkey";

DROP INDEX IF EXISTS "Submission_currentJudgeRunId_key";
DROP INDEX IF EXISTS "JudgeRun_currentAttemptId_key";
DROP INDEX IF EXISTS "JudgeRun_rejudgeBatchId_idx";
DROP INDEX IF EXISTS "JudgeAttempt_judgeRunId_attemptNumber_key";
DROP INDEX IF EXISTS "JudgeAttempt_retryOfAttemptId_idx";

ALTER TABLE "Submission" ADD COLUMN "__new_currentJudgeRunId" integer;
ALTER TABLE "JudgeRun" ADD COLUMN "__new_id" integer;
ALTER TABLE "JudgeRun" ADD COLUMN "__new_currentAttemptId" integer;
ALTER TABLE "JudgeRun" ADD COLUMN "__new_rejudgeBatchId" integer;
ALTER TABLE "JudgeAttempt" ADD COLUMN "__new_id" integer;
ALTER TABLE "JudgeAttempt" ADD COLUMN "__new_judgeRunId" integer;
ALTER TABLE "JudgeAttempt" ADD COLUMN "__new_retryOfAttemptId" integer;
ALTER TABLE "RejudgeBatch" ADD COLUMN "__new_id" integer;

UPDATE "Submission" s SET "__new_currentJudgeRunId" = m.new_id
FROM _judge_run_id_map m WHERE s."currentJudgeRunId" = m.old_id;
UPDATE "JudgeRun" r SET "__new_id" = m.new_id
FROM _judge_run_id_map m WHERE r.id = m.old_id;
UPDATE "JudgeRun" r SET "__new_currentAttemptId" = m.new_id
FROM _judge_attempt_id_map m WHERE r."currentAttemptId" = m.old_id;
UPDATE "JudgeRun" r SET "__new_rejudgeBatchId" = m.new_id
FROM _rejudge_batch_id_map m WHERE r."rejudgeBatchId" = m.old_id;
UPDATE "JudgeAttempt" a SET "__new_id" = m.new_id
FROM _judge_attempt_id_map m WHERE a.id = m.old_id;
UPDATE "JudgeAttempt" a SET "__new_judgeRunId" = m.new_id
FROM _judge_run_id_map m WHERE a."judgeRunId" = m.old_id;
UPDATE "JudgeAttempt" a SET "__new_retryOfAttemptId" = m.new_id
FROM _judge_attempt_id_map m WHERE a."retryOfAttemptId" = m.old_id;
UPDATE "RejudgeBatch" b SET "__new_id" = m.new_id
FROM _rejudge_batch_id_map m WHERE b.id = m.old_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Submission" WHERE "currentJudgeRunId" IS NOT NULL AND "__new_currentJudgeRunId" IS NULL)
    OR EXISTS (SELECT 1 FROM "JudgeRun" WHERE "__new_id" IS NULL)
    OR EXISTS (SELECT 1 FROM "JudgeRun" WHERE "currentAttemptId" IS NOT NULL AND "__new_currentAttemptId" IS NULL)
    OR EXISTS (SELECT 1 FROM "JudgeRun" WHERE "rejudgeBatchId" IS NOT NULL AND "__new_rejudgeBatchId" IS NULL)
    OR EXISTS (SELECT 1 FROM "JudgeAttempt" WHERE "__new_id" IS NULL OR "__new_judgeRunId" IS NULL)
    OR EXISTS (SELECT 1 FROM "JudgeAttempt" WHERE "retryOfAttemptId" IS NOT NULL AND "__new_retryOfAttemptId" IS NULL)
    OR EXISTS (SELECT 1 FROM "RejudgeBatch" WHERE "__new_id" IS NULL)
  THEN
    RAISE EXCEPTION 'JudgeRun numeric mapping is incomplete';
  END IF;
END $$;

ALTER TABLE "Submission" DROP COLUMN "currentJudgeRunId";
ALTER TABLE "Submission" RENAME COLUMN "__new_currentJudgeRunId" TO "currentJudgeRunId";
ALTER TABLE "JudgeRun" DROP CONSTRAINT "JudgeRun_pkey";
ALTER TABLE "JudgeRun" DROP COLUMN id;
ALTER TABLE "JudgeRun" RENAME COLUMN "__new_id" TO id;
ALTER TABLE "JudgeRun" DROP COLUMN "currentAttemptId";
ALTER TABLE "JudgeRun" RENAME COLUMN "__new_currentAttemptId" TO "currentAttemptId";
ALTER TABLE "JudgeRun" DROP COLUMN "rejudgeBatchId";
ALTER TABLE "JudgeRun" RENAME COLUMN "__new_rejudgeBatchId" TO "rejudgeBatchId";
ALTER TABLE "JudgeAttempt" DROP CONSTRAINT "JudgeAttempt_pkey";
ALTER TABLE "JudgeAttempt" DROP COLUMN id;
ALTER TABLE "JudgeAttempt" RENAME COLUMN "__new_id" TO id;
ALTER TABLE "JudgeAttempt" DROP COLUMN "judgeRunId";
ALTER TABLE "JudgeAttempt" RENAME COLUMN "__new_judgeRunId" TO "judgeRunId";
ALTER TABLE "JudgeAttempt" DROP COLUMN "retryOfAttemptId";
ALTER TABLE "JudgeAttempt" RENAME COLUMN "__new_retryOfAttemptId" TO "retryOfAttemptId";
ALTER TABLE "RejudgeBatch" DROP CONSTRAINT "RejudgeBatch_pkey";
ALTER TABLE "RejudgeBatch" DROP COLUMN id;
ALTER TABLE "RejudgeBatch" RENAME COLUMN "__new_id" TO id;

ALTER TABLE "Submission" ALTER COLUMN "currentJudgeRunId" DROP NOT NULL;
ALTER TABLE "JudgeRun" ALTER COLUMN id SET NOT NULL;
ALTER TABLE "JudgeRun" ALTER COLUMN "currentAttemptId" DROP NOT NULL;
ALTER TABLE "JudgeRun" ALTER COLUMN "rejudgeBatchId" DROP NOT NULL;
ALTER TABLE "JudgeAttempt" ALTER COLUMN id SET NOT NULL;
ALTER TABLE "JudgeAttempt" ALTER COLUMN "judgeRunId" SET NOT NULL;
ALTER TABLE "JudgeAttempt" ALTER COLUMN "retryOfAttemptId" DROP NOT NULL;
ALTER TABLE "RejudgeBatch" ALTER COLUMN id SET NOT NULL;

CREATE SEQUENCE IF NOT EXISTS "JudgeRun_id_seq";
CREATE SEQUENCE IF NOT EXISTS "JudgeAttempt_id_seq";
CREATE SEQUENCE IF NOT EXISTS "RejudgeBatch_id_seq";
SELECT setval('"JudgeRun_id_seq"', COALESCE((SELECT MAX(id) FROM "JudgeRun"), 1), true);
SELECT setval('"JudgeAttempt_id_seq"', COALESCE((SELECT MAX(id) FROM "JudgeAttempt"), 1), true);
SELECT setval('"RejudgeBatch_id_seq"', COALESCE((SELECT MAX(id) FROM "RejudgeBatch"), 1), true);
ALTER TABLE "JudgeRun" ALTER COLUMN id SET DEFAULT nextval('"JudgeRun_id_seq"');
ALTER TABLE "JudgeAttempt" ALTER COLUMN id SET DEFAULT nextval('"JudgeAttempt_id_seq"');
ALTER TABLE "RejudgeBatch" ALTER COLUMN id SET DEFAULT nextval('"RejudgeBatch_id_seq"');

ALTER TABLE "JudgeRun" ADD CONSTRAINT "JudgeRun_pkey" PRIMARY KEY (id);
ALTER TABLE "JudgeAttempt" ADD CONSTRAINT "JudgeAttempt_pkey" PRIMARY KEY (id);
ALTER TABLE "RejudgeBatch" ADD CONSTRAINT "RejudgeBatch_pkey" PRIMARY KEY (id);

CREATE UNIQUE INDEX "Submission_currentJudgeRunId_key" ON "Submission"("currentJudgeRunId");
CREATE UNIQUE INDEX "JudgeRun_currentAttemptId_key" ON "JudgeRun"("currentAttemptId");
CREATE INDEX "JudgeRun_rejudgeBatchId_idx" ON "JudgeRun"("rejudgeBatchId");
CREATE UNIQUE INDEX "JudgeAttempt_judgeRunId_attemptNumber_key" ON "JudgeAttempt"("judgeRunId", "attemptNumber");
CREATE INDEX "JudgeAttempt_retryOfAttemptId_idx" ON "JudgeAttempt"("retryOfAttemptId");

ALTER TABLE "JudgeRun" ADD CONSTRAINT "JudgeRun_currentAttemptId_fkey"
  FOREIGN KEY ("currentAttemptId") REFERENCES "JudgeAttempt"(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "JudgeRun" ADD CONSTRAINT "JudgeRun_rejudgeBatchId_fkey"
  FOREIGN KEY ("rejudgeBatchId") REFERENCES "RejudgeBatch"(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "JudgeAttempt" ADD CONSTRAINT "JudgeAttempt_judgeRunId_fkey"
  FOREIGN KEY ("judgeRunId") REFERENCES "JudgeRun"(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JudgeAttempt" ADD CONSTRAINT "JudgeAttempt_retryOfAttemptId_fkey"
  FOREIGN KEY ("retryOfAttemptId") REFERENCES "JudgeAttempt"(id) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_currentJudgeRunId_fkey"
  FOREIGN KEY ("currentJudgeRunId") REFERENCES "JudgeRun"(id) ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
