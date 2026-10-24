BEGIN;

ALTER TABLE "Organization" ADD COLUMN "announcement" TEXT;

UPDATE "Organization" AS organization
SET "announcement" = school."announcement"
FROM "School" AS school
WHERE school."id" = organization."id"
  AND school."announcement" IS NOT NULL;

ALTER TABLE "School" DROP COLUMN "announcement";

COMMIT;
