-- Keep the legacy metadata/object split writable while enforcing consistency for
-- every new or changed testdata row. The preceding inventory migration adds the
-- NOT VALID composite FK; this migration adds the size invariant without
-- validating historical rows (including the known 599/627 DB_ONLY rows).
ALTER TABLE "TestdataFile"
  ADD CONSTRAINT "TestdataFile_size_nonnegative"
  CHECK ("size" >= 0) NOT VALID;

ALTER TABLE "TestdataObject"
  ADD CONSTRAINT "TestdataObject_size_nonnegative"
  CHECK ("size" >= 0) NOT VALID;

CREATE INDEX "TestdataFile_problemId_sha256_idx"
  ON "TestdataFile"("problemId", "sha256");

CREATE OR REPLACE FUNCTION "testdata_assert_object_size_match"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'TestdataFile' THEN
    -- A NULL SHA has no object identity yet. The composite FK handles every
    -- non-NULL identity on new writes while retaining legacy NULL metadata.
    IF NEW."sha256" IS NULL THEN
      RETURN NEW;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM "TestdataObject" AS object
      WHERE object."problemId" = NEW."problemId"
        AND object."sha256" = NEW."sha256"
        AND object."size" <> NEW."size"
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        CONSTRAINT = 'TestdataFile_object_size_match',
        MESSAGE = 'TestdataFile size must match its TestdataObject';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1
      FROM "TestdataFile" AS file
      WHERE file."problemId" = NEW."problemId"
        AND file."sha256" = NEW."sha256"
        AND file."size" <> NEW."size"
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        CONSTRAINT = 'TestdataObject_file_size_match',
        MESSAGE = 'TestdataObject size must match its TestdataFile metadata';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "TestdataFile_object_size_match"
  AFTER INSERT OR UPDATE OF "problemId", "sha256", "size" ON "TestdataFile"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "testdata_assert_object_size_match"();

CREATE CONSTRAINT TRIGGER "TestdataObject_file_size_match"
  AFTER INSERT OR UPDATE OF "problemId", "sha256", "size" ON "TestdataObject"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "testdata_assert_object_size_match"();
