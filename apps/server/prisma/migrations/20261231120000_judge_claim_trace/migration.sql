ALTER TABLE "JudgeNode" ADD COLUMN "hostId" TEXT,
  ADD COLUMN "hostLabel" TEXT,
  ADD COLUMN "hostPublicIp" TEXT,
  ADD COLUMN "hostPrivateIp" TEXT,
  ADD COLUMN "peerIp" TEXT;
ALTER TABLE "JudgeAttempt" ADD COLUMN "claimHostId" TEXT,
  ADD COLUMN "claimHostLabel" TEXT,
  ADD COLUMN "claimPublicIp" TEXT,
  ADD COLUMN "claimPrivateIp" TEXT,
  ADD COLUMN "claimConnectionId" TEXT,
  ADD COLUMN "claimProcessBootId" TEXT,
  ADD COLUMN "claimAddressSource" TEXT,
  ADD COLUMN "progressReceivedAt" TIMESTAMP(3),
  ADD COLUMN "resultReceivedAt" TIMESTAMP(3);
CREATE TABLE "JudgeConnectionEvent" ("id" SERIAL PRIMARY KEY, "judgeId" TEXT NOT NULL, "kind" TEXT NOT NULL, "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "hostId" TEXT,
  "hostLabel" TEXT,
  "publicIp" TEXT,
  "privateIp" TEXT,
  "peerIp" TEXT,
  "connectionId" TEXT,
  "processBootId" TEXT,
  "version" TEXT,
  "lastSeenAt" TIMESTAMP(3));
CREATE INDEX "JudgeAttempt_claimPublicIp_idx" ON "JudgeAttempt"("claimPublicIp");
CREATE INDEX "JudgeAttempt_claimPrivateIp_idx" ON "JudgeAttempt"("claimPrivateIp");
CREATE INDEX "JudgeAttempt_judgeId_claimedAt_idx" ON "JudgeAttempt"("judgeId", "claimedAt");
CREATE INDEX "JudgeConnectionEvent_judgeId_occurredAt_idx" ON "JudgeConnectionEvent"("judgeId", "occurredAt");
CREATE INDEX "JudgeConnectionEvent_kind_occurredAt_idx" ON "JudgeConnectionEvent"("kind", "occurredAt");
CREATE INDEX "JudgeAttempt_judgeId_resultReceivedAt_idx" ON "JudgeAttempt"("judgeId", "resultReceivedAt");
