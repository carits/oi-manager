-- 阶段时钟独立于排队/复制总时间；旧 APPLYING 不猜测磁盘操作身份。
ALTER TABLE "ProblemTestSetWriter"
  ADD COLUMN "phaseStartedAt" TIMESTAMP(3),
  ADD COLUMN "nextCheckAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "applyOperationId" TEXT,
  ADD COLUMN "applyLeaseExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "ProblemTestSetWriter_applyOperationId_key" ON "ProblemTestSetWriter"("applyOperationId");
CREATE INDEX "ProblemTestSetWriter_status_nextCheckAt_requestedAt_idx" ON "ProblemTestSetWriter"("status", "nextCheckAt", "requestedAt");
ALTER TABLE "ProblemTestSetWriter" ADD CONSTRAINT "ProblemTestSetWriter_apply_operation_shape" CHECK (
  ("applyOperationId" IS NULL AND ("applyLeaseExpiresAt" IS NULL OR "status" = 'APPLYING'))
  OR ("applyOperationId" IS NOT NULL AND length(trim("applyOperationId")) > 0 AND "phaseStartedAt" IS NOT NULL)
);
