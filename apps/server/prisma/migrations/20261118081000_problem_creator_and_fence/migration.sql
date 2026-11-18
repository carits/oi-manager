-- 历史数据和无人值守导入的创建者保留空值。
ALTER TABLE "Problem" ADD COLUMN "createdByUserId" integer REFERENCES "User"(id) ON DELETE RESTRICT;

CREATE FUNCTION oi_preserve_problem_provenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId" THEN
    RAISE EXCEPTION 'PROBLEM_CREATOR_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF (OLD."migratedToProblemId" IS NOT NULL OR OLD."transferWriteFence" IS NOT NULL)
      AND NEW."assetRevision" IS DISTINCT FROM OLD."assetRevision" THEN
    RAISE EXCEPTION 'PROBLEM_TRANSFER_FENCED' USING ERRCODE='23514';
  END IF;
  IF OLD."migratedToProblemId" IS NOT NULL AND
       (NEW."migratedToProblemId", NEW.status, NEW."libraryKey", NEW.visibility)
       IS DISTINCT FROM (OLD."migratedToProblemId", OLD.status, OLD."libraryKey", OLD.visibility) THEN
    RAISE EXCEPTION 'PROBLEM_TRANSFER_FENCED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
-- 在版本更新触发器之后执行，子资产与并发编辑均受到迁移保护。
CREATE TRIGGER zz_preserve_problem_provenance BEFORE UPDATE ON "Problem"
FOR EACH ROW EXECUTE FUNCTION oi_preserve_problem_provenance();
