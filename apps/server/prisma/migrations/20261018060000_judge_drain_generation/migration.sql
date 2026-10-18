ALTER TABLE "JudgeNode"
  ADD COLUMN "drainGeneration" UUID,
  ADD COLUMN "drainRequestedAt" TIMESTAMP(3);

UPDATE "JudgeNode" SET "drainGeneration" = gen_random_uuid(), "drainRequestedAt" = CURRENT_TIMESTAMP
WHERE "draining" = true;

ALTER TABLE "JudgeNode"
  ADD CONSTRAINT "JudgeNode_drain_generation_consistent"
  CHECK (("draining" = false AND "drainGeneration" IS NULL AND "drainRequestedAt" IS NULL)
      OR ("draining" = true AND "drainGeneration" IS NOT NULL AND "drainRequestedAt" IS NOT NULL));
