-- 追加会话与回执约束；不修改已经演练的上一条迁移。
ALTER TABLE "JudgeNode"
  ADD COLUMN "reportedConnectionId" TEXT,
  ADD COLUMN "reportedProcessBootId" TEXT;
ALTER TABLE "ProblemTestSetReplica" ADD COLUMN "settledDisposition" TEXT;

-- SQL CHECK 的 NULL 不是 false，必须显式要求关键字段非空。
ALTER TABLE "JudgeNode" ADD CONSTRAINT "JudgeNode_capacity_report_shape" CHECK (
  ("capacityReportSeq" = 0 AND "capacityReportedAt" IS NULL
    AND "reportedConnectionId" IS NULL AND "reportedProcessBootId" IS NULL
    AND "reportedDataVolumeId" IS NULL AND "reportedDataMount" IS NULL
    AND "reportedTotalBytes" IS NULL AND "reportedAvailableBytes" IS NULL
    AND "reportedDatasetUsedBytes" IS NULL AND "reportedAvailableInodes" IS NULL
    AND NOT "capacityHealthy" AND NOT "capacityWritable")
  OR
  ("capacityReportSeq" > 0 AND "capacityReportedAt" IS NOT NULL
    AND "reportedConnectionId" IS NOT NULL AND length(trim("reportedConnectionId")) > 0
    AND "reportedProcessBootId" IS NOT NULL AND length(trim("reportedProcessBootId")) > 0
    AND "reportedDataVolumeId" IS NOT NULL AND length(trim("reportedDataVolumeId")) > 0
    AND "reportedDataMount" IS NOT NULL
    AND "reportedTotalBytes" IS NOT NULL AND "reportedTotalBytes" > 0
    AND "reportedAvailableBytes" IS NOT NULL AND "reportedAvailableBytes" BETWEEN 0 AND "reportedTotalBytes"
    AND "reportedDatasetUsedBytes" IS NOT NULL AND "reportedDatasetUsedBytes" BETWEEN 0 AND "reportedTotalBytes"
    AND "reportedAvailableInodes" IS NOT NULL AND "reportedAvailableInodes" >= 0)
);
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_reservation_required" CHECK (
  "reservationState" IS NULL OR
  ("reservationReportSeq" IS NOT NULL AND "reservationReportSeq" > 0
    AND length(trim("reservationToken")) > 0
    AND length(trim("reservationConnectionId")) > 0
    AND length(trim("reservationProcessBootId")) > 0
    AND length(trim("reservationDataVolumeId")) > 0)
);
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_settlement_identity" CHECK (
  ("reservationState" = 'RELEASED' AND "settledDisposition" IS NOT NULL
    AND "settledDisposition" IN ('completed', 'cancelled')
    AND length(trim("settledOperationId")) > 0)
  OR (("reservationState" IS NULL OR "reservationState" <> 'RELEASED') AND "settledDisposition" IS NULL)
);
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_home_ready_identity" CHECK (
  "homeEpoch" IS NULL OR "status" <> 'READY' OR
  ("readyConnectionId" IS NOT NULL AND length(trim("readyConnectionId")) > 0
    AND "readyProcessBootId" IS NOT NULL AND length(trim("readyProcessBootId")) > 0
    AND "readyDataVolumeId" IS NOT NULL AND length(trim("readyDataVolumeId")) > 0
    AND "readyAt" IS NOT NULL AND "expectedObjectCount" >= 0
    AND "verifiedObjectCount" = "expectedObjectCount")
);
