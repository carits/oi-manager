-- CreateEnum
CREATE TYPE "ProblemTestSetReplicaStatus" AS ENUM ('PLANNED', 'SYNCING', 'VERIFYING', 'READY', 'STALE', 'FAILED', 'CORRUPTED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "ProblemTestSetWriterStatus" ADD VALUE 'REPLICATING';

-- AlterTable
ALTER TABLE "JudgeRun" ADD COLUMN     "testSetManifestHash" TEXT;

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "testSetManifestHash" TEXT;

-- AlterTable
ALTER TABLE "ProblemTestSetSlot" ADD COLUMN     "datasetManifestHash" TEXT,
ADD COLUMN     "datasetObjectCount" INTEGER,
ADD COLUMN     "datasetTotalBytes" BIGINT;

-- AlterTable
ALTER TABLE "ProblemTestSetWriter" ADD COLUMN     "datasetManifest" JSONB,
ADD COLUMN     "datasetManifestHash" TEXT;

-- CreateTable
CREATE TABLE "JudgeNode" (
    "judgeId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "allowStable" BOOLEAN NOT NULL DEFAULT true,
    "allowEvolving" BOOLEAN NOT NULL DEFAULT true,
    "contestEligible" BOOLEAN NOT NULL DEFAULT false,
    "draining" BOOLEAN NOT NULL DEFAULT false,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "connectionId" TEXT,
    "runtimeVersion" TEXT,
    "protocolVersion" INTEGER,
    "capabilities" TEXT[],
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JudgeNode_pkey" PRIMARY KEY ("judgeId")
);

-- CreateTable
CREATE TABLE "ProblemTestSetReplica" (
    "id" TEXT NOT NULL,
    "judgeId" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "slot" "ProblemTestSetSlotKind" NOT NULL,
    "manifestHash" TEXT NOT NULL,
    "writerId" TEXT,
    "status" "ProblemTestSetReplicaStatus" NOT NULL DEFAULT 'PLANNED',
    "expectedObjectCount" INTEGER NOT NULL,
    "expectedBytes" BIGINT NOT NULL,
    "verifiedObjectCount" INTEGER NOT NULL DEFAULT 0,
    "graphHash" TEXT NOT NULL,
    "transferredBytes" BIGINT NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "heartbeatAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProblemTestSetReplica_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JudgeNode_enabled_connected_lastSeenAt_idx" ON "JudgeNode"("enabled", "connected", "lastSeenAt");

-- CreateIndex
CREATE INDEX "ProblemTestSetReplica_problemId_slot_manifestHash_status_idx" ON "ProblemTestSetReplica"("problemId", "slot", "manifestHash", "status");

-- CreateIndex
CREATE INDEX "ProblemTestSetReplica_judgeId_status_heartbeatAt_idx" ON "ProblemTestSetReplica"("judgeId", "status", "heartbeatAt");

-- CreateIndex
CREATE INDEX "ProblemTestSetReplica_writerId_idx" ON "ProblemTestSetReplica"("writerId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTestSetReplica_judgeId_problemId_slot_manifestHash_key" ON "ProblemTestSetReplica"("judgeId", "problemId", "slot", "manifestHash");

-- AddForeignKey
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_judgeId_fkey" FOREIGN KEY ("judgeId") REFERENCES "JudgeNode"("judgeId") ON DELETE RESTRICT ON UPDATE CASCADE;
