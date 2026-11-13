ALTER TABLE "TestdataInventorySnapshot"
  ADD COLUMN "chunkCount" INTEGER,
  ADD COLUMN "receivedChunkIndexes" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "receivedChunkHashes" JSONB;
