-- 新引用与迁移提交使用同一题目锁，任何事务失败都不产生部分变更。
CREATE FUNCTION oi_problem_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pid bigint;
  ref record;
BEGIN
  IF TG_ARGV[0] = 'submission' THEN
    IF NEW."problemInternalId" IS NULL OR NEW."problemInternalId" !~ '^[1-9][0-9]{0,9}$' THEN RETURN NEW; END IF;
    pid := NEW."problemInternalId"::bigint;
  ELSIF TG_ARGV[0] = 'contest' THEN
    pid := NEW."canonicalProblemId";
    IF pid IS NULL THEN
      -- 旧格式比赛条目可能只有外部身份，数据已迁出时同样阻止重新挂载。
      FOR ref IN SELECT id FROM "Problem" WHERE lower(platform) = lower(NEW."ojName")
        AND lower("problemId") = lower(NEW."problemId") ORDER BY id LOOP
        PERFORM oi_assert_problem_reference_open(ref.id);
      END LOOP;
      RETURN NEW;
    END IF;
  ELSE
    pid := NEW."problemId";
  END IF;
  IF pid BETWEEN 1 AND 2147483647 THEN PERFORM oi_assert_problem_reference_open(pid::integer); END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION oi_assert_problem_reference_open(pid integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE blocked boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(pid::text,0));
  SELECT ("migratedToProblemId" IS NOT NULL OR "transferWriteFence" IS NOT NULL OR "targetPendingTransferId" IS NOT NULL)
    INTO blocked FROM "Problem" WHERE id=pid FOR SHARE;
  IF blocked THEN RAISE EXCEPTION 'PROBLEM_TRANSFER_FENCED' USING ERRCODE='23514'; END IF;
END $$;
CREATE TRIGGER oi_transfer_ref BEFORE INSERT OR UPDATE OF "problemInternalId" ON "Submission"
  FOR EACH ROW EXECUTE FUNCTION oi_problem_reference_guard('submission');
CREATE TRIGGER oi_transfer_ref BEFORE INSERT OR UPDATE OF "canonicalProblemId","problemId","ojName" ON "ContestProblem"
  FOR EACH ROW EXECUTE FUNCTION oi_problem_reference_guard('contest');
DO $$ DECLARE rel text; BEGIN
  FOREACH rel IN ARRAY ARRAY['AssignmentProblem','TrainingSessionProblem','ProblemListEntry','DataProduct','DataEntitlement'] LOOP
    EXECUTE format('CREATE TRIGGER oi_transfer_ref BEFORE INSERT OR UPDATE OF "problemId" ON %I FOR EACH ROW EXECUTE FUNCTION oi_problem_reference_guard()', rel);
  END LOOP;
END $$;
CREATE TRIGGER oi_transfer_product_reactivation BEFORE UPDATE OF status ON "DataProduct"
  FOR EACH ROW WHEN (NEW.status='ACTIVE' AND OLD.status<>NEW.status) EXECUTE FUNCTION oi_problem_reference_guard();
CREATE TRIGGER oi_transfer_entitlement_reactivation BEFORE UPDATE OF "revokedAt" ON "DataEntitlement"
  FOR EACH ROW WHEN (NEW."revokedAt" IS NULL AND OLD."revokedAt" IS NOT NULL) EXECUTE FUNCTION oi_problem_reference_guard();

-- 目标题可在隔离阶段由迁移任务调用验证链路，源题屏障禁止启动新的后台任务。
CREATE FUNCTION oi_transfer_source_job_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE blocked boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."problemId"::text,0));
  SELECT ("migratedToProblemId" IS NOT NULL OR "transferWriteFence" IS NOT NULL) INTO blocked
    FROM "Problem" WHERE id=NEW."problemId" FOR SHARE;
  IF blocked THEN RAISE EXCEPTION 'PROBLEM_TRANSFER_FENCED' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE rel text; BEGIN
  FOREACH rel IN ARRAY ARRAY['ProblemTestSetReader','ProblemTestSetWriter','QualityEvaluationJob','ProblemDataGenerationJob',
    'ProblemJudgeProgramVerificationJob','ProblemHackAttempt','ProblemSemanticVerification','ProblemTestSetPromotionJob'] LOOP
    EXECUTE format('CREATE TRIGGER oi_transfer_job BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION oi_transfer_source_job_guard()',rel);
  END LOOP;
END $$;
