-- Training is a durable container. Stage-owned groups, members, format and time are the execution facts.
-- Historical sessions with more than one round cannot be reconstructed safely from the V3 global-group model.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "TrainingSession" s
    WHERE s."sessionType"::text = 'GENERAL'
  ) THEN
    RAISE EXCEPTION 'TRAINING_STAGE_MIGRATION_REVIEW_REQUIRED: GENERAL format has no safe per-group ranking mapping';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "TrainingSession" s
    LEFT JOIN "TrainingSessionRound" r ON r."sessionId" = s.id
    GROUP BY s.id
    HAVING COUNT(r.id) <> 1
  ) THEN
    RAISE EXCEPTION 'TRAINING_STAGE_MIGRATION_REVIEW_REQUIRED: a legacy session does not have exactly one reconstructable round';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "TrainingSession" s
    JOIN "TrainingSessionRound" r ON r."sessionId" = s.id
    GROUP BY s.id
    HAVING COUNT(r.id) > 1
  ) THEN
    RAISE EXCEPTION 'TRAINING_STAGE_MIGRATION_REVIEW_REQUIRED: multi-round membership history requires explicit audit';
  END IF;
END $$;

CREATE TYPE "TrainingStageFormat" AS ENUM ('OI', 'IOI', 'ACM');
ALTER TYPE "TrainingRoundLifecycle" ADD VALUE 'PAUSED';

ALTER TABLE "TrainingSession"
  ADD COLUMN "legacyState" JSONB,
  ADD COLUMN "requestKey" TEXT;
UPDATE "TrainingSession"
SET "legacyState" = jsonb_build_object(
  'sessionType', "sessionType"::text,
  'status', "status"::text,
  'scheduledStartAt', "scheduledStartAt",
  'totalDurationSeconds', "totalDurationSeconds",
  'startedAt', "startedAt",
  'runningSince', "runningSince",
  'pausedAt', "pausedAt",
  'endedAt', "endedAt",
  'archivedAt', "archivedAt",
  'activeElapsedSeconds', "activeElapsedSeconds"
);

ALTER TABLE "TrainingSessionRound" ADD COLUMN "requestKey" TEXT;
ALTER TABLE "Submission" ADD COLUMN "trainingElapsedSeconds" INTEGER;
ALTER TABLE "TrainingRoundProblemAssignment" ADD COLUMN "alias" TEXT;
UPDATE "TrainingRoundProblemAssignment" a
SET "alias" = p."alias"
FROM "TrainingSessionProblem" p
WHERE p.id = a."sessionProblemId";

ALTER TABLE "TrainingSessionGroup"
  ADD COLUMN "format" "TrainingStageFormat",
  ADD COLUMN "roundId" TEXT;

UPDATE "TrainingSessionGroup" g
SET
  "roundId" = r.id,
  "format" = s."sessionType"::text::"TrainingStageFormat"
FROM "TrainingSession" s
JOIN "TrainingSessionRound" r ON r."sessionId" = s.id
WHERE g."sessionId" = s.id;

ALTER TABLE "TrainingSessionGroup"
  ALTER COLUMN "format" SET NOT NULL,
  ALTER COLUMN "format" SET DEFAULT 'OI',
  ALTER COLUMN "roundId" SET NOT NULL;

CREATE TABLE "TrainingRoundMember" (
  "id" TEXT NOT NULL,
  "roundId" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  "participantId" TEXT,
  "invitedUserId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'confirmed',
  "confirmedAt" TIMESTAMP(3),
  "activeFrom" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TrainingRoundMember_pkey" PRIMARY KEY ("id")
);

INSERT INTO "TrainingRoundMember" (
  "id", "roundId", "groupId", "participantId", "status", "confirmedAt", "activeFrom", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  g."roundId",
  p."groupId",
  p.id,
  'confirmed',
  p."joinedAt",
  CASE WHEN r."lifecycle" = 'RUNNING' THEN COALESCE(r."startedAt", p."joinedAt") ELSE NULL END,
  p."createdAt",
  CURRENT_TIMESTAMP
FROM "TrainingSessionParticipant" p
JOIN "TrainingSessionGroup" g ON g.id = p."groupId"
JOIN "TrainingSessionRound" r ON r.id = g."roundId";

CREATE TABLE "TrainingRoundProblemAccess" (
  "id" TEXT NOT NULL,
  "roundId" TEXT NOT NULL,
  "groupId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "sessionProblemId" TEXT NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TrainingRoundProblemAccess_pkey" PRIMARY KEY ("id")
);

INSERT INTO "TrainingRoundProblemAccess" (
  "id", "roundId", "groupId", "participantId", "sessionProblemId", "grantedAt"
)
SELECT
  gen_random_uuid()::text,
  m."roundId",
  m."groupId",
  m."participantId",
  a."sessionProblemId",
  COALESCE(m."activeFrom", m."confirmedAt", CURRENT_TIMESTAMP)
FROM "TrainingRoundMember" m
JOIN "TrainingRoundProblemAssignment" a
  ON a."roundId" = m."roundId" AND a."groupId" = m."groupId" AND a."active" = true
WHERE m."participantId" IS NOT NULL AND m."status" = 'confirmed'
ON CONFLICT DO NOTHING;

CREATE TABLE "TrainingInvitation" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "inviteeUserId" TEXT NOT NULL,
  "invitedBy" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "rejectedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TrainingInvitation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "TrainingSessionParticipant"
  ADD COLUMN "accessRevokedAt" TIMESTAMP(3),
  ADD COLUMN "joinSource" TEXT NOT NULL DEFAULT 'direct';

ALTER TABLE "TrainingSessionParticipant" DROP CONSTRAINT "TrainingSessionParticipant_groupId_fkey";
ALTER TABLE "TrainingSessionGroup" DROP CONSTRAINT "TrainingSessionGroup_sessionId_fkey";

DROP INDEX "TrainingSession_organizationId_status_idx";
DROP INDEX "TrainingSession_teamId_status_idx";
DROP INDEX "TrainingSession_status_scheduledStartAt_idx";
DROP INDEX "TrainingSessionParticipant_sessionId_groupId_idx";
DROP INDEX "TrainingSessionGroup_sessionId_status_idx";
DROP INDEX "TrainingSessionGroup_sessionId_name_key";
DROP INDEX "TrainingSessionGroup_sessionId_orderIndex_key";

ALTER TABLE "TrainingSession" DROP COLUMN "activeElapsedSeconds",
DROP COLUMN "archivedAt",
DROP COLUMN "endedAt",
DROP COLUMN "pausedAt",
DROP COLUMN "runningSince",
DROP COLUMN "scheduledStartAt",
DROP COLUMN "sessionType",
DROP COLUMN "startedAt",
DROP COLUMN "status",
DROP COLUMN "totalDurationSeconds";

ALTER TABLE "TrainingSessionParticipant" DROP COLUMN "groupId";
ALTER TABLE "TrainingSessionGroup" DROP COLUMN "sessionId";

CREATE INDEX "TrainingRoundMember_groupId_status_idx" ON "TrainingRoundMember"("groupId", "status");
CREATE INDEX "TrainingRoundMember_participantId_roundId_idx" ON "TrainingRoundMember"("participantId", "roundId");
CREATE INDEX "TrainingRoundMember_invitedUserId_status_idx" ON "TrainingRoundMember"("invitedUserId", "status");
CREATE UNIQUE INDEX "TrainingRoundMember_roundId_participantId_key" ON "TrainingRoundMember"("roundId", "participantId");
CREATE UNIQUE INDEX "TrainingRoundMember_roundId_invitedUserId_key" ON "TrainingRoundMember"("roundId", "invitedUserId");
CREATE UNIQUE INDEX "TrainingRoundProblemAccess_roundId_participantId_sessionProblemId_key"
  ON "TrainingRoundProblemAccess"("roundId", "participantId", "sessionProblemId");
CREATE INDEX "TrainingRoundProblemAccess_participantId_roundId_idx"
  ON "TrainingRoundProblemAccess"("participantId", "roundId");
CREATE INDEX "TrainingRoundProblemAccess_sessionProblemId_idx"
  ON "TrainingRoundProblemAccess"("sessionProblemId");
CREATE INDEX "TrainingRoundProblemAccess_groupId_idx"
  ON "TrainingRoundProblemAccess"("groupId");
CREATE UNIQUE INDEX "TrainingSession_requestKey_key" ON "TrainingSession"("requestKey");
CREATE UNIQUE INDEX "TrainingSessionRound_requestKey_key" ON "TrainingSessionRound"("requestKey");
ALTER TABLE "TrainingRoundMember" ADD CONSTRAINT "TrainingRoundMember_identity_check"
  CHECK (("participantId" IS NOT NULL AND "invitedUserId" IS NULL) OR ("participantId" IS NULL AND "invitedUserId" IS NOT NULL));
CREATE INDEX "TrainingInvitation_inviteeUserId_status_expiresAt_idx" ON "TrainingInvitation"("inviteeUserId", "status", "expiresAt");
CREATE INDEX "TrainingInvitation_invitedBy_createdAt_idx" ON "TrainingInvitation"("invitedBy", "createdAt");
CREATE UNIQUE INDEX "TrainingInvitation_sessionId_inviteeUserId_key" ON "TrainingInvitation"("sessionId", "inviteeUserId");
CREATE INDEX "TrainingSession_organizationId_createdAt_idx" ON "TrainingSession"("organizationId", "createdAt");
CREATE INDEX "TrainingSession_teamId_createdAt_idx" ON "TrainingSession"("teamId", "createdAt");
CREATE INDEX "TrainingSessionParticipant_sessionId_status_idx" ON "TrainingSessionParticipant"("sessionId", "status");
CREATE INDEX "TrainingSessionGroup_roundId_status_idx" ON "TrainingSessionGroup"("roundId", "status");
CREATE INDEX "TrainingSessionGroup_roundId_name_idx" ON "TrainingSessionGroup"("roundId", "name");
CREATE INDEX "TrainingSessionGroup_roundId_orderIndex_idx" ON "TrainingSessionGroup"("roundId", "orderIndex");
CREATE UNIQUE INDEX "TrainingSessionGroup_active_round_name_key"
  ON "TrainingSessionGroup"("roundId", lower("name")) WHERE "status" = 'active';
CREATE UNIQUE INDEX "TrainingSessionGroup_active_round_order_key"
  ON "TrainingSessionGroup"("roundId", "orderIndex") WHERE "status" = 'active';
DROP INDEX "TrainingRoundProblemAssignment_roundId_groupId_orderIndex_key";
CREATE INDEX "TrainingRoundProblemAssignment_roundId_groupId_orderIndex_idx"
  ON "TrainingRoundProblemAssignment"("roundId", "groupId", "orderIndex");
CREATE UNIQUE INDEX "TrainingRoundProblemAssignment_active_order_key"
  ON "TrainingRoundProblemAssignment"("roundId", "groupId", "orderIndex") WHERE "active" = true;

ALTER TABLE "TrainingSessionGroup" ADD CONSTRAINT "TrainingSessionGroup_roundId_fkey"
  FOREIGN KEY ("roundId") REFERENCES "TrainingSessionRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundMember" ADD CONSTRAINT "TrainingRoundMember_roundId_fkey"
  FOREIGN KEY ("roundId") REFERENCES "TrainingSessionRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundMember" ADD CONSTRAINT "TrainingRoundMember_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "TrainingSessionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundMember" ADD CONSTRAINT "TrainingRoundMember_participantId_fkey"
  FOREIGN KEY ("participantId") REFERENCES "TrainingSessionParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundMember" ADD CONSTRAINT "TrainingRoundMember_invitedUserId_fkey"
  FOREIGN KEY ("invitedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundProblemAccess" ADD CONSTRAINT "TrainingRoundProblemAccess_roundId_fkey"
  FOREIGN KEY ("roundId") REFERENCES "TrainingSessionRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundProblemAccess" ADD CONSTRAINT "TrainingRoundProblemAccess_groupId_fkey"
  FOREIGN KEY ("groupId") REFERENCES "TrainingSessionGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundProblemAccess" ADD CONSTRAINT "TrainingRoundProblemAccess_participantId_fkey"
  FOREIGN KEY ("participantId") REFERENCES "TrainingSessionParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingRoundProblemAccess" ADD CONSTRAINT "TrainingRoundProblemAccess_sessionProblemId_fkey"
  FOREIGN KEY ("sessionProblemId") REFERENCES "TrainingSessionProblem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingInvitation" ADD CONSTRAINT "TrainingInvitation_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "TrainingSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TrainingInvitation" ADD CONSTRAINT "TrainingInvitation_inviteeUserId_fkey"
  FOREIGN KEY ("inviteeUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrainingInvitation" ADD CONSTRAINT "TrainingInvitation_invitedBy_fkey"
  FOREIGN KEY ("invitedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TYPE "TrainingEngineSessionType";
DROP TYPE "TrainingEngineSessionStatus";
