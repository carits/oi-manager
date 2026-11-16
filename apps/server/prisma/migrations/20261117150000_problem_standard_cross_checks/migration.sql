CREATE TABLE "ProblemStandardCrossCheck" (
    "id" SERIAL NOT NULL,
    "problemId" INTEGER NOT NULL,
    "programId" INTEGER NOT NULL,
    "versionId" INTEGER NOT NULL,
    "orderIndex" INTEGER NOT NULL,
    "policyVersion" TEXT NOT NULL DEFAULT 'v1',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProblemStandardCrossCheck_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProblemStandardCrossCheck_problemId_versionId_key"
  ON "ProblemStandardCrossCheck"("problemId", "versionId");
CREATE UNIQUE INDEX "ProblemStandardCrossCheck_problemId_orderIndex_key"
  ON "ProblemStandardCrossCheck"("problemId", "orderIndex");
CREATE INDEX "ProblemStandardCrossCheck_problemId_status_idx"
  ON "ProblemStandardCrossCheck"("problemId", "status");
CREATE INDEX "ProblemStandardCrossCheck_versionId_idx"
  ON "ProblemStandardCrossCheck"("versionId");

ALTER TABLE "ProblemStandardCrossCheck"
  ADD CONSTRAINT "ProblemStandardCrossCheck_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProblemStandardCrossCheck"
  ADD CONSTRAINT "ProblemStandardCrossCheck_programId_fkey"
  FOREIGN KEY ("programId") REFERENCES "ProblemJudgeProgram"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProblemStandardCrossCheck"
  ADD CONSTRAINT "ProblemStandardCrossCheck_versionId_fkey"
  FOREIGN KEY ("versionId") REFERENCES "ProblemJudgeProgramVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProblemStandardCrossCheck"
  ADD CONSTRAINT "ProblemStandardCrossCheck_orderIndex_check"
  CHECK ("orderIndex" IN (0, 1));
