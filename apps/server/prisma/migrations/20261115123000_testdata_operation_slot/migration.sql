-- Keep logical test-data operations isolated by slot in a first-class column.
-- Existing metadata carries the historical value for the rare EVOLVING rows;
-- rows without that marker remain STABLE.
ALTER TABLE "TestdataOperation"
  ADD COLUMN "slot" "ProblemTestSetSlotKind" NOT NULL DEFAULT 'STABLE';

UPDATE "TestdataOperation"
SET "slot" = 'EVOLVING'
WHERE "metadata"->>'slot' = 'EVOLVING';

CREATE INDEX "TestdataOperation_problemId_kind_slot_updatedAt_idx"
  ON "TestdataOperation"("problemId", "kind", "slot", "updatedAt");
