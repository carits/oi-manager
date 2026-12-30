BEGIN;
SET LOCAL lock_timeout = '8s';
LOCK TABLE carits_sequence, "Problem" IN SHARE ROW EXCLUSIVE MODE;

-- 只隔离已核对的历史训练夹具。保留原行、原题号、ownerId 和所有资产，不向正常题库重新发号。
DO $$
DECLARE
  ids integer[];
  numbers text[];
BEGIN
  SELECT array_agg(id), array_agg("problemId" ORDER BY "problemId" COLLATE "C")
    INTO ids, numbers FROM "Problem"
   WHERE platform = 'carits' AND title = '训练引擎题目' AND "problemId" ~ '^TE-[0-9a-f]{8}$'
     AND "libraryScope" = 'personal' AND status = 'archived' AND visibility = 'private'
     AND "createdAt" BETWEEN '2026-09-24 16:51:33' AND '2026-09-24 16:51:40'
     AND "transferWriteFence" IS NULL AND "targetPendingTransferId" IS NULL AND "migratedToProblemId" IS NULL;
  IF ids IS NOT NULL THEN
    IF cardinality(ids) <> 47 OR md5(array_to_string(numbers, ',')) <> '22b90941b5df641323348c6e4495283b'
       OR EXISTS (SELECT FROM "AssignmentProblem" WHERE "problemId" = ANY(ids))
       OR EXISTS (SELECT FROM "ContestProblem" WHERE "canonicalProblemId" = ANY(ids))
       OR EXISTS (SELECT FROM "TrainingSessionProblem" WHERE "problemId" = ANY(ids))
       OR EXISTS (SELECT FROM "ProblemListEntry" WHERE "problemId" = ANY(ids))
       OR EXISTS (SELECT FROM "Submission" WHERE "problemInternalId" = ANY(ids::text[]) OR "problemId" = ANY(numbers)) THEN
      RAISE EXCEPTION '历史训练夹具范围或引用发生变化，停止迁移';
    END IF;
    UPDATE "Problem" SET "libraryScope" = 'legacy', "libraryKey" = 'legacy:training-fixture',
      "personalOwnerUserId" = NULL WHERE id = ANY(ids);
  END IF;
END $$;

ALTER TABLE "Problem" ADD CONSTRAINT "Problem_carits_number_check" CHECK (
  platform <> 'carits' OR "problemId" ~ '^[1-9][0-9]{3,9}$' OR
  ("libraryScope" = 'legacy' AND "libraryKey" = 'legacy:training-fixture' AND status = 'archived'
   AND visibility = 'private' AND "problemId" ~ '^TE-[0-9a-f]{8}$')
);
CREATE UNIQUE INDEX "Problem_carits_number_unique" ON "Problem" ("problemId") WHERE platform = 'carits';

-- 只向前对齐历史最大题号。保留已分配的高水位，不补洞、不回收。
INSERT INTO carits_sequence (id, "nextId")
SELECT 1, greatest(1000, coalesce(max("problemId"::bigint), 999) + 1)
  FROM "Problem" WHERE platform = 'carits' AND "problemId" ~ '^[1-9][0-9]{3,9}$'
ON CONFLICT (id) DO UPDATE SET "nextId" = greatest(carits_sequence."nextId", excluded."nextId");

-- 发号与落题必须在同一事务完成。事务结束时不得有未被消费的号码。
ALTER TABLE carits_sequence ADD COLUMN pending boolean NOT NULL DEFAULT false;
ALTER TABLE carits_sequence ADD CONSTRAINT carits_sequence_singleton CHECK (id = 1 AND "nextId" >= 1000);
CREATE FUNCTION oi_carits_sequence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT OLD.pending AND NEW."nextId" = OLD."nextId" + 1 THEN
      NEW.pending := true;
      RETURN NEW;
    END IF;
    IF OLD.pending AND NOT NEW.pending AND NEW."nextId" = OLD."nextId" AND pg_trigger_depth() = 2 THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '禁止重置、跳过或重复分配 Carits 题号' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER oi_carits_guard BEFORE UPDATE OR DELETE ON carits_sequence
  FOR EACH ROW EXECUTE FUNCTION oi_carits_sequence_guard();
CREATE TRIGGER oi_carits_guard_truncate BEFORE TRUNCATE ON carits_sequence
  FOR EACH STATEMENT EXECUTE FUNCTION oi_carits_sequence_guard();

CREATE FUNCTION oi_carits_require_problem() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM "Problem" WHERE platform = 'carits' AND "problemId" = (NEW."nextId" - 1)::text)
     OR EXISTS (SELECT FROM carits_sequence WHERE id = 1 AND pending) THEN
    RAISE EXCEPTION 'Carits 题号分配必须与建题一同提交' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER oi_carits_require_problem AFTER UPDATE ON carits_sequence
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.pending)
  EXECUTE FUNCTION oi_carits_require_problem();

CREATE FUNCTION oi_carits_check_problem() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.platform = 'carits' OR NEW.platform = 'carits') AND
       (OLD.platform, OLD."problemId") IS DISTINCT FROM (NEW.platform, NEW."problemId") THEN
      RAISE EXCEPTION 'Carits 题号和来源不能修改' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.platform = 'carits' THEN
    UPDATE carits_sequence SET pending = false
      WHERE id = 1 AND pending AND ("nextId" - 1)::text = NEW."problemId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Carits 题号必须由系统在建题事务内分配' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER oi_carits_check_problem BEFORE INSERT OR UPDATE OF platform, "problemId" ON "Problem"
  FOR EACH ROW EXECUTE FUNCTION oi_carits_check_problem();
COMMIT;
