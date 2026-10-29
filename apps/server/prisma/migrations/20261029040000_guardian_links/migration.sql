CREATE TABLE "GuardianLink" (
  "id" SERIAL NOT NULL,
  "guardianUserId" INTEGER NOT NULL,
  "learnerUserId" INTEGER NOT NULL,
  "organizationId" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "verificationMethod" TEXT,
  "verifiedByUserId" INTEGER,
  "verifiedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "revokeReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GuardianLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GuardianLink_guardianUserId_learnerUserId_organizationId_key" ON "GuardianLink"("guardianUserId", "learnerUserId", "organizationId");
CREATE INDEX "GuardianLink_guardianUserId_status_updatedAt_idx" ON "GuardianLink"("guardianUserId", "status", "updatedAt");
CREATE INDEX "GuardianLink_learnerUserId_organizationId_status_idx" ON "GuardianLink"("learnerUserId", "organizationId", "status");
CREATE INDEX "GuardianLink_organizationId_status_updatedAt_idx" ON "GuardianLink"("organizationId", "status", "updatedAt");
ALTER TABLE "GuardianLink" ADD CONSTRAINT "GuardianLink_guardianUserId_fkey" FOREIGN KEY ("guardianUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GuardianLink" ADD CONSTRAINT "GuardianLink_learnerUserId_fkey" FOREIGN KEY ("learnerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GuardianLink" ADD CONSTRAINT "GuardianLink_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GuardianLink" ADD CONSTRAINT "GuardianLink_verifiedByUserId_fkey" FOREIGN KEY ("verifiedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
