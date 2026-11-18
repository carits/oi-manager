ALTER TABLE "ProblemTransferBatch" ADD COLUMN "targetUserId" INTEGER REFERENCES "User"(id) ON DELETE RESTRICT;
UPDATE "ProblemTransferBatch" SET "targetUserId"="actorUserId" WHERE "targetScope"='personal';
ALTER TABLE "ProblemTransferBatch" ADD CONSTRAINT "ProblemTransferBatch_target_owner"
  CHECK (("targetScope"='personal' AND "targetUserId" IS NOT NULL AND "targetOrganizationId" IS NULL)
    OR ("targetScope"='organization' AND "targetUserId" IS NULL AND "targetOrganizationId" IS NOT NULL)
    OR ("targetScope"='platform' AND "targetUserId" IS NULL AND "targetOrganizationId" IS NULL));
