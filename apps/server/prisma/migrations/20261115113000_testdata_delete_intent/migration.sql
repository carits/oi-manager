ALTER TABLE "TestdataFile" ADD COLUMN IF NOT EXISTS "pendingDeleteAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "TestdataFile_problemId_pendingDeleteAt_idx"
  ON "TestdataFile"("problemId", "pendingDeleteAt");
