DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "TrainingSession" WHERE "sessionType" = 'GENERAL') THEN
    RAISE EXCEPTION 'TrainingSession GENERAL rows must be removed before the OI/IOI/ACM hard cut';
  END IF;
END $$;

ALTER TABLE "TrainingSession"
  ALTER COLUMN "sessionType" DROP DEFAULT;

ALTER TYPE "TrainingEngineSessionType" RENAME VALUE 'GENERAL' TO 'IOI';

ALTER TABLE "TrainingSession"
  ALTER COLUMN "sessionType" SET DEFAULT 'OI';
