CREATE TABLE "PlatformProblemQualification" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "snapshot" JSONB NOT NULL,
  "checks" JSONB NOT NULL,
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformProblemQualification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PlatformProblemQualification_problemId_key"
  ON "PlatformProblemQualification"("problemId");
CREATE INDEX "PlatformProblemQualification_status_updatedAt_idx"
  ON "PlatformProblemQualification"("status", "updatedAt");
ALTER TABLE "PlatformProblemQualification"
  ADD CONSTRAINT "PlatformProblemQualification_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;