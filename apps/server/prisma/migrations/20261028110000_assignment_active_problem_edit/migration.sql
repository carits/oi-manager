BEGIN;
ALTER TABLE "AssignmentProblem" ADD COLUMN "removedAt" TIMESTAMP(3);
DROP INDEX IF EXISTS "AssignmentProblem_assignmentId_problemId_key";
DROP INDEX IF EXISTS "AssignmentProblem_assignmentId_orderIndex_key";
CREATE INDEX "AssignmentProblem_assignmentId_problemId_idx" ON "AssignmentProblem"("assignmentId", "problemId");
CREATE INDEX "AssignmentProblem_assignmentId_orderIndex_idx" ON "AssignmentProblem"("assignmentId", "orderIndex");
CREATE INDEX "AssignmentProblem_assignmentId_removedAt_idx" ON "AssignmentProblem"("assignmentId", "removedAt");
COMMIT;
