CREATE TYPE "ProblemContributorGrantPreset" AS ENUM ('data_contributor', 'asset_contributor');
CREATE TYPE "ProblemContributorGrantStatus" AS ENUM ('active', 'revoked', 'expired');
CREATE TYPE "ProblemJudgeProgramReviewStatus" AS ENUM ('pending', 'approved', 'rejected', 'withdrawn');

CREATE TABLE "ProblemContributorGrant" (
  "id" SERIAL NOT NULL,
  "problemId" INTEGER NOT NULL,
  "userId" INTEGER NOT NULL,
  "preset" "ProblemContributorGrantPreset" NOT NULL,
  "status" "ProblemContributorGrantStatus" NOT NULL DEFAULT 'active',
  "attributionOrganizationId" INTEGER,
  "grantedBy" INTEGER NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "revokedBy" INTEGER,
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "note" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProblemContributorGrant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProblemContributorGrantAuditLog" (
  "id" SERIAL NOT NULL,
  "grantId" INTEGER NOT NULL,
  "problemId" INTEGER NOT NULL,
  "targetUserId" INTEGER NOT NULL,
  "actorUserId" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "beforeSnapshot" JSONB,
  "afterSnapshot" JSONB,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProblemContributorGrantAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProblemJudgeProgramReview" (
  "id" SERIAL NOT NULL,
  "problemId" INTEGER NOT NULL,
  "programId" INTEGER NOT NULL,
  "versionId" INTEGER NOT NULL,
  "requestedBy" INTEGER NOT NULL,
  "attributionOrganizationId" INTEGER,
  "status" "ProblemJudgeProgramReviewStatus" NOT NULL DEFAULT 'pending',
  "reviewerId" INTEGER,
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  CONSTRAINT "ProblemJudgeProgramReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProblemContributorGrant_problemId_userId_key" ON "ProblemContributorGrant"("problemId", "userId");
CREATE INDEX "ProblemContributorGrant_userId_status_expiresAt_idx" ON "ProblemContributorGrant"("userId", "status", "expiresAt");
CREATE INDEX "ProblemContributorGrant_problemId_status_idx" ON "ProblemContributorGrant"("problemId", "status");
CREATE INDEX "ProblemContributorGrant_attributionOrganizationId_idx" ON "ProblemContributorGrant"("attributionOrganizationId");
CREATE INDEX "ProblemContributorGrantAuditLog_grantId_createdAt_idx" ON "ProblemContributorGrantAuditLog"("grantId", "createdAt");
CREATE INDEX "ProblemContributorGrantAuditLog_problemId_createdAt_idx" ON "ProblemContributorGrantAuditLog"("problemId", "createdAt");
CREATE INDEX "ProblemContributorGrantAuditLog_targetUserId_createdAt_idx" ON "ProblemContributorGrantAuditLog"("targetUserId", "createdAt");
CREATE UNIQUE INDEX "ProblemJudgeProgramReview_versionId_key" ON "ProblemJudgeProgramReview"("versionId");
CREATE INDEX "ProblemJudgeProgramReview_problemId_status_createdAt_idx" ON "ProblemJudgeProgramReview"("problemId", "status", "createdAt");
CREATE INDEX "ProblemJudgeProgramReview_requestedBy_status_idx" ON "ProblemJudgeProgramReview"("requestedBy", "status");
CREATE INDEX "ProblemJudgeProgramReview_attributionOrganizationId_idx" ON "ProblemJudgeProgramReview"("attributionOrganizationId");

ALTER TABLE "ProblemContributorGrant" ADD CONSTRAINT "ProblemContributorGrant_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrant" ADD CONSTRAINT "ProblemContributorGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrant" ADD CONSTRAINT "ProblemContributorGrant_attributionOrganizationId_fkey" FOREIGN KEY ("attributionOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrant" ADD CONSTRAINT "ProblemContributorGrant_grantedBy_fkey" FOREIGN KEY ("grantedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrant" ADD CONSTRAINT "ProblemContributorGrant_revokedBy_fkey" FOREIGN KEY ("revokedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrantAuditLog" ADD CONSTRAINT "ProblemContributorGrantAuditLog_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ProblemContributorGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrantAuditLog" ADD CONSTRAINT "ProblemContributorGrantAuditLog_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrantAuditLog" ADD CONSTRAINT "ProblemContributorGrantAuditLog_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemContributorGrantAuditLog" ADD CONSTRAINT "ProblemContributorGrantAuditLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ProblemJudgeProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ProblemJudgeProgramVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_attributionOrganizationId_fkey" FOREIGN KEY ("attributionOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProblemJudgeProgramReview" ADD CONSTRAINT "ProblemJudgeProgramReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;