-- 质量任务沿用固定输入保护；旧触发器引用已退役 revision 字段，改为规范槽与图。
CREATE OR REPLACE FUNCTION prevent_quality_job_input_mutation()
RETURNS trigger AS $$
BEGIN
  IF OLD."verificationStatus" = 'complete' AND (
    NEW."verificationStatus" IS DISTINCT FROM OLD."verificationStatus"
    OR NEW."verificationReport" IS DISTINCT FROM OLD."verificationReport"
  ) THEN
    RAISE EXCEPTION 'QualityEvaluationJob verification evidence is immutable';
  END IF;
  IF NEW."problemId" IS DISTINCT FROM OLD."problemId"
    OR NEW."slot" IS DISTINCT FROM OLD."slot"
    OR NEW."graphHash" IS DISTINCT FROM OLD."graphHash"
    OR NEW."corpusRevisionId" IS DISTINCT FROM OLD."corpusRevisionId"
    OR NEW."qualityRuleVersion" IS DISTINCT FROM OLD."qualityRuleVersion"
    OR NEW."ruleConfig" IS DISTINCT FROM OLD."ruleConfig"
    OR NEW."inputSnapshot" IS DISTINCT FROM OLD."inputSnapshot"
    OR NEW."inputHash" IS DISTINCT FROM OLD."inputHash"
    OR NEW."featureSchemaHash" IS DISTINCT FROM OLD."featureSchemaHash"
    OR NEW."solutionProfileSchemaHash" IS DISTINCT FROM OLD."solutionProfileSchemaHash"
    OR NEW."standardVersionId" IS DISTINCT FROM OLD."standardVersionId"
    OR NEW."validatorVersionId" IS DISTINCT FROM OLD."validatorVersionId"
    OR NEW."classifierVersionId" IS DISTINCT FROM OLD."classifierVersionId"
    OR NEW."checkerHash" IS DISTINCT FROM OLD."checkerHash"
    OR NEW."judgeConfigHash" IS DISTINCT FROM OLD."judgeConfigHash"
    OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."queuedAt" IS DISTINCT FROM OLD."queuedAt"
  THEN
    RAISE EXCEPTION 'QualityEvaluationJob pinned inputs are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
