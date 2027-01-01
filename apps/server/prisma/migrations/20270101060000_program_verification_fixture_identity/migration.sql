-- Only program verification can run from a self-contained fixture snapshot.
-- Keep the five-field data-home contract unchanged for all other task types.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION judge_program_fixture_session_valid(identity jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(identity) = 'object' THEN
    (SELECT count(*) FROM jsonb_object_keys(identity)) = 5
    AND identity ?& ARRAY['scope', 'judgeId', 'hostId', 'connectionId', 'processBootId']
    AND identity->>'scope' = 'program-fixtures'
    AND identity->>'judgeId' ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$'
    AND identity->>'hostId' ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(identity) item
      WHERE jsonb_typeof(item.value) <> 'string'
         OR length(btrim(item.value #>> '{}')) = 0
         OR length(item.value #>> '{}') > 256
    )
  ELSE false END
$$;

ALTER TABLE "ProblemJudgeProgramVerificationJob"
  DROP CONSTRAINT "ProblemJudgeProgramVerificationJob_home_identity_shape",
  ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_home_identity_shape"
  CHECK ("homeIdentity" IS NULL
    OR COALESCE(judge_task_home_valid("homeIdentity"), false)
    OR COALESCE(judge_program_fixture_session_valid("homeIdentity"), false)
  ) NOT VALID;
COMMIT;

-- Scan existing rows without holding the exclusive DDL lock during the scan.
ALTER TABLE "ProblemJudgeProgramVerificationJob"
  VALIDATE CONSTRAINT "ProblemJudgeProgramVerificationJob_home_identity_shape";
