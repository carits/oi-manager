CREATE TABLE "OrganizationRegistrationInvitation" (
  "id" SERIAL PRIMARY KEY,
  "organizationId" INTEGER NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "memberRole" TEXT NOT NULL,
  "relationType" TEXT NOT NULL,
  "realName" TEXT,
  "createdByUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "createdByMembershipId" INTEGER NOT NULL REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT,
  "headTeacherMembershipId" INTEGER REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "redeemedByUserId" INTEGER REFERENCES "User"("id") ON DELETE RESTRICT,
  "redeemedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "OrganizationRegistrationInvitation_organizationId_status_expiresAt_idx"
  ON "OrganizationRegistrationInvitation"("organizationId", "status", "expiresAt");
CREATE INDEX "OrganizationRegistrationInvitation_redeemedByUserId_idx"
  ON "OrganizationRegistrationInvitation"("redeemedByUserId");

CREATE TABLE "AuthCaptchaChallenge" (
  "id" TEXT PRIMARY KEY,
  "purpose" TEXT NOT NULL,
  "organizationId" INTEGER REFERENCES "Organization"("id") ON DELETE CASCADE,
  "answerHash" TEXT NOT NULL,
  "contextHash" TEXT NOT NULL,
  "failCount" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AuthCaptchaChallenge_expiresAt_idx" ON "AuthCaptchaChallenge"("expiresAt");

CREATE TABLE "AccountRecoveryCode" (
  "id" SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "codeHash" TEXT NOT NULL UNIQUE,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AccountRecoveryCode_userId_usedAt_idx" ON "AccountRecoveryCode"("userId", "usedAt");

CREATE TABLE "AuthRateBucket" (
  "action" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "windowStart" TIMESTAMP(3) NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthRateBucket_pkey" PRIMARY KEY ("action", "keyHash", "windowStart")
);
CREATE INDEX "AuthRateBucket_windowStart_idx" ON "AuthRateBucket"("windowStart");
