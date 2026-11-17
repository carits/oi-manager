ALTER TABLE "ProblemDataGenerationCase" ADD COLUMN "evidence" JSONB;
CREATE TABLE "ProblemSemanticVerification" (
  "id" TEXT PRIMARY KEY, "problemId" INTEGER NOT NULL REFERENCES "Problem"("id") ON DELETE RESTRICT,
  "writerId" TEXT UNIQUE REFERENCES "ProblemTestSetWriter"("id") ON DELETE RESTRICT,
  "inputHash" TEXT NOT NULL, "inputSnapshot" JSONB NOT NULL, "status" TEXT NOT NULL DEFAULT 'queued',
  "report" JSONB, "judgeId" TEXT, "fencingToken" TEXT UNIQUE, "homeIdentity" JSONB,
  "leaseExpiresAt" TIMESTAMP(3), "executionDeadlineAt" TIMESTAMP(3), "testSetReaderId" INTEGER REFERENCES "ProblemTestSetReader"("id") ON DELETE RESTRICT, "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "ProblemSemanticVerification_status_createdAt_idx" ON "ProblemSemanticVerification"("status", "createdAt");
CREATE UNIQUE INDEX "ProblemSemanticVerification_hack_identity_key" ON "ProblemSemanticVerification"("problemId", "inputHash") WHERE "writerId" IS NULL;
