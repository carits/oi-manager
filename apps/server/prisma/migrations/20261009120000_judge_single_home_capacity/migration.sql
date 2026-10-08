-- CreateEnum
CREATE TYPE "JudgeCapacityReservationState" AS ENUM ('HELD', 'SETTLING', 'RELEASED');

-- AlterTable
ALTER TABLE "JudgeNode" ADD COLUMN     "acceptNewProblems" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "budgetApprovedAt" TIMESTAMP(3),
ADD COLUMN     "budgetApprovedBy" TEXT,
ADD COLUMN     "capacityHealthy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "capacityReportSeq" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "capacityReportedAt" TIMESTAMP(3),
ADD COLUMN     "capacityWritable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "datasetBudgetBytes" BIGINT,
ADD COLUMN     "effectiveJudgeSlots" INTEGER,
ADD COLUMN     "expectedDataMount" TEXT,
ADD COLUMN     "expectedDataVolumeId" TEXT,
ADD COLUMN     "physicalReserveBytes" BIGINT,
ADD COLUMN     "processBootId" TEXT,
ADD COLUMN     "reportedAvailableBytes" BIGINT,
ADD COLUMN     "reportedAvailableInodes" BIGINT,
ADD COLUMN     "reportedDataMount" TEXT,
ADD COLUMN     "reportedDataVolumeId" TEXT,
ADD COLUMN     "reportedDatasetUsedBytes" BIGINT,
ADD COLUMN     "reportedTotalBytes" BIGINT,
ADD COLUMN     "runtimeScratchReserveBytes" BIGINT;

-- AlterTable
ALTER TABLE "ProblemTestSetReplica" ADD COLUMN     "homeEpoch" BIGINT,
ADD COLUMN     "lastProgressAt" TIMESTAMP(3),
ADD COLUMN     "nextCheckAt" TIMESTAMP(3),
ADD COLUMN     "readyConnectionId" TEXT,
ADD COLUMN     "readyDataVolumeId" TEXT,
ADD COLUMN     "readyProcessBootId" TEXT,
ADD COLUMN     "reservationConnectionId" TEXT,
ADD COLUMN     "reservationDataVolumeId" TEXT,
ADD COLUMN     "reservationProcessBootId" TEXT,
ADD COLUMN     "reservationQuoteId" TEXT,
ADD COLUMN     "reservationReportSeq" BIGINT,
ADD COLUMN     "reservationState" "JudgeCapacityReservationState",
ADD COLUMN     "reservationToken" TEXT,
ADD COLUMN     "reservedAt" TIMESTAMP(3),
ADD COLUMN     "reservedBytes" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "settledAt" TIMESTAMP(3),
ADD COLUMN     "settledOperationId" TEXT;

-- CreateTable
CREATE TABLE "ProblemJudgeHome" (
    "problemId" TEXT NOT NULL,
    "judgeId" TEXT NOT NULL,
    "homeEpoch" BIGINT NOT NULL DEFAULT 1,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assignedBy" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL DEFAULT 'single-home-v1',

    CONSTRAINT "ProblemJudgeHome_pkey" PRIMARY KEY ("problemId")
);

-- CreateIndex
CREATE INDEX "ProblemJudgeHome_judgeId_idx" ON "ProblemJudgeHome"("judgeId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemJudgeHome_problemId_judgeId_homeEpoch_key" ON "ProblemJudgeHome"("problemId", "judgeId", "homeEpoch");

-- CreateIndex
CREATE UNIQUE INDEX "JudgeNode_expectedDataVolumeId_key" ON "JudgeNode"("expectedDataVolumeId");

-- CreateIndex
CREATE UNIQUE INDEX "JudgeNode_reportedDataVolumeId_key" ON "JudgeNode"("reportedDataVolumeId");

-- CreateIndex
CREATE UNIQUE INDEX "ProblemTestSetReplica_reservationToken_key" ON "ProblemTestSetReplica"("reservationToken");

-- CreateIndex
CREATE INDEX "ProblemTestSetReplica_judgeId_reservationState_nextCheckAt_idx" ON "ProblemTestSetReplica"("judgeId", "reservationState", "nextCheckAt");

-- AddForeignKey
ALTER TABLE "ProblemJudgeHome" ADD CONSTRAINT "ProblemJudgeHome_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemJudgeHome" ADD CONSTRAINT "ProblemJudgeHome_judgeId_fkey" FOREIGN KEY ("judgeId") REFERENCES "JudgeNode"("judgeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_problemId_judgeId_homeEpoch_fkey" FOREIGN KEY ("problemId", "judgeId", "homeEpoch") REFERENCES "ProblemJudgeHome"("problemId", "judgeId", "homeEpoch") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 容量、归属与预留是数据库不变量；存量 V2 行不被自动认领或重写。
ALTER TABLE "ProblemJudgeHome" ADD CONSTRAINT "ProblemJudgeHome_positive_epoch"
  CHECK ("homeEpoch" > 0 AND "policyVersion" = 'single-home-v1' AND length(trim("assignedBy")) > 0 AND length(trim("reason")) > 0);
ALTER TABLE "JudgeNode" ADD CONSTRAINT "JudgeNode_capacity_bounds" CHECK (
  "capacityReportSeq" >= 0 AND
  ("datasetBudgetBytes" IS NULL OR "datasetBudgetBytes" > 0) AND
  ("physicalReserveBytes" IS NULL OR "physicalReserveBytes" >= 0) AND
  ("runtimeScratchReserveBytes" IS NULL OR "runtimeScratchReserveBytes" > 0) AND
  ("effectiveJudgeSlots" IS NULL OR "effectiveJudgeSlots" BETWEEN 1 AND 4096) AND
  ("reportedTotalBytes" IS NULL OR "reportedTotalBytes" > 0) AND
  ("reportedAvailableBytes" IS NULL OR "reportedAvailableBytes" BETWEEN 0 AND "reportedTotalBytes") AND
  ("reportedDatasetUsedBytes" IS NULL OR "reportedDatasetUsedBytes" BETWEEN 0 AND "reportedTotalBytes") AND
  ("reportedAvailableInodes" IS NULL OR "reportedAvailableInodes" >= 0)
);
ALTER TABLE "JudgeNode" ADD CONSTRAINT "JudgeNode_new_problem_approval" CHECK (
  NOT "acceptNewProblems" OR (
    "expectedDataVolumeId" IS NOT NULL AND length(trim("expectedDataVolumeId")) > 0 AND
    "expectedDataMount" IS NOT NULL AND
    "datasetBudgetBytes" IS NOT NULL AND "runtimeScratchReserveBytes" IS NOT NULL AND
    "physicalReserveBytes" IS NOT NULL AND "effectiveJudgeSlots" IS NOT NULL AND
    "budgetApprovedBy" IS NOT NULL AND "budgetApprovedAt" IS NOT NULL
  )
);
ALTER TABLE "ProblemTestSetReplica" ADD CONSTRAINT "ProblemTestSetReplica_reservation_shape" CHECK (
  ("homeEpoch" IS NULL OR "homeEpoch" > 0) AND "reservedBytes" >= 0 AND
  (
    ("reservationState" IS NULL AND "reservationToken" IS NULL AND "reservedBytes" = 0) OR
    ("reservationState" IS NOT NULL AND "reservationToken" IS NOT NULL AND "homeEpoch" IS NOT NULL AND
      "reservedAt" IS NOT NULL AND "reservationConnectionId" IS NOT NULL AND
      "reservationProcessBootId" IS NOT NULL AND "reservationDataVolumeId" IS NOT NULL AND
      "reservationReportSeq" > 0 AND
      ("reservationState" <> 'RELEASED' OR ("settledAt" IS NOT NULL AND "settledOperationId" IS NOT NULL)))
  )
);
CREATE FUNCTION enforce_problem_home_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ProblemTestSetReplica" r JOIN "ProblemJudgeHome" h ON h."problemId" = r."problemId"
    WHERE r."problemId" = NEW."problemId" AND
      (r."homeEpoch" IS NULL OR r."judgeId" <> h."judgeId" OR r."homeEpoch" <> h."homeEpoch")
  ) THEN
    RAISE EXCEPTION 'PROBLEM_HOME_PLACEMENT_CONFLICT' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
-- 导入必须在同一个事务完成归属与已有放置绑定，不允许事务结束后留下旁路。
CREATE CONSTRAINT TRIGGER "ProblemJudgeHome_placements_match"
  AFTER INSERT OR UPDATE ON "ProblemJudgeHome" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION enforce_problem_home_identity();
CREATE CONSTRAINT TRIGGER "ProblemTestSetReplica_home_match"
  AFTER INSERT OR UPDATE ON "ProblemTestSetReplica" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION enforce_problem_home_identity();
CREATE FUNCTION protect_problem_home_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW."problemId" <> OLD."problemId" OR NEW."judgeId" <> OLD."judgeId" OR NEW."homeEpoch" <> OLD."homeEpoch" THEN
    RAISE EXCEPTION 'PROBLEM_HOME_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ProblemJudgeHome_immutable"
  BEFORE UPDATE OR DELETE ON "ProblemJudgeHome" FOR EACH ROW EXECUTE FUNCTION protect_problem_home_identity();
CREATE FUNCTION protect_unsettled_capacity_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."reservationState" IN ('HELD', 'SETTLING') THEN
    IF TG_OP = 'DELETE' OR NEW."reservationToken" IS DISTINCT FROM OLD."reservationToken"
      OR NEW."reservedBytes" < OLD."reservedBytes" THEN
      RAISE EXCEPTION 'CAPACITY_RESERVATION_UNSETTLED' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "ProblemTestSetReplica_reservation_held"
  BEFORE UPDATE OR DELETE ON "ProblemTestSetReplica" FOR EACH ROW EXECUTE FUNCTION protect_unsettled_capacity_reservation();
