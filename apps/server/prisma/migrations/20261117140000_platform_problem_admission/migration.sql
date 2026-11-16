CREATE TABLE "PlatformProblemAdmission" (
  "id" TEXT NOT NULL,
  "sourceProblemId" INTEGER NOT NULL,
  "applicantUserId" INTEGER NOT NULL,
  "organizationId" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'NOT_APPLIED',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "requestReason" TEXT,
  "evidence" JSONB,
  "snapshot" JSONB,
  "reviewNote" TEXT,
  "reviewedById" INTEGER,
  "reviewedAt" TIMESTAMP(3),
  "approvedProblemId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformProblemAdmission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformProblemAdmission_approvedProblemId_key" ON "PlatformProblemAdmission"("approvedProblemId");
CREATE INDEX "PlatformProblemAdmission_sourceProblemId_status_updatedAt_idx" ON "PlatformProblemAdmission"("sourceProblemId", "status", "updatedAt");
CREATE INDEX "PlatformProblemAdmission_status_updatedAt_idx" ON "PlatformProblemAdmission"("status", "updatedAt");
CREATE INDEX "PlatformProblemAdmission_applicantUserId_createdAt_idx" ON "PlatformProblemAdmission"("applicantUserId", "createdAt");
ALTER TABLE "PlatformProblemAdmission"
  ADD CONSTRAINT "PlatformProblemAdmission_sourceProblemId_fkey" FOREIGN KEY ("sourceProblemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PlatformProblemAdmission_applicantUserId_fkey" FOREIGN KEY ("applicantUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PlatformProblemAdmission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PlatformProblemAdmission_approvedProblemId_fkey" FOREIGN KEY ("approvedProblemId") REFERENCES "Problem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "PlatformProblemAdmission_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;