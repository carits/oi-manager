-- 六类既有任务固定执行归属；旧观察模式任务保留 NULL，不伪造会话。
CREATE FUNCTION judge_task_home_valid(identity jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE WHEN jsonb_typeof(identity) = 'object' THEN
    (SELECT count(*) FROM jsonb_object_keys(identity)) = 5
    AND identity ?& ARRAY['homeJudgeId', 'homeEpoch', 'connectionId', 'processBootId', 'dataVolumeId']
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(identity) item
      WHERE jsonb_typeof(item.value) <> 'string'
         OR length(item.value #>> '{}') NOT BETWEEN 1 AND 256
    )
    AND CASE WHEN identity->>'homeEpoch' ~ '^[1-9][0-9]{0,18}$'
      THEN (identity->>'homeEpoch')::numeric <= 9223372036854775807 ELSE false END
  ELSE false END
$$;
ALTER TABLE "JudgeAttempt" ADD COLUMN "homeIdentity" jsonb;
ALTER TABLE "JudgeAttempt" ADD CONSTRAINT "JudgeAttempt_home_identity_shape"
  CHECK ("homeIdentity" IS NULL OR COALESCE(judge_task_home_valid("homeIdentity"), false));
ALTER TABLE "ProblemHackAttempt" ADD COLUMN "homeIdentity" jsonb;
ALTER TABLE "ProblemHackAttempt" ADD CONSTRAINT "ProblemHackAttempt_home_identity_shape"
  CHECK ("homeIdentity" IS NULL OR COALESCE(judge_task_home_valid("homeIdentity"), false));
ALTER TABLE "ProblemDataGenerationJob" ADD COLUMN "homeIdentity" jsonb;
ALTER TABLE "ProblemDataGenerationJob" ADD CONSTRAINT "ProblemDataGenerationJob_home_identity_shape"
  CHECK ("homeIdentity" IS NULL OR COALESCE(judge_task_home_valid("homeIdentity"), false));
ALTER TABLE "CandidateEvaluationRun" ADD COLUMN "homeIdentity" jsonb;
ALTER TABLE "CandidateEvaluationRun" ADD CONSTRAINT "CandidateEvaluationRun_home_identity_shape"
  CHECK ("homeIdentity" IS NULL OR COALESCE(judge_task_home_valid("homeIdentity"), false));
ALTER TABLE "ProblemJudgeProgramVerificationJob" ADD COLUMN "homeIdentity" jsonb;
ALTER TABLE "ProblemJudgeProgramVerificationJob" ADD CONSTRAINT "ProblemJudgeProgramVerificationJob_home_identity_shape"
  CHECK ("homeIdentity" IS NULL OR COALESCE(judge_task_home_valid("homeIdentity"), false));
ALTER TABLE "QualityEvaluationJob" ADD COLUMN "verificationHomeIdentity" jsonb;
ALTER TABLE "QualityEvaluationJob" ADD CONSTRAINT "QualityEvaluationJob_home_identity_shape"
  CHECK ("verificationHomeIdentity" IS NULL OR COALESCE(judge_task_home_valid("verificationHomeIdentity"), false));
