-- Additive phase for testdata inventory evidence and idempotent operations.
CREATE TYPE "ProblemJudgeHomeDataStatus" AS ENUM ('PENDING', 'UPLOADING', 'VERIFYING', 'READY', 'STALE', 'ERROR', 'DELETING');
CREATE TYPE "TestdataInventorySnapshotStatus" AS ENUM ('RECEIVED', 'VERIFIED', 'INVALID', 'SUPERSEDED');
CREATE TYPE "TestdataOperationKind" AS ENUM ('UPLOAD', 'REPLACE', 'DELETE', 'IMPORT', 'RECONCILE');
CREATE TYPE "TestdataOperationState" AS ENUM ('REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'VERIFYING', 'SUCCEEDED', 'FAILED', 'UNCERTAIN', 'RECONCILE_REQUIRED');

ALTER TABLE "ProblemJudgeHome"
  ADD COLUMN "dataState" "ProblemJudgeHomeDataStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "dataRevision" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "currentInventorySnapshotId" TEXT,
  ADD COLUMN "inventorySequence" BIGINT,
  ADD COLUMN "verifiedConnectionId" TEXT,
  ADD COLUMN "verifiedProcessBootId" TEXT,
  ADD COLUMN "verifiedDataVolumeId" TEXT,
  ADD COLUMN "verifiedObjectCount" INTEGER,
  ADD COLUMN "verifiedTotalBytes" BIGINT,
  ADD COLUMN "lastInventoryAt" TIMESTAMP(3);

CREATE TABLE "TestdataInventorySnapshot" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "judgeId" TEXT NOT NULL,
  "homeEpoch" BIGINT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "processBootId" TEXT NOT NULL,
  "dataVolumeId" TEXT NOT NULL,
  "inventoryEpoch" BIGINT NOT NULL,
  "sequence" BIGINT NOT NULL,
  "complete" BOOLEAN NOT NULL DEFAULT false,
  "inventoryManifestHash" TEXT NOT NULL,
  "fileCount" INTEGER NOT NULL DEFAULT 0,
  "objectCount" INTEGER NOT NULL DEFAULT 0,
  "totalBytes" BIGINT NOT NULL DEFAULT 0,
  "status" "TestdataInventorySnapshotStatus" NOT NULL DEFAULT 'RECEIVED',
  "errorCode" TEXT,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verifiedAt" TIMESTAMP(3),
  CONSTRAINT "TestdataInventorySnapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestdataInventoryEntry" (
  "id" SERIAL NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  CONSTRAINT "TestdataInventoryEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestdataOperation" (
  "id" TEXT NOT NULL,
  "problemId" INTEGER NOT NULL,
  "sourceProblemId" INTEGER,
  "kind" "TestdataOperationKind" NOT NULL,
  "state" "TestdataOperationState" NOT NULL DEFAULT 'REQUESTED',
  "requestHash" TEXT NOT NULL,
  "actorUserId" TEXT,
  "source" TEXT NOT NULL,
  "homeEpoch" BIGINT,
  "errorCode" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TestdataOperation_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ProblemJudgeHome"
  ADD CONSTRAINT "ProblemJudgeHome_currentInventorySnapshotId_key" UNIQUE ("currentInventorySnapshotId");

CREATE UNIQUE INDEX "TestdataInventorySnapshot_judgeId_inventoryEpoch_key" ON "TestdataInventorySnapshot"("judgeId", "inventoryEpoch");
CREATE UNIQUE INDEX "TestdataInventorySnapshot_problemId_homeEpoch_sequence_key" ON "TestdataInventorySnapshot"("problemId", "homeEpoch", "sequence");
CREATE INDEX "TestdataInventorySnapshot_problemId_status_receivedAt_idx" ON "TestdataInventorySnapshot"("problemId", "status", "receivedAt");
CREATE INDEX "TestdataInventorySnapshot_judgeId_sequence_idx" ON "TestdataInventorySnapshot"("judgeId", "sequence");
CREATE UNIQUE INDEX "TestdataInventoryEntry_snapshotId_filename_key" ON "TestdataInventoryEntry"("snapshotId", "filename");
CREATE INDEX "TestdataInventoryEntry_sha256_idx" ON "TestdataInventoryEntry"("sha256");
CREATE UNIQUE INDEX "TestdataOperation_problemId_kind_requestHash_key" ON "TestdataOperation"("problemId", "kind", "requestHash");
CREATE INDEX "TestdataOperation_problemId_state_updatedAt_idx" ON "TestdataOperation"("problemId", "state", "updatedAt");
CREATE INDEX "TestdataOperation_sourceProblemId_idx" ON "TestdataOperation"("sourceProblemId");

ALTER TABLE "ProblemJudgeHome"
  ADD CONSTRAINT "ProblemJudgeHome_currentInventorySnapshotId_fkey"
  FOREIGN KEY ("currentInventorySnapshotId") REFERENCES "TestdataInventorySnapshot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TestdataInventorySnapshot"
  ADD CONSTRAINT "TestdataInventorySnapshot_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "TestdataInventorySnapshot_judgeId_fkey"
  FOREIGN KEY ("judgeId") REFERENCES "JudgeNode"("judgeId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "TestdataInventorySnapshot_home_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "ProblemJudgeHome"("problemId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TestdataInventoryEntry"
  ADD CONSTRAINT "TestdataInventoryEntry_snapshotId_fkey"
  FOREIGN KEY ("snapshotId") REFERENCES "TestdataInventorySnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TestdataOperation"
  ADD CONSTRAINT "TestdataOperation_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- New writes must have a same-problem content object once a file has a SHA.
-- NOT VALID preserves the known historical DB_ONLY rows (599/627) for the
-- explicit reconciliation workflow while checking every future write.
ALTER TABLE "TestdataFile"
  ADD CONSTRAINT "TestdataFile_problem_sha256_fkey"
  FOREIGN KEY ("problemId", "sha256") REFERENCES "TestdataObject"("problemId", "sha256")
  DEFERRABLE INITIALLY DEFERRED NOT VALID;

UPDATE "ProblemJudgeHome"
SET "dataState" = CASE UPPER(COALESCE("dataStatus", 'PENDING'))
  -- A legacy READY row has no inventory evidence yet. It must be re-verified
  -- by the authenticated Judge before it can become READY again.
  WHEN 'READY' THEN CASE WHEN "currentInventorySnapshotId" IS NOT NULL THEN 'READY'::"ProblemJudgeHomeDataStatus" ELSE 'PENDING'::"ProblemJudgeHomeDataStatus" END
  WHEN 'UPLOADING' THEN 'UPLOADING'::"ProblemJudgeHomeDataStatus"
  WHEN 'VERIFYING' THEN 'VERIFYING'::"ProblemJudgeHomeDataStatus"
  WHEN 'STALE' THEN 'STALE'::"ProblemJudgeHomeDataStatus"
  WHEN 'ERROR' THEN 'ERROR'::"ProblemJudgeHomeDataStatus"
  WHEN 'DELETING' THEN 'DELETING'::"ProblemJudgeHomeDataStatus"
  ELSE 'PENDING'::"ProblemJudgeHomeDataStatus"
END;
