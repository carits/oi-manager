-- Rebuildable slot-level evaluation-data projection. Facts remain in slots,
-- objects, inventory and durable operations; this table is only for filtering
-- and diagnostics and can be rebuilt from those sources.
CREATE TABLE "ProblemDataStatusProjection" (
    "problemId" INTEGER NOT NULL,
    "slot" "ProblemTestSetSlotKind" NOT NULL,
    "state" TEXT NOT NULL,
    "canSubmit" BOOLEAN NOT NULL DEFAULT false,
    "reasonCodes" TEXT[] NOT NULL,
    "formalCaseCount" INTEGER NOT NULL DEFAULT 0,
    "sampleCaseCount" INTEGER NOT NULL DEFAULT 0,
    "statusRevision" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "invalidationReason" TEXT,
    CONSTRAINT "ProblemDataStatusProjection_pkey" PRIMARY KEY ("problemId", "slot")
);

ALTER TABLE "ProblemDataStatusProjection"
  ADD CONSTRAINT "ProblemDataStatusProjection_problemId_fkey"
  FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "ProblemDataStatusProjection_slot_state_checkedAt_idx"
  ON "ProblemDataStatusProjection"("slot", "state", "checkedAt");
CREATE INDEX "ProblemDataStatusProjection_invalidatedAt_checkedAt_idx"
  ON "ProblemDataStatusProjection"("invalidatedAt", "checkedAt");