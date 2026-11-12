CREATE TYPE "AssignmentWorkflowVersion" AS ENUM ('PRACTICE_V1');

ALTER TABLE "Assignment" ADD COLUMN "workflowVersion" "AssignmentWorkflowVersion" NOT NULL DEFAULT 'PRACTICE_V1';
ALTER TABLE "Assignment" ADD COLUMN "deadlineAt" TIMESTAMP(3);
ALTER TABLE "Assignment" ADD COLUMN "requestKey" TEXT;

CREATE UNIQUE INDEX "Assignment_requestKey_key" ON "Assignment"("requestKey");
CREATE INDEX "Assignment_workflowVersion_deadlineAt_idx" ON "Assignment"("workflowVersion", "deadlineAt");
