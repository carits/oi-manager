CREATE TABLE "PlatformProblemQualificationRecord" (
  "id" TEXT PRIMARY KEY, "problemId" INTEGER NOT NULL REFERENCES "Problem"("id") ON DELETE RESTRICT,
  "revision" INTEGER NOT NULL, "status" TEXT NOT NULL, "snapshot" JSONB NOT NULL, "checks" JSONB NOT NULL,
  "reviewedById" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("problemId", "revision")
);
ALTER TABLE "PlatformProblemQualification" ADD COLUMN "historyId" TEXT UNIQUE REFERENCES "PlatformProblemQualificationRecord"("id") ON DELETE RESTRICT;
INSERT INTO "PlatformProblemQualificationRecord" ("id", "problemId", "revision", "status", "snapshot", "checks", "reviewedById", "createdAt")
SELECT "id", "problemId", "revision", "status", "snapshot", "checks", "reviewedById", "updatedAt" FROM "PlatformProblemQualification";
UPDATE "PlatformProblemQualification" SET "historyId" = "id", "status" = 'stale';
CREATE FUNCTION reject_qualification_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '资格执行历史不可修改或删除'; END $$;
CREATE TRIGGER qualification_history_immutable BEFORE UPDATE OR DELETE ON "PlatformProblemQualificationRecord"
FOR EACH ROW EXECUTE FUNCTION reject_qualification_history_mutation();
CREATE FUNCTION invalidate_platform_qualification_dependency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_id INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN target_id := (to_jsonb(OLD)->>CASE WHEN TG_TABLE_NAME = 'Problem' THEN 'id' ELSE 'problemId' END)::INTEGER;
  ELSE target_id := (to_jsonb(NEW)->>CASE WHEN TG_TABLE_NAME = 'Problem' THEN 'id' ELSE 'problemId' END)::INTEGER; END IF;
  UPDATE "PlatformProblemQualification" SET "status" = 'stale', "revision" = "revision" + 1, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "problemId" = target_id AND "status" <> 'stale';
  RETURN NULL;
END $$;
CREATE TRIGGER qualification_hack_dependency AFTER INSERT OR UPDATE OR DELETE ON "ProblemHackConfig" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
CREATE TRIGGER qualification_cross_dependency AFTER INSERT OR UPDATE OR DELETE ON "ProblemStandardCrossCheck" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
CREATE TRIGGER qualification_slot_dependency AFTER INSERT OR UPDATE OF "graphHash", "judgeConfigHash", "datasetManifestHash", "fencingToken", "writerGateClosed" OR DELETE ON "ProblemTestSetSlot" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
CREATE TRIGGER qualification_statement_dependency AFTER INSERT OR UPDATE OR DELETE ON "ProblemStatement" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();

CREATE TRIGGER qualification_program_dependency AFTER INSERT OR UPDATE OF "currentVersionId", "status" OR DELETE ON "ProblemJudgeProgram" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
CREATE TRIGGER qualification_version_dependency AFTER INSERT OR UPDATE OF "compileStatus", "lifecycleStatus", "sourceSha256", "source" OR DELETE ON "ProblemJudgeProgramVersion" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
CREATE TRIGGER qualification_content_dependency AFTER UPDATE OF "title", "description", "judgeConfig", "timeLimit", "memoryLimit", "statementType", "statementPdfUrl", "allowedLanguages", "problemType", "ojBindings" ON "Problem" FOR EACH ROW EXECUTE FUNCTION invalidate_platform_qualification_dependency();
