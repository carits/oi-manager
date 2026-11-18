CREATE TABLE "ProblemTransferBatch" (
  "id" TEXT PRIMARY KEY, "actorUserId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "contextOrganizationId" INTEGER, "clientRequestId" TEXT NOT NULL, "fingerprint" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL, "targetScope" TEXT NOT NULL CHECK ("targetScope" IN ('personal','organization','platform')),
  "targetOrganizationId" INTEGER, "mode" TEXT NOT NULL CHECK ("mode" IN ('COPY','MOVE')), "profile" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3), "cancelledAt" TIMESTAMP(3), "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("actorUserId","clientRequestId")
);
CREATE INDEX "ProblemTransferBatch_actorUserId_contextOrganizationId_creat_idx"
  ON "ProblemTransferBatch" ("actorUserId","contextOrganizationId","createdAt");
CREATE TABLE "ProblemTransferBatchItem" (
  "id" TEXT PRIMARY KEY, "batchId" TEXT NOT NULL REFERENCES "ProblemTransferBatch"("id") ON DELETE RESTRICT,
  "sourceProblemId" INTEGER NOT NULL, "sourceRevision" INTEGER NOT NULL, "permissionRevision" INTEGER NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('PENDING','READY','BLOCKED','QUEUED','LINKED','FAILED')),
  "manifestHash" TEXT, "issue" TEXT, "transferId" TEXT UNIQUE REFERENCES "ProblemTransfer"("id") ON DELETE RESTRICT,
  "claimToken" TEXT, "claimUntil" TIMESTAMP(3),
  UNIQUE ("batchId","sourceProblemId")
);
CREATE INDEX "ProblemTransferBatchItem_status_claimUntil_batchId_idx" ON "ProblemTransferBatchItem"("status","claimUntil","batchId");
