-- Campus-private contests switch from dynamic organization/team membership to explicit activity access.
-- Existing participant and submission facts are preserved; current team or organization membership is never used as historical evidence.

ALTER TABLE "ContestParticipant"
  ADD COLUMN "accessStatus" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN "accessSource" TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "accessRevokedAt" TIMESTAMP(3);

CREATE INDEX "ContestParticipant_contestId_userId_accessStatus_idx"
  ON "ContestParticipant"("contestId", "userId", "accessStatus");

-- A historical submission is reliable proof that the account participated in that exact contest.
INSERT INTO "ContestParticipant" (
  "id", "contestId", "userId", "userType", "joinedAt",
  "organizationIdSnapshot", "ratingStatus", "firstSubmissionAt", "ratingLockedAt",
  "accessStatus", "accessSource"
)
SELECT
  gen_random_uuid()::text,
  s."canonicalContestId",
  s."userId",
  'student',
  MIN(s."createdAt"),
  NULL,
  'RATING_LOCKED',
  MIN(s."createdAt"),
  MIN(s."createdAt"),
  'active',
  'historical_submission'
FROM "Submission" s
JOIN "Contest" c ON c.id = s."canonicalContestId"
WHERE s."canonicalContestId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "ContestParticipant" p
    WHERE p."contestId" = s."canonicalContestId" AND p."userId" = s."userId"
  )
GROUP BY s."canonicalContestId", s."userId";

CREATE TABLE "ContestInvitation" (
  "id" TEXT NOT NULL,
  "contestId" TEXT NOT NULL,
  "inviteeUserId" TEXT NOT NULL,
  "invitedBy" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContestInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContestInvitation_contestId_inviteeUserId_key"
  ON "ContestInvitation"("contestId", "inviteeUserId");
CREATE INDEX "ContestInvitation_inviteeUserId_status_expiresAt_idx"
  ON "ContestInvitation"("inviteeUserId", "status", "expiresAt");
CREATE INDEX "ContestInvitation_invitedBy_createdAt_idx"
  ON "ContestInvitation"("invitedBy", "createdAt");

ALTER TABLE "ContestInvitation" ADD CONSTRAINT "ContestInvitation_contestId_fkey"
  FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContestInvitation" ADD CONSTRAINT "ContestInvitation_inviteeUserId_fkey"
  FOREIGN KEY ("inviteeUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestInvitation" ADD CONSTRAINT "ContestInvitation_invitedBy_fkey"
  FOREIGN KEY ("invitedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
