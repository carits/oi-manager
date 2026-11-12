-- 作业硬切换到发布态：已有完整草稿直接开放，不完整草稿取消。
UPDATE "Assignment" a
SET "status" = 'OPEN',
    "publishAt" = COALESCE(a."publishAt", NOW()),
    "publishedAt" = COALESCE(a."publishedAt", NOW()),
    "statusRevision" = a."statusRevision" + 1
WHERE a."status" = 'DRAFT'
  AND EXISTS (
    SELECT 1 FROM "AssignmentProblem" p
    WHERE p."assignmentId" = a."id" AND p."removedAt" IS NULL
  )
  AND EXISTS (
    SELECT 1 FROM "AssignmentRecipient" r
    WHERE r."assignmentId" = a."id" AND r."status" NOT IN ('REMOVED', 'EXEMPT')
  );

UPDATE "Assignment" a
SET "status" = 'CANCELLED',
    "cancelledAt" = COALESCE(a."cancelledAt", NOW()),
    "statusRevision" = a."statusRevision" + 1
WHERE a."status" = 'DRAFT';

ALTER TYPE "AssignmentStatus" RENAME TO "AssignmentStatus_old";
CREATE TYPE "AssignmentStatus" AS ENUM ('SCHEDULED', 'OPEN', 'OVERDUE', 'CLOSED', 'REVIEWING', 'RELEASED', 'CANCELLED');
ALTER TABLE "Assignment"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "AssignmentStatus"
    USING ("status"::text::"AssignmentStatus"),
  ALTER COLUMN "status" SET DEFAULT 'OPEN';
DROP TYPE "AssignmentStatus_old";
