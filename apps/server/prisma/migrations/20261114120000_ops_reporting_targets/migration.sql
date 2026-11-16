CREATE TABLE "OpsReportingTarget" (
    "environment" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "tokenCiphertext" TEXT NOT NULL,
    "tokenIv" TEXT NOT NULL,
    "tokenAuthTag" TEXT NOT NULL,
    "tokenKeyVersion" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "appliedRevision" INTEGER,
    "applyStatus" TEXT NOT NULL DEFAULT 'pending',
    "lastApplyError" TEXT,
    "lastAppliedAt" TIMESTAMP(3),
    "lastAgentObservedAt" TIMESTAMP(3),
    "updatedByUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpsReportingTarget_pkey" PRIMARY KEY ("environment", "nodeId")
);

CREATE INDEX "OpsReportingTarget_applyStatus_updatedAt_idx" ON "OpsReportingTarget"("applyStatus", "updatedAt");
